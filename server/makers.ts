import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isFaraway } from './computer.ts';
import { setTimeout } from 'node:timers/promises';
import { fromRef, isAi, toolOf, type ModelChoice } from '../shared/config.ts';
import type { Agent, Errand } from '../shared/protocol.ts';
import { faceOf, GEMINI_APP, GOOGLE_API, OWN_CARD, type MediaTask } from '../shared/services.ts';
import { assign } from './crew.ts';
import { shortPath, toLines } from './describe.ts';
import type { Films } from './films.ts';
import { makeWithGoogle, priceOf, type GoogleOrder, type Shape } from './google.ts';
import type { Session } from './session.ts';
import type { Team } from './team.ts';
import { LEAD } from './worklog.ts';

/** Something to make, as an AI asks for it. */
export interface Order {
  task: MediaTask;
  prompt: string;
  /** Where to save it, from the project folder. */
  file: string;
  shape: Shape;
  seconds: number;
  /** Pictures of the project to start from. */
  images: string[];
  /** The maker that the person named. */
  by?: string | undefined;
}

export interface Made {
  status: 'done' | 'failed' | 'working';
  text: string;
  /** To ask again for the result. */
  job?: string;
}

/** What one conversation offers to those who make media. */
export interface Studio {
  session: Session;
  team: Team;
  /** The one that the person chose, if any. */
  chosen(task: MediaTask): string | undefined;
  /** Those who could do it now, the best first. */
  makers(task: MediaTask): string[];
  /** The AI that works with a tool. */
  driver(): ModelChoice;
  /** Whether this tool is connected. */
  isReady(tool: string): boolean;
  googleKey(): string | null;
}

interface Job {
  team: Team;
  conversationId: string;
  controller: AbortController;
  result: Promise<Made>;
}

export const EXTENSIONS: Record<MediaTask, string[]> = {
  image: ['.png', '.jpg', '.jpeg', '.webp'],
  video: ['.mp4', '.webm', '.mov'],
  sound: ['.mp3', '.wav', '.ogg', '.m4a'],
};
const TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};
const MAX_IMAGE = 15 * 1024 * 1024;
/** An AI that turns in circles must not empty the quotas. */
export const MAX_MADE = 12;
/** The AIs do not all wait long for a tool: they ask again instead. */
const WAIT_MS = 4 * 60_000;
/** The person may be away when a video is asked for. */
const ERRAND_MS = 60 * 60_000;
const LOOK_MS = 1000;

const isInside = (file: string, folder: string): boolean => {
  const relative = path.relative(folder, file);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
};

/** The finished file: a maker may prefer another kind of picture than the one asked for. */
async function findMade(target: string, task: MediaTask): Promise<string | null> {
  const { dir, name, ext } = path.parse(target);
  for (const extension of new Set([ext, ...EXTENSIONS[task]])) {
    const file = path.join(dir, name + extension);
    const info = await stat(file).catch(() => null);
    if (info?.isFile() && info.size > 0) return file;
  }
  return null;
}

/** Checks the place before anybody works. The words are for the AI that asked. */
async function prepare(folder: string, { task, file, images }: Order) {
  const target = path.resolve(folder, file);
  if (!isInside(target, folder)) throw new Error('"file" must be inside the project folder.');
  if (!EXTENSIONS[task].includes(path.extname(target).toLowerCase())) {
    throw new Error(`"file" must end with one of: ${EXTENSIONS[task].join(', ')}`);
  }
  if (await findMade(target, task)) {
    throw new Error('A file already has this name. Choose another one: nothing is replaced.');
  }
  const real = await realpath(folder);
  await mkdir(path.dirname(target), { recursive: true });
  const parent = await realpath(path.dirname(target));
  if (parent !== real && !isInside(parent, real)) {
    throw new Error('"file" must be inside the project folder.');
  }
  const sources = await Promise.all(
    images.map(async (image) => {
      const wanted = path.resolve(folder, image);
      const source = isFaraway(wanted, folder) ? null : await realpath(wanted).catch(() => null);
      const type = TYPES[path.extname(source ?? '').toLowerCase()];
      if (source === null || !isInside(source, real) || type === undefined) {
        throw new Error(`"${image}" is not a picture of the project.`);
      }
      if ((await stat(source)).size > MAX_IMAGE) throw new Error(`"${image}" is too large.`);
      return { file: source, type };
    }),
  );
  return { target, sources };
}
type Place = Awaited<ReturnType<typeof prepare>>;

