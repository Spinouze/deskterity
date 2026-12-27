import { createHash } from 'node:crypto';
import type { Dirent } from 'node:fs';
import { mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import { z } from 'zod';
import type { FileChange, FileDiff } from '../shared/protocol.ts';
import { compare } from './diff.ts';
import { SKIPPED } from './files.ts';
import { readSaved } from './saved.ts';

const pack = promisify(gzip);
const unpack = promisify(gunzip);

const MAX_FILES = 20_000;
/** Bigger files are followed, but their content is not kept. */
const MAX_ONE = 10_000_000;
const MAX_ALL = 500_000_000;
/** How many requests of a conversation can be looked at again. */
const MAX_REQUESTS = 30;
const MAX_TEXT = 2_000_000;
/** What was just written may belong to a request that is not saved yet. */
const GRACE_MS = 60 * 60_000;
const TOGETHER = 16;
const MAX_TRIES = 5;

/** A file as it was. Without a hash, its content could not be kept. */
const entrySchema = z.object({ size: z.number(), at: z.number(), hash: z.string().optional() });
type Entry = z.infer<typeof entrySchema>;
type State = Record<string, Entry>;
const stateSchema = z.record(z.string(), entrySchema);

/** Windows dates the files with a clock that moves by steps of about 16 ms: it may be late. */
const TICK_MS = 20;

/** The hour of a file that changed before it could be read. */
const LOST = -1;

interface Found {
  name: string;
  size: number;
  at: number;
  born: number;
}

const requestSchema = z.object({
  /** The message of the person. */
  id: z.string(),
  folder: z.string(),
  /** The names of the two states. The second one is missing while the agents work. */
  before: z.string(),
  after: z.string().optional(),
  /** Each return to before it, the latest one last. */
  returns: z
    .array(
      z.object({
        /** What the files held just before. */
        state: z.string(),
        files: z.array(z.string()),
        isAll: z.boolean(),
        /** The last request at that moment: once there is another one, the return stays. */
        last: z.string(),
      }),
    )
    .optional(),
});
type Request = z.infer<typeof requestSchema>;
const requestsSchema = z.array(requestSchema);

export interface Restored {
  /** How many files changed. */
  files: number;
  /** Those that could not be put back. */
  kept: string[];
  isAll: boolean;
}

/** Does the work for each thing, a few at a time. */
async function each<Item>(items: Item[], work: (item: Item) => Promise<void>): Promise<void> {
  const left = [...items];
  await Promise.all(
    Array.from({ length: TOGETHER }, async () => {
      for (let item = left.pop(); item !== undefined; item = left.pop()) await work(item);
    }),
  );
}

const isText = (content: Buffer): boolean =>
  content.length <= MAX_TEXT && !content.subarray(0, 8000).includes(0);

/** The files that are not the same in two states, by name. */
export function changesBetween(before: State, after: State): FileChange[] {
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  return names.flatMap((file): FileChange[] => {
    const [old, now] = [before[file], after[file]];
    if (!old) return [{ path: file, kind: 'added' }];
    if (!now) return [{ path: file, kind: 'removed' }];
    const isSame =
      old.hash !== undefined && now.hash !== undefined
        ? old.hash === now.hash
        : old.size === now.size && old.at === now.at;
    return isSame ? [] : [{ path: file, kind: 'changed' }];
  });
}

/**
 * Keeps the files of a project as they were before each request, so that the person can see what
 * changed and go back. It needs neither Git nor any knowledge of it. Contents that are the same
 * are only kept once.
 */
export class History {
  private readonly folder: string;
  /** The last state known for each project: an unchanged file is not read again. */
  private readonly latest = new Map<string, State>();
  /** One thing at a time for each conversation. */
  private readonly turns = new Map<string, Promise<unknown>>();
  /** The contents on their way to the disk. */
  private readonly writing = new Map<string, Promise<void>>();
  /** The request that goes on, by conversation. */
  private readonly open = new Map<string, Request>();
  /** How many things were asked for since the start. */
  private asked = 0;

  constructor(folder: string) {
    this.folder = path.resolve(folder);
  }

  /** A request starts: what the files hold now is what the person can go back to. */
  begin(conversationId: string, messageId: string, folder: string): Promise<void> {
    const startedAt = Date.now() - TICK_MS;
    return this.next(conversationId, async () => {
      const state = await this.look(folder, startedAt);
      const name = state && (await this.keepState(state));
      const former = this.open.get(conversationId);
      this.open.delete(conversationId);
      if (name === null) return;
      const known = await this.requestsOf(conversationId);
      const requests = known.filter(({ id }) => id !== messageId);
      // The person wrote again during the work: what was done until now belongs to the former one.
      const last = requests.find(({ id }) => id === former?.id);
      if (last && last.folder === folder) last.after = name;
      const request: Request = { id: messageId, folder, before: name };
      requests.push(request);
      await this.saveRequests(conversationId, requests.slice(-MAX_REQUESTS));
      this.open.set(conversationId, request);
    });
  }

  isOpen(conversationId: string): boolean {
    return this.open.has(conversationId) || this.turns.has(conversationId);
  }

  /** The agents stopped. Gives the request that ends, and what it changed. */
  finish(conversationId: string): Promise<{ id: string; changes: FileChange[] } | null> {
    return this.next(conversationId, async () => {
      const request = this.open.get(conversationId);
      if (!request) return null;
      this.open.delete(conversationId);
      const state = await this.look(request.folder);
      const before = await this.stateOf(request.before);
      if (!state || !before) return null;
      const requests = await this.requestsOf(conversationId);
      const saved = requests.find(({ id }) => id === request.id);
      if (!saved) return null;
      saved.after = await this.keepState(state);
      await this.saveRequests(conversationId, requests);
      return { id: request.id, changes: changesBetween(before, state) };
    });
  }

  /** What a request changed, line by line. Null when it is no longer known. */
  async view(conversationId: string, messageId: string): Promise<FileDiff[] | null> {
    const request = await this.find(conversationId, messageId);
    if (!request) return null;
    const before = await this.stateOf(request.before);
    const after = request.after
      ? await this.stateOf(request.after)
      : await this.look(request.folder);
    if (!before || !after) return null;
    return Promise.all(
      changesBetween(before, after).map(async (change): Promise<FileDiff> => {
        const [old, now] = [before[change.path], after[change.path]];
        const contents = await Promise.all([old, now].map((one) => this.contentOf(one)));
        const canRestore = [old, now].every((one) => one === undefined || one.hash !== undefined);
        if (contents.some((one) => one === null || !isText(one)))
          return { ...change, canRestore, isText: false, added: 0, removed: 0, lines: [] };
        const [former = '', next = ''] = contents.map((one) => (one ?? '').toString());
        return { ...change, canRestore, isText: true, ...compare(former, next) };
      }),
    );
  }

  /**
   * Puts the files back as they were before a request, or only some of them. What nobody asked the
   * agents to change stays as it is. What the files held until now is kept: the person can change
   * their mind.
   */
  restore(conversationId: string, messageId: string, only?: string[]): Promise<Restored | null> {
    return this.next(conversationId, async () => {
      const requests = await this.requestsOf(conversationId);
      const from = requests.findIndex(({ id }) => id === messageId);
      const request = requests[from];
      const wanted = request && (await this.stateOf(request.before));
      const now = wanted && (await this.look(request.folder));
      if (!request || !wanted || !now) return null;
      const changed = await this.changedBy(requests.slice(from), request.folder, now);
      const files = only ? only.filter((file) => changed.has(file)) : [...changed];
      const state = await this.keepState(now);
      const done = await this.apply(request.folder, now, wanted, new Set(files));
      const isAll = only === undefined;
      const last = requests.at(-1)?.id ?? messageId;
      request.returns = [...(request.returns ?? []), { state, files, isAll, last }];
      await this.saveRequests(conversationId, requests);
      return { ...done, isAll };
    });
  }

  /** Undoes the latest return: the files are again as they were just before it. */
  redo(conversationId: string, messageId: string): Promise<Restored | null> {
    return this.next(conversationId, async () => {
      const requests = await this.requestsOf(conversationId);
      const request = requests.find(({ id }) => id === messageId);
      const back = request?.returns?.pop();
      // Another request worked on these files since: its work would be lost.
      if (!request || !back || back.last !== requests.at(-1)?.id) return null;
      const wanted = await this.stateOf(back.state);
      const now = wanted && (await this.look(request.folder));
      if (!wanted || !now) return null;
      const done = await this.apply(request.folder, now, wanted, new Set(back.files));
      await this.saveRequests(conversationId, requests);
      return { ...done, isAll: back.isAll };
    });
  }

  /** The files that some requests changed in a project. */
  private async changedBy(requests: Request[], folder: string, now: State): Promise<Set<string>> {
    const files = new Set<string>();
    for (const request of requests) {
      if (request.folder !== folder) continue;
      const before = await this.stateOf(request.before);
      const after = request.after ? await this.stateOf(request.after) : now;
      if (!before || !after) continue;
      for (const { path: file } of changesBetween(before, after)) files.add(file);
    }
    return files;
  }

  private async apply(
    folder: string,
    now: State,
    wanted: State,
    only: Set<string>,
  ): Promise<Omit<Restored, 'isAll'>> {
    const root = await realpath(folder);
    const kept: string[] = [];
    let files = 0;
    for (const { path: name, kind } of changesBetween(wanted, now)) {
      if (!only.has(name)) continue;
      const target = path.join(root, name);
      const content = kind === 'added' ? null : await this.contentOf(wanted[name]);
      // Nothing is lost for good: what cannot be put back later stays as it is.
      const isSafe =
        (kind === 'added' || content !== null) &&
        (kind === 'removed' || now[name]?.hash !== undefined) &&
        (await isInside(root, target));
      if (!isSafe) {
        kept.push(name);
        continue;
      }
      if (content === null) await rm(target, { force: true });
      else {
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, content);
      }
      files += 1;
    }
    return { files, kept };
  }

  /**
   * Forgets the conversations that are gone, and the contents that nothing uses any more. This may
   * be long: each one is looked for at the last moment, as it may have just begun.
   */
  async tidy(isKept: (conversationId: string) => boolean): Promise<void> {
    await mkdir(this.objects, { recursive: true });
    await Promise.allSettled(this.turns.values());
    const { asked } = this;
    const used = new Set<string>();
    for (const name of await readdir(this.folder)) {
      const id = /^([0-9a-f-]{36})\.json$/.exec(name)?.[1];
      if (id === undefined) continue;
      if (!isKept(id)) {
        await rm(path.join(this.folder, name), { force: true });
        continue;
      }
      for (const { before, after, returns = [] } of await this.requestsOf(id)) {
        for (const state of [before, after, ...returns.map((one) => one.state)]) {
          if (state === undefined || used.has(state)) continue;
          used.add(state);
          for (const { hash } of Object.values((await this.stateOf(state)) ?? {}))
            if (hash !== undefined) used.add(hash);
        }
      }
    }
    const leaving = new Set<string>();
    await each(await readdir(this.objects), async (name) => {
      if (used.has(name)) return;
      const { mtimeMs } = await stat(path.join(this.objects, name));
      if (Date.now() - mtimeMs > GRACE_MS) leaving.add(name);
    });
    // A request that came meanwhile may use them: they stay until the next time.
    if (asked !== this.asked) return;
    // The next request must read these files again, to keep what they hold.
    for (const state of this.latest.values())
      for (const entry of Object.values(state))
        if (entry.hash !== undefined && leaving.has(entry.hash)) delete entry.hash;
    await each([...leaving], (name) => rm(path.join(this.objects, name), { force: true }));
  }

  private get objects(): string {
    return path.join(this.folder, 'contents');
  }

  private next<Value>(conversationId: string, work: () => Promise<Value>): Promise<Value> {
    this.asked += 1;
    const turn = (this.turns.get(conversationId) ?? Promise.resolve())
      .catch(() => undefined)
      .then(work);
    this.turns.set(conversationId, turn);
    const end = (): void => {
      if (this.turns.get(conversationId) === turn) this.turns.delete(conversationId);
    };
    turn.then(end, end);
    return turn;
  }

  /**
   * Reads what the project holds. Null when it has too many files. With `since`, a file that
   * changed after this moment is taken as it was known before: an agent may already be at work.
   */
  private async look(folder: string, since = Infinity): Promise<State | null> {
    // Before anything else: another conversation may look at this folder meanwhile.
    const former = this.latest.get(folder) ?? {};
    const found: Found[] = [];
    const isRead = await this.walk(folder, '', found);
    if (!isRead) return null;
    const state: State = {};
    let room = MAX_ALL;
    // The small ones first: they are what people write.
    for (const one of found.sort((a, b) => a.size - b.size)) {
      const known = former[one.name];
      const isSame = known?.size === one.size && known.at === one.at && known.hash !== undefined;
      if (known && (isSame || one.at >= since)) state[one.name] = known;
      else if (one.at < since) state[one.name] = { size: one.size, at: one.at };
      // An agent has just made it: it was not there before. An older one has lost what it held.
      else if (one.born < since) state[one.name] = { size: one.size, at: LOST };
    }
    const missing = Object.entries(state).filter(([, { hash, size, at }]) => {
      if (hash !== undefined || at === LOST) return false;
      room -= size;
      return size <= MAX_ONE && room >= 0;
    });
    await each(missing, async ([name, entry]) => {
      try {
        entry.hash = await this.keep(await readFile(path.join(folder, name)));
      } catch {
        // In use, or gone meanwhile: it is only followed by its size and its hour.
      }
    });
    this.latest.set(folder, state);
    return state;
  }

  private async walk(root: string, inside: string, found: Found[]): Promise<boolean> {
    let entries: Dirent[];
    try {
      entries = await readdir(path.join(root, inside), { withFileTypes: true });
    } catch {
      return inside !== '';
    }
    const folders: string[] = [];
    const files: string[] = [];
    for (const entry of entries) {
      const name = inside === '' ? entry.name : `${inside}/${entry.name}`;
      // A link may lead out of the project.
      if (entry.isDirectory() && !SKIPPED.test(entry.name)) folders.push(name);
      else if (entry.isFile()) files.push(name);
    }
    await each(files, async (name) => {
      const info = await stat(path.join(root, name)).catch(() => null);
      if (info) found.push({ name, size: info.size, at: info.mtimeMs, born: info.birthtimeMs });
    });
    if (found.length > MAX_FILES) return false;
    for (const name of folders) if (!(await this.walk(root, name, found))) return false;
    return true;
  }

  /** Writes a content once, under a name that comes from what it holds. */
  private async keep(content: Buffer): Promise<string> {
    const hash = createHash('sha256').update(content).digest('hex');
    // Two files that hold the same: Windows would refuse to write both at once.
    const writing = this.writing.get(hash) ?? this.write(hash, content);
    this.writing.set(hash, writing);
    try {
      await writing;
    } finally {
      this.writing.delete(hash);
    }
    return hash;
  }

  private async write(hash: string, content: Buffer): Promise<void> {
    const file = path.join(this.objects, hash);
    const isThere = async (): Promise<boolean> => (await stat(file).catch(() => null)) !== null;
    if (await isThere()) return;
    await mkdir(this.objects, { recursive: true });
    const draft = `${file}.${process.pid}-${Math.random().toString(36).slice(2)}.tmp`;
    await writeFile(draft, await pack(content, { level: 1 }), { mode: 0o600 });
    for (let tries = 1; ; tries += 1) {
      try {
        return await rename(draft, file);
      } catch (error) {
        // An antivirus may read it for a moment, or another Deskterity just wrote the same.
        if ((await isThere()) || tries === MAX_TRIES) {
          await rm(draft, { force: true });
          if (await isThere()) return;
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, tries * 40));
      }
    }
  }

  /** Nothing for a file that was not there, null for one whose content was not kept. */
  private async contentOf(entry: Entry | undefined): Promise<Buffer | null> {
    if (entry === undefined) return Buffer.alloc(0);
    if (entry.hash === undefined) return null;
    return this.read(entry.hash);
  }

  private async read(hash: string): Promise<Buffer | null> {
    try {
      return await unpack(await readFile(path.join(this.objects, hash)));
    } catch {
      return null;
    }
  }

  private keepState(state: State): Promise<string> {
    const sorted = Object.fromEntries(
      Object.entries(state).toSorted(([a], [b]) => (a < b ? -1 : 1)),
    );
    return this.keep(Buffer.from(JSON.stringify(sorted)));
  }

  private async stateOf(name: string): Promise<State | null> {
    if (!/^[0-9a-f]{64}$/.test(name)) return null;
    const content = await this.read(name);
    return content && stateSchema.parse(JSON.parse(content.toString()));
  }

  private fileOf(conversationId: string): string {
    return path.join(this.folder, `${z.uuid().parse(conversationId)}.json`);
  }

  private async requestsOf(conversationId: string): Promise<Request[]> {
    return (await readSaved(this.fileOf(conversationId), requestsSchema)) ?? [];
  }

  private async find(conversationId: string, messageId: string): Promise<Request | undefined> {
    return (await this.requestsOf(conversationId)).find(({ id }) => id === messageId);
  }

  private async saveRequests(conversationId: string, requests: Request[]): Promise<void> {
    await mkdir(this.folder, { recursive: true });
    const file = this.fileOf(conversationId);
    await writeFile(`${file}.tmp`, JSON.stringify(requests), 'utf8');
    await rename(`${file}.tmp`, file);
  }
}

/** A folder may have been replaced by a link since. */
async function isInside(root: string, target: string): Promise<boolean> {
  let place = path.dirname(target);
  for (;;) {
    const real = await realpath(place).catch(() => null);
    if (real !== null) return real === root || real.startsWith(root + path.sep);
    const above = path.dirname(place);
    if (above === place) return false;
    place = above;
  }
}
