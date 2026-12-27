import { randomUUID } from 'node:crypto';
import { readdir, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import {
  DEFAULT_MODEL,
  type Conversation,
  type OldConversation,
  type Project,
} from '../shared/protocol.ts';
import type { Attachments } from './attachments.ts';
import { listClaude } from './claude-sdk.ts';
import { CLIENT } from './client.ts';
import { findProgram, isFolder, isInside } from './computer.ts';
import { endOf, findClaudeFile, originOf, replayClaude } from './old-claude.ts';
import { OldCodex, type OldThread } from './old-codex.ts';
import { ownWords } from './old-words.ts';
import { nameFrom, type Projects } from './projects.ts';
import { newConversation, titleFrom, Worklog } from './worklog.ts';

/** Another app may still write in it. */
const FRESH_MS = 15 * 60_000;
/** More would make the conversation slow to open. */
const MAX_MESSAGES = 3000;
const MAX_PICTURES = 300;

export interface SentPicture {
  type: string;
  /** In base64. */
  data: string;
  name?: string;
}

/** Tells an old conversation again, at the hours when it happened. */
export class Replay {
  readonly log: Worklog;
  private readonly attachments: Attachments | undefined;
  private clock = 0;
  private readonly pictures = new Map<string, SentPicture[]>();

  constructor(conversation: Conversation, attachments?: Attachments) {
    this.attachments = attachments;
    this.log = new Worklog(conversation, () => this.clock);
  }

  /** The hour of what follows. It never goes back. */
  at(time: number): void {
    if (!Number.isFinite(time)) return;
    if (this.clock === 0) this.log.conversation.createdAt = time;
    this.clock = Math.max(this.clock, time);
  }

  say(text: string, pictures: SentPicture[] = []): void {
    if (text === '' && pictures.length === 0) return;
    const { conversation, lead } = this.log;
    if (lead.status === 'working') this.log.endTurn(null);
    this.log.userSaid(text);
    const said = conversation.messages.at(-1);
    if (said && pictures.length > 0) this.pictures.set(said.id, pictures);
  }

  /** Only what is kept at the end is written on the disk. */
  async finish(): Promise<void> {
    const { conversation } = this.log;
    this.log.stopAll('idle');
    for (const agent of conversation.agents) agent.status = 'idle';
    const extra = conversation.messages.length - MAX_MESSAGES;
    if (extra > 0) {
      conversation.said = conversation.messages.length;
      conversation.messages.splice(0, extra);
    }
    conversation.updatedAt = this.clock;
    let room = MAX_PICTURES;
    for (const message of conversation.messages.toReversed()) {
      for (const picture of this.pictures.get(message.id) ?? []) {
        if (room === 0 || !this.attachments) return;
        room -= 1;
        const { type, data, name = `image.${type.split('/')[1] ?? 'png'}` } = picture;
        const file = await this.attachments.add(name, Readable.from([Buffer.from(data, 'base64')]));
        (message.files ??= []).push(file);
      }
    }
  }
}

interface Old extends Omit<OldConversation, 'project'> {
  /** Where to read it. */
  source: { file: string } | { thread: OldThread };
}

interface Options {
  projects: Projects;
  attachments?: Attachments | undefined;
  claude?: () => Promise<Old[]>;
  codex?: () => string | null;
}

const APPS: Record<string, string> = {
  'claude-desktop': 'Claude',
  't3-code': 'T3 Code',
  'Codex Desktop': 'Codex',
};

/** What the AI offers now for a model of that time: "claude-opus-4-8" is followed by "opus". */
export function modelNow(models: string[], used: string | null | undefined): string {
  const words = used?.split('-') ?? [];
  return (
    models.find((id) => id === used) ?? models.find((id) => words.includes(id)) ?? DEFAULT_MODEL
  );
}

/** A title of a few words, whatever a program put around them. */
const nameOf = (...texts: (string | null | undefined)[]): string =>
  titleFrom(texts.map((text) => ownWords(text ?? '')).find(Boolean) ?? '');

async function oldClaude(now: number): Promise<Old[]> {
  const found = await Promise.all(
    (await listClaude()).map(async (one): Promise<Old | null> => {
      const file = await findClaudeFile(one.sessionId);
      if (file === null) return null;
      const { app, folder, isOwn } = await originOf(file);
      // The app also writes in the file when it only opens it.
      const at = (await endOf(file)) ?? one.lastModified;
      // Other programs talk with Claude too: they are not conversations of the person.
      if (isOwn || app.startsWith('sdk')) return null;
      const title = nameOf(one.customTitle, one.summary, one.firstPrompt);
      return {
        id: one.sessionId,
        provider: 'claude',
        title,
        folder: folder ?? one.cwd ?? '',
        app: APPS[app] ?? 'Claude Code',
        at,
        isFresh: now - at < FRESH_MS,
        source: { file },
      };
    }),
  );
  return found.filter((one) => one !== null);
}

const fromThread = (thread: OldThread, now: number): Old => ({
  id: thread.id,
  provider: 'codex',
  title: nameOf(thread.name, thread.preview),
  folder: thread.cwd,
  app: APPS[thread.originator ?? ''] ?? thread.originator ?? 'Codex',
  at: thread.updatedAt * 1000,
  isFresh: now - thread.updatedAt * 1000 < FRESH_MS,
  ...(thread.isArchived ? { isArchived: true as const } : {}),
  source: { thread },
});

/** Where programs keep what they need: nobody chose to work there. */
const HIDDEN = [os.tmpdir(), process.env.APPDATA, process.env.LOCALAPPDATA];

/** The Codex app makes one for each request, with a name such as "u" or "com". */
const MADE_UP = /[\\/]Codex[\\/]\d{4}-\d{2}-\d{2}[\\/][^\\/]+$/;

/** True when agents can work there, among files that belong together. */
export async function canWorkIn(folder: string, home = os.homedir()): Promise<boolean> {
  if (!(await isFolder(folder)) || isInside(folder, home)) return false;
  if (HIDDEN.some((place) => place !== undefined && isInside(place, folder))) return false;
  return !MADE_UP.test(folder) || (await readdir(folder)).length > 0;
}

/** What the person calls it. */
export const projectName = ({ folder, title }: Pick<Old, 'folder' | 'title'>): string =>
  (MADE_UP.test(folder) && nameFrom(title)) || path.basename(folder) || folder;

/** The conversations that the person had with Claude Code and Codex, in any app. */
export class OldConversations {
  private readonly options: Options;

  constructor(options: Options) {
    this.options = options;
  }

  /** The latest first, without those that are already here. */
  async list(known: ReadonlySet<string>): Promise<OldConversation[]> {
    const found = await this.look(async (all) => all);
    const homes = new Map<string, Promise<boolean>>();
    return Promise.all(
      found
        .filter(({ id }) => !known.has(id))
        .map(async ({ source: _, ...one }) => {
          const canWork = homes.get(one.folder) ?? canWorkIn(one.folder);
          homes.set(one.folder, canWork);
          const known = this.options.projects.find(one.folder)?.name;
          return { ...one, project: (await canWork) ? (known ?? projectName(one)) : null };
        }),
    );
  }

  /** Copies some of them. What the other apps keep is only read. */
  async take(
    ids: string[],
    place: string,
    use: (conversation: Conversation, done: number) => Promise<void>,
  ): Promise<string[]> {
    const wanted = new Set(ids);
    return this.look(async (all, codex) => {
      const missed: string[] = [];
      let done = 0;
      for (const old of all.filter(({ id }) => wanted.has(id))) {
        done += 1;
        try {
          await use(await this.copy(old, place, codex), done);
        } catch (error) {
          console.error('Deskterity:', error);
          missed.push(old.title);
        }
      }
      return missed;
    });
  }

  private async look<Result>(
    use: (all: Old[], codex: OldCodex | null) => Promise<Result>,
  ): Promise<Result> {
    const now = Date.now();
    const command = (this.options.codex ?? findCodex)();
    const codex = command === null ? null : new OldCodex(command);
    const report = (error: unknown): never[] => {
      // One of the two must not hide the other.
      console.error('Deskterity:', error);
      return [];
    };
    try {
      const [claude, threads] = await Promise.all([
        (this.options.claude?.() ?? oldClaude(now)).catch(report),
        codex?.list().catch(report) ?? [],
      ]);
      const all = [
        ...claude,
        ...threads
          .filter(({ originator }) => originator !== CLIENT.name)
          .map((thread) => fromThread(thread, now)),
      ];
      // What Deskterity asks for itself, to propose a team.
      const mine = all.filter(({ folder }) => path.basename(folder) !== 'deskterity-advice');
      return await use(
        mine.toSorted((a, b) => b.at - a.at),
        codex,
      );
    } finally {
      codex?.close();
    }
  }

  private async copy(old: Old, place: string, codex: OldCodex | null): Promise<Conversation> {
    const { id, provider, folder, title, app, source, isArchived } = old;
    const conversation = newConversation({
      id: randomUUID(),
      provider,
      folder,
      model: DEFAULT_MODEL,
      approvals: 'ask',
      effort: 'auto',
      text: title,
      now: old.at,
    });
    const replay = new Replay(conversation, this.options.attachments);
    if ('file' in source) await replayClaude(source.file, replay);
    else await codex?.replay(source.thread, replay);
    if (conversation.messages.length === 0) throw new Error(`Nothing to read in ${id}.`);
    await replay.finish();
    if (title === '') conversation.title = titleFrom(conversation.messages[0]?.text ?? '');
    if (isArchived) conversation.isArchived = true;
    conversation.sessionId = id;
    conversation.origin = { sessionId: id, app };
    const project = await this.projectFor(old, place);
    conversation.folder = project.folder;
    if (project.isOther) conversation.untold = [{ kind: 'folder', from: folder }];
    return conversation;
  }

  /** Its own folder, or one for all those that had none. */
  private async projectFor(old: Old, place: string): Promise<Project & { isOther: boolean }> {
    const { projects } = this.options;
    if (await canWorkIn(old.folder)) {
      const known = projects.find(old.folder);
      const project = known ?? (await projects.add(old.folder));
      const name = projectName(old);
      if (!known && project.name !== name) await projects.rename(project, name);
      return { ...project, isOther: false };
    }
    const home = path.join(projects.home, place);
    const isThere = await stat(home).then(
      (info) => info.isDirectory(),
      () => false,
    );
    const shared =
      projects.find(home) ?? (await (isThere ? projects.add(home) : projects.create(place)));
    return { ...shared, isOther: true };
  }
}

const findCodex = (): string | null => findProgram('codex', process.env.DESKTERITY_CODEX);