/** Waits until a new file is complete: a browser writes it little by little. */
export async function waitForFile(
  folder: string,
  extensions: string[],
  signal: AbortSignal,
  every = LOOK_MS,
): Promise<string | null> {
  const look = async (): Promise<Map<string, string>> => {
    const names = await readdir(folder).catch(() => []);
    const fit = names.filter((name) => extensions.includes(path.extname(name).toLowerCase()));
    const states = await Promise.all(
      fit.map(async (name) => {
        const info = await stat(path.join(folder, name)).catch(() => null);
        return [
          name,
          info?.isFile() && info.size > 0 ? `${info.size} ${info.mtimeMs}` : '',
        ] as const;
      }),
    );
    return new Map(states.filter(([, state]) => state !== ''));
  };
  const known = await look();
  let before = known;
  while (!signal.aborted) {
    await setTimeout(every, undefined, { signal }).catch(() => undefined);
    const now = await look();
    for (const [name, state] of now) {
      if (known.get(name) !== state && before.get(name) === state) return path.join(folder, name);
    }
    before = now;
  }
  return null;
}

/** A no is a no: the AI must not look for another way around. */
const REFUSED = 'Do not try again or with another maker: tell the user, and go on without it.';

const SHAPES: Record<Shape, string> = {
  wide: 'landscape, 16:9',
  tall: 'portrait, 9:16',
  square: 'square, 1:1',
};

/** The words that the person gives to the Gemini app. */
const wordsFor = ({ task, prompt, shape, seconds }: Order): string =>
  task === 'video'
    ? `Create a video of ${Math.min(seconds, 10)} seconds (${SHAPES[shape]}):\n${prompt}`
    : `Create a picture (${SHAPES[shape]}):\n${prompt}`;

const BAR = 20;
/** How far a long work is, readable in every language. */
export const barOf = (percent: number): string => {
  const full = Math.round((percent / 100) * BAR);
  return `${'█'.repeat(full)}${'░'.repeat(BAR - full)} ${percent} %`;
};

export interface MakersOptions {
  /** Where the browser of the person puts what it downloads. */
  downloads: () => string;
  google?: typeof makeWithGoogle;
  films?: Pick<Films, 'make'>;
}

/**
 * Makes pictures, videos and sounds for any AI: with the subscription of another
 * AI, a connected service, a key, or the Gemini app and a hand of the person.
 */
export class Makers {
  private readonly options: MakersOptions;
  private readonly jobs = new Map<string, Job>();
  private readonly counts = new Map<string, number>();
  /** A maker does one thing at a time. */
  private readonly lines = new Map<string, Promise<unknown>>();
  /** The conversations in which the person always accepts the price. */
  private readonly accepted = new Set<string>();

  constructor(options: MakersOptions) {
    this.options = options;
  }

  /** A new request of the person. */
  begin(conversationId: string): void {
    this.counts.delete(conversationId);
  }

  stop(conversationId: string): void {
    for (const [id, job] of this.jobs) {
      if (job.conversationId !== conversationId) continue;
      job.controller.abort();
      this.jobs.delete(id);
    }
  }

  async make(studio: Studio, order: Order, signal: AbortSignal): Promise<Made> {
    const message = studio.team.nextMessage;
    const { id, folder, approvals } = studio.session.log.conversation;
    if (approvals === 'plan') {
      return { status: 'failed', text: 'The user only wants a plan: nothing is made now.' };
    }
    const count = (this.counts.get(id) ?? 0) + 1;
    if (count > MAX_MADE) {
      return { status: 'failed', text: 'Enough was made for this request. Ask the user first.' };
    }
    const refs = this.choose(studio, order);
    if (refs.length === 0) {
      return {
        status: 'failed',
        text: `Nobody can do this yet. Tell the user to open "Settings" in Deskterity, then "Images, videos and sounds", and to choose who makes it.`,
      };
    }
    let place: Place;
    try {
      place = await prepare(folder, order);
    } catch (error) {
      return { status: 'failed', text: error instanceof Error ? error.message : String(error) };
    }
    this.counts.set(id, count);
    const jobId = randomUUID();
    const controller = new AbortController();
    const result = this.run(studio, order, place, refs, jobId, controller.signal);
    this.jobs.set(jobId, { conversationId: id, team: studio.team, controller, result });
    return this.wait(id, jobId, signal, WAIT_MS, message);
  }

  async wait(
    conversationId: string,
    jobId: string,
    signal: AbortSignal,
    limit = WAIT_MS,
    message = this.jobs.get(jobId)?.team.nextMessage,
  ): Promise<Made> {
    const job = this.jobs.get(jobId);
    if (job?.conversationId !== conversationId) {
      return { status: 'failed', text: 'This is over, or the user stopped it.' };
    }
    const timer = new AbortController();
    const late = setTimeout(limit, null, {
      signal: AbortSignal.any([signal, timer.signal, message ?? job.team.nextMessage]),
    }).catch(() => null);
    const made = await Promise.race([job.result, late]);
    timer.abort();
    if (made) {
      this.jobs.delete(jobId);
      return made;
    }
    return {
      status: 'working',
      text: message?.aborted
        ? 'The user just wrote to you: answer them first, then call wait_media with this job.'
        : 'Still being made. Call wait_media with this job to get the result.',
      job: jobId,
    };
  }

  /** The first one does it. When a subscription is empty, another one that is free takes over. */
  private choose({ team, chosen, makers }: Studio, { task, by }: Order): string[] {
    if (by !== undefined) return [by];
    const seat = team.seatOf(task);
    if (seat !== undefined) return [seat];
    const wanted = chosen(task);
    const able = makers(task);
    // An AI that was removed since cannot do it.
    const isGone =
      wanted !== undefined &&
      isAi(wanted) &&
      !able.some((ref) => isAi(ref) && fromRef(ref).provider === fromRef(wanted).provider);
    const first = wanted === undefined || isGone ? able[0] : wanted;
    if (first === undefined) return [];
    if (!isAi(first)) return [first];
    const { provider } = fromRef(first);
    return [first, ...able.filter((ref) => isAi(ref) && fromRef(ref).provider !== provider)];
  }

  private async run(
    studio: Studio,
    order: Order,
    place: Place,
    refs: string[],
    jobId: string,
    signal: AbortSignal,
  ): Promise<Made> {
    const problems: string[] = [];
    for (const ref of refs) {
      const name = isAi(ref) ? fromRef(ref).provider : (toolOf(ref) ?? ref);
      try {
        const work = (): Promise<string> => this.makeWith(ref, studio, order, place, jobId, signal);
        // With a key, several can be made at the same time. The graphics card has its own line.
        const isFree = ref === GOOGLE_API || ref === OWN_CARD;
        const file = await (isFree ? work() : this.inLine(studio, order.task, work));
        return {
          status: 'done',
          text: `Saved: ${file}\nMade by ${name}. The user already sees it in the chat.`,
        };
      } catch (error) {
        if (signal.aborted) return { status: 'failed', text: 'The user stopped this.' };
        problems.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return { status: 'failed', text: problems.join('\n') };
  }

  private async inLine<T>(studio: Studio, task: MediaTask, work: () => Promise<T>): Promise<T> {
    const line = `${studio.session.log.conversation.id} ${task}`;
    const before = this.lines.get(line) ?? Promise.resolve();
    const mine = before.then(work, work);
    const end = mine.catch(() => undefined);
    this.lines.set(line, end);
    void end.then(() => this.lines.get(line) === end && this.lines.delete(line));
    return mine;
  }

  private makeWith(
    ref: string,
    studio: Studio,
    order: Order,
    place: Place,
    jobId: string,
    signal: AbortSignal,
  ): Promise<string> {
    signal.throwIfAborted();
    if (ref === OWN_CARD) return this.withCard(studio, order, place, jobId, signal);
    if (ref === GOOGLE_API) return this.withGoogle(studio, order, place, jobId, signal);
    if (ref === GEMINI_APP) return this.withApp(studio, order, place, jobId, signal);
    return this.withTeammate(ref, studio, order, place, signal);
  }

  /** Another AI makes it with its own subscription, or with the tool of a service. */
  private async withTeammate(
    ref: string,
    { team, driver, isReady }: Studio,
    { task, prompt, shape, seconds }: Order,
    { target, sources }: Place,
    signal: AbortSignal,
  ): Promise<string> {
    const tool = toolOf(ref);
    if (tool !== undefined && !isReady(tool)) {
      throw new Error('Not connected. The user can connect it in "Settings" of Deskterity.');
    }
    team.summon({ task, ...(tool === undefined ? fromRef(ref) : { ...driver(), tool }) });
    const request = [
      prompt,
      '',
      ...(task === 'sound' ? [] : [`Shape: ${SHAPES[shape]}.`]),
      ...(task === 'video' ? [`Length: ${seconds} seconds.`] : []),
      ...(sources.length > 0
        ? [`Start from these pictures: ${sources.map(({ file }) => file).join(', ')}`]
        : []),
      `Save the finished file exactly here: ${target}`,
      'Copy the file as it was made, without converting it.',
      'If you cannot make it, say why in one sentence and change nothing.',
    ].join('\n');
    let answer = await team.ask(task, request, signal);
    while (answer.status === 'working' && !signal.aborted) {
      answer = await team.wait(task, signal);
    }
    const file = await findMade(target, task);
    if (file === null) throw new Error(answer.text.slice(0, 800));
    return file;
  }

  /** The graphics card of the person makes it. The screen of the desk follows the work. */
  private withCard(
    studio: Studio,
    order: Order,
    { target, sources }: Place,
    jobId: string,
    signal: AbortSignal,
  ): Promise<string> {
    const { films } = this.options;
    const { task, prompt, shape, seconds } = order;
    if (task !== 'video' || !films) throw new Error('This maker only makes videos.');
    // It only knows this kind of file.
    const file = target.slice(0, -path.extname(target).length) + '.mp4';
    return this.atDesk(studio, order, OWN_CARD, file, jobId, signal, async () => {
      const { log } = studio.session;
      const tell = (percent: number): void => {
        const activity = log.activity(jobId);
        if (!activity) return;
        activity.lines = toLines(`${barOf(percent)}\n\n${prompt}`);
        studio.session.refresh();
      };
      const image = sources[0]?.file;
      await films.make({ prompt, shape, seconds, image }, file, tell, signal);
      return file;
    });
  }

  /** The official API, with the key of the person. They accept the price first. */
  private async withGoogle(
    studio: Studio,
    order: Order,
    { target, sources }: Place,
    jobId: string,
    signal: AbortSignal,
  ): Promise<string> {
    const key = studio.googleKey();
    if (key === null) {
      throw new Error(
        'The user must first add a Google key in "Settings" of Deskterity, under "Images, videos and sounds".',
      );
    }
    const { task, prompt, shape, seconds } = order;
    if (task === 'sound') throw new Error('Google makes no sounds here.');
    // Only these two exist there.
    const isPng = path.extname(target).toLowerCase() === '.png';
    const type = isPng ? 'image/png' : 'image/jpeg';
    const wanted: Omit<GoogleOrder, 'images'> = { task, prompt, shape, seconds, type };
    const file =
      task === 'video' || isPng ? target : target.slice(0, -path.extname(target).length) + '.jpg';
    return this.atDesk(studio, order, GOOGLE_API, target, jobId, signal, async (desk) => {
      const { session } = studio;
      const { id, approvals } = session.log.conversation;
      if (approvals !== 'all' && !this.accepted.has(id)) {
        const decision = await session.askPermission(
          desk.id,
          {
            kind: 'tool',
            title: shortPath(file, session.log.conversation.folder),
            lines: toLines(prompt),
            price: priceOf(wanted),
          },
          true,
          signal,
        );
        if (decision === 'always') this.accepted.add(id);
        else if (decision !== 'once') throw new Error(`The user refused the price. ${REFUSED}`);
      }
      const images = await Promise.all(
        sources.map(async (source) => ({
          data: await readFile(source.file, 'base64'),
          type: source.type,
        })),
      );
      const make = this.options.google ?? makeWithGoogle;
      await writeFile(file, await make(key, { ...wanted, images }, signal), { flag: 'wx' });
      return file;
    });
  }

  /** The person makes it in the Gemini app, with their subscription. Deskterity picks it up. */
  private withApp(
    studio: Studio,
    order: Order,
    { target, sources }: Place,
    jobId: string,
    signal: AbortSignal,
  ): Promise<string> {
    const { task } = order;
    if (task === 'sound') throw new Error('The Gemini app is not used for sounds.');
    return this.atDesk(studio, order, GEMINI_APP, target, jobId, signal, async (desk) => {
      const { session } = studio;
      const { folder } = session.log.conversation;
      const end = new AbortController();
      const until = AbortSignal.any([signal, end.signal, AbortSignal.timeout(ERRAND_MS)]);
      const errand: Errand = {
        task,
        prompt: wordsFor(order),
        file: shortPath(target, folder),
        images: sources.map(({ file }) => file),
      };
      try {
        const found = await Promise.race([
          waitForFile(this.options.downloads(), EXTENSIONS[task], until),
          session.askErrand(desk.id, errand, until),
        ]);
        if (found === null) throw new Error(`The user did not make it. ${REFUSED}`);
        const file = target.slice(0, -path.extname(target).length) + path.extname(found);
        // The one of the person stays in their downloads.
        await copyFile(found, file);
        return file;
      } finally {
        end.abort();
      }
    });
  }

  /** Shows the maker in the workshop, like any other agent. */
  private async atDesk(
    { session }: Studio,
    { task, prompt }: Order,
    ref: string,
    target: string,
    jobId: string,
    signal: AbortSignal,
    work: (desk: Agent) => Promise<string>,
  ): Promise<string> {
    const { log } = session;
    const desk: Agent = {
      id: `maker:${jobId}`,
      parentId: LEAD,
      provider: ref === OWN_CARD ? 'local' : 'gemini',
      tool: ref,
      model: null,
      role: 'tool',
      task: prompt.split('\n', 1)[0]?.slice(0, 120) ?? '',
      status: 'working',
      activities: [],
    };
    log.conversation.agents.push(desk);
    assign(log.conversation, task, ref, prompt);
    const title = `${faceOf(ref).name} (${shortPath(target, log.conversation.folder)})`;
    log.startActivity(desk, jobId, { kind: 'tool', title, lines: toLines(prompt) });
    session.refresh();
    try {
      const file = await work(desk);
      desk.status = 'done';
      log.finishActivity(jobId, false, toLines(`${task}: ${file}`));
      return file;
    } catch (error) {
      if (!signal.aborted) desk.status = 'failed';
      const text = error instanceof Error ? error.message : String(error);
      log.finishActivity(jobId, true, toLines(text));
      throw error;
    } finally {
      session.refresh();
    }
  }
}
