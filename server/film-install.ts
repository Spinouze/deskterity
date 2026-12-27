import { execFile } from 'node:child_process';
import { createHash, type Hash } from 'node:crypto';
import { constants, existsSync } from 'node:fs';
import {
  mkdir,
  open,
  readFile,
  rename,
  rm,
  rmdir,
  stat,
  statfs,
  writeFile,
  type FileHandle,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import type {
  Disk,
  FilmsInstall,
  FilmsMachine,
  FilmsWork,
  InstallProblem,
} from '../shared/protocol.ts';
import { filmFolder, findFilms, type Films } from './films.ts';
import { readDisks, readNvidia, type Nvidia } from './hardware.ts';

/** Exact versions: a file that changed since is refused. */
export interface Piece {
  name: string;
  url: string;
  size: number;
  hash: string;
  /** Its place among the models of ComfyUI. Null for ComfyUI itself. */
  to: string | null;
}

const HUB = 'https://huggingface.co';
const TRANSFORMER = `${HUB}/comfyicu/LTX-2.5/resolve/1026e00f808dbd9601911479b22d65b760737dc8`;
const OTHERS = `${HUB}/unsloth/LTX-2.5-GGUF/resolve/ac3c540c6025903784336e99b2dc179385c4c3b7`;

const model = (from: string, to: string, name: string, size: number, hash: string): Piece => ({
  name,
  url: `${from}/${to}/${name}`,
  size,
  hash,
  to,
});

/**
 * ComfyUI is under GPL-3.0, from its own releases. LTX-2.5 is under the community license of
 * Lightricks, that the person accepts first. These copies are identical to the ones of Lightricks,
 * and need no account.
 */
export const PIECES: Piece[] = [
  model(
    OTHERS,
    'text_encoders',
    'gemma4-12b-with-proj-ltx-2.5-bf16.safetensors',
    26_263_858_182,
    'ef7243612fdae7a75cb4d5cee9433e81380675fb6c213bd98ae74a9cd16561d1',
  ),
  model(
    TRANSFORMER,
    'diffusion_models',
    'ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors',
    21_504_034_224,
    'c4279eeff115cbeaca494bd2183e7d768c38fe85a184dc6afbb7159157c44334',
  ),
  {
    name: 'ComfyUI_windows_portable_nvidia.7z',
    url: 'https://github.com/Comfy-Org/ComfyUI/releases/download/v0.50.0/ComfyUI_windows_portable_nvidia.7z',
    size: 1_970_315_900,
    hash: 'ee186ed7678eba4ce4afde6c1d4c0ff8eff708043fa7bf926c2bdb28e7b59f1d',
    to: null,
  },
  model(
    OTHERS,
    'vae',
    'ltx-2.5-video-vae-conv-bf16.safetensors',
    1_452_269_922,
    '685b06ee3d9b2039647698fc4ea33175112462fc374e2777312c907897dfce8d',
  ),
  model(
    OTHERS,
    'latent_upscale_models',
    'ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors',
    995_778_752,
    'eb5a71fe4068ee87ccdb1c3aa635e547ca76bd2d30ae20ae889f2c325c0677e8',
  ),
  model(
    OTHERS,
    'vae',
    'ltx-2.5-audio-vae-bf16.safetensors',
    364_866_540,
    'c52733d37f6a7fb7949c3dc0fb468c6cb2169e4d836983a73babb9f0d54837a5',
  ),
];

/** The folder inside the archive, and where `findFilms` looks for it. */
const ENGINE = 'ComfyUI_windows_portable';
const PARTS = 'downloads';
/** Says that Deskterity made this folder, and may take it away. */
const MARK = 'deskterity.json';

const GB = 1e9;
/** ComfyUI once out of its archive, and some air for the rest of the computer. */
const UNPACKED = 8 * GB;
const AIR = 5 * GB;
/** In GB. The largest cards sold with 16 GB show a little less. */
const CARD = 15.5;
/** What it was really tried with. */
const TESTED = { graphics: 23.5, memory: 60 };
/** The first driver of NVIDIA that knows CUDA 13. */
const DRIVER = 580;

const AT_ONCE = 3;
/** The last bytes may not have reached the disk when the computer was cut. */
const TAIL = 16 * 1024 ** 2;
const BATCH = 1024 ** 2;
const STALL_MS = 30_000;
const LONGEST_WAIT_MS = 30_000;
/** A cut of the internet is usual during such a long download. */
const GIVE_UP_MS = 30 * 60_000;
const TELL_MS = 1000;
/** Speed over the last moments, in number of measures. */
const MEASURES = 20;

class Problem extends Error {
  readonly kind: InstallProblem;
  constructor(kind: InstallProblem, detail: string) {
    super(detail);
    this.kind = kind;
  }
}

const sizeOf = async (file: string): Promise<number> =>
  (await stat(file).catch(() => null))?.size ?? 0;

/** An antivirus often holds a new folder for a moment. */
async function move(from: string, to: string): Promise<void> {
  for (let tries = 0; ; tries += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (tries >= 60 || !['EPERM', 'EBUSY', 'EACCES'].includes(code ?? '')) throw error;
      await sleep(500);
    }
  }
}

const isFull = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOSPC';

export interface InstallerOptions {
  films: Pick<Films, 'tryOut' | 'close'>;
  pieces?: Piece[];
  system?: string;
  folderOf?: (letter: string) => string;
  letters?: () => string[];
  tar?: string;
  readCard?: () => Promise<Nvidia | null>;
  readDisks?: () => Promise<Disk[]>;
  /** Waits after the first failures, in milliseconds. */
  wait?: number;
  giveUpMs?: number;
  tail?: number;
}

/** Downloads ComfyUI and LTX-2.5, checks them and puts them where Deskterity finds them. */
export class FilmInstaller {
  onChange: () => void = () => undefined;
  /** It came to this folder, or left it. */
  onMoved: (folder: string, isHere: boolean) => Promise<void> = () => Promise.resolve();
  private machine: FilmsMachine | null = null;
  private work: FilmsWork | null = null;
  private folder: string | null = null;
  private readonly options: InstallerOptions;
  private readonly pieces: Piece[];
  private readonly folderOf: (letter: string) => string;
  private controller: AbortController | null = null;
  private current: Promise<void> = Promise.resolve();
  private looking: Promise<void> | null = null;

  constructor(options: InstallerOptions) {
    this.options = options;
    this.pieces = options.pieces ?? PIECES;
    this.folderOf = options.folderOf ?? filmFolder;
  }

  get info(): FilmsInstall {
    return { machine: this.machine, work: this.work, folder: this.folder };
  }

  get isWorking(): boolean {
    return this.controller !== null;
  }

  private get total(): number {
    return this.pieces.reduce((sum, { size }) => sum + size, 0);
  }

  /** Finds what a former Deskterity installed, or did not finish. */
  async load(letters: string[]): Promise<void> {
    for (const folder of letters.map(this.folderOf)) {
      if (this.work === null && existsSync(path.join(folder, PARTS))) {
        const sizes = await Promise.all(this.pieces.map((piece) => this.received(folder, piece)));
        const percent = this.percentOf(sizes.reduce((sum, size) => sum + size, 0));
        this.work = { ...this.start(folder), percent, isPaused: true };
      } else if (this.folder === null && existsSync(path.join(folder, MARK))) {
        if (await findFilms(folder)) this.folder = folder;
      }
    }
  }

  /** Can this computer do it, and on which disk? */
  look(): Promise<void> {
    this.looking ??= this.examine().finally(() => {
      this.looking = null;
    });
    return this.looking;
  }

  private async examine(): Promise<void> {
    const system = this.options.system ?? `${process.platform}-${process.arch}`;
    const isPossible = system === 'win32-x64';
    const [card, all] = isPossible
      ? await Promise.all([
          (this.options.readCard ?? readNvidia)(),
          (this.options.readDisks ?? readDisks)(),
        ])
      : [null, []];
    const room = (this.total + UNPACKED + AIR) / GB;
    const disks = all
      .filter(({ free }) => free >= room)
      .toSorted((a, b) => Number(b.isFast) - Number(a.isFast) || b.free - a.free);
    const memory = os.totalmem() / 1024 ** 3;
    const graphics = card?.memory ?? 0;
    this.machine = {
      card: card?.name ?? null,
      graphics: Math.round(graphics),
      memory: Math.round(memory),
      isTested: graphics >= TESTED.graphics && memory >= TESTED.memory,
      disks,
      download: Math.round(this.total / GB),
      room: Math.ceil(room),
      obstacle: !isPossible
        ? 'system'
        : graphics < CARD
          ? 'card'
          : (card?.driver ?? 0) < DRIVER
            ? 'driver'
            : disks.length === 0
              ? 'room'
              : null,
    };
    this.onChange();
  }

  install(letter: string): Promise<void> {
    if (this.controller) return this.current;
    // What was begun goes on where it is.
    const folder = this.work?.folder ?? this.folderOf(letter);
    const controller = new AbortController();
    this.controller = controller;
    this.show({ ...this.start(folder), percent: this.work?.percent ?? 0 });
    this.current = this.run(folder, controller.signal)
      .then(
        () => {
          this.work = null;
          this.folder = folder;
          return this.onMoved(folder, true);
        },
        (error: unknown) => this.fail(error, controller.signal.aborted),
      )
      .catch((error: unknown) => console.error('Deskterity:', error))
      .finally(() => {
        this.controller = null;
        this.onChange();
      });
    return this.current;
  }

  /** What is already here stays for the next time. */
  async pause(): Promise<void> {
    if (this.work?.step !== 'download' && this.work?.step !== 'unpack') return;
    this.controller?.abort();
    await this.current;
  }

  /** Takes away what Deskterity put there, finished or not. Nothing else. */
  async remove(): Promise<void> {
    const folder = this.work?.folder ?? this.folder;
    if (this.controller || folder === null) return;
    const controller = new AbortController();
    this.controller = controller;
    this.show({ ...this.start(folder), step: 'remove' });
    try {
      await this.options.films.close();
      const isOurs = await this.isOurs(folder);
      for (const name of [PARTS, ...(isOurs ? [ENGINE, MARK] : [])]) {
        const options = { recursive: true, force: true, maxRetries: 10, retryDelay: 300 };
        await rm(path.join(folder, name), options);
      }
      // Only when nothing is left in them.
      await rmdir(folder)
        .then(() => rmdir(path.dirname(folder)))
        .catch(() => undefined);
      this.work = null;
      this.folder = null;
      await this.onMoved(folder, false);
    } catch (error) {
      this.fail(error, false);
    } finally {
      this.controller = null;
      this.onChange();
    }
  }

  async close(): Promise<void> {
    this.controller?.abort();
    await this.current;
  }

  private start(folder: string): FilmsWork {
    return {
      ...{ folder, step: 'download', percent: 0, minutes: null },
      ...{ isPaused: false, isCut: false, problem: null, detail: null },
    };
  }

  private show(work: Partial<FilmsWork> & Pick<FilmsWork, 'step'>): void {
    this.work = { ...(this.work ?? this.start('')), ...work };
    this.onChange();
  }

  private fail(error: unknown, isPaused: boolean): void {
    if (!this.work) return;
    const problem = error instanceof Problem ? error.kind : isFull(error) ? 'room' : 'unknown';
    const detail = error instanceof Error ? error.message : String(error);
    if (!isPaused) console.error('Deskterity:', error);
    this.work = {
      ...this.work,
      ...{ minutes: null, isCut: false, isPaused },
      ...(isPaused ? { problem: null, detail: null } : { problem, detail }),
    };
  }

  private async run(folder: string, signal: AbortSignal): Promise<void> {
    await this.download(folder, signal);
    await this.unpack(folder, signal);
    this.show({ step: 'try', minutes: null });
    await this.options.films.tryOut(folder, signal).catch((error: unknown) => {
      signal.throwIfAborted();
      throw new Problem('engine', error instanceof Error ? error.message : String(error));
    });
  }

  private async isOurs(folder: string): Promise<boolean> {
    const text = await readFile(path.join(folder, MARK), 'utf8').catch(() => '');
    return text.includes('"Deskterity"');
  }

  private hasEngine(folder: string): boolean {
    const engine = path.join(folder, ENGINE);
    return (
      existsSync(path.join(engine, 'ComfyUI', 'main.py')) &&
      existsSync(path.join(engine, 'python_embeded', 'python.exe'))
    );
  }

  private placeOf(folder: string, { to, name }: Piece): string | null {
    return to === null ? null : path.join(folder, ENGINE, 'ComfyUI', 'models', to, name);
  }

  /** In its place, or checked and waiting for the others. */
  private async isHere(folder: string, piece: Piece): Promise<boolean> {
    const place = this.placeOf(folder, piece);
    if (place === null ? this.hasEngine(folder) : (await sizeOf(place)) === piece.size) return true;
    return (await sizeOf(path.join(folder, PARTS, piece.name))) === piece.size;
  }

  private async received(folder: string, piece: Piece): Promise<number> {
    if (await this.isHere(folder, piece)) return piece.size;
    return Math.min(piece.size, await sizeOf(path.join(folder, PARTS, `${piece.name}.part`)));
  }

  private percentOf(bytes: number): number {
    return Math.min(99, Math.floor((100 * bytes) / this.total));
  }

  private async download(folder: string, signal: AbortSignal): Promise<void> {
    const parts = path.join(folder, PARTS);
    await mkdir(parts, { recursive: true });
    if (!this.hasEngine(folder)) {
      await writeFile(path.join(folder, MARK), JSON.stringify({ madeBy: 'Deskterity' }));
    }
    const got = new Map<Piece, number>();
    const queue: Piece[] = [];
    for (const piece of this.pieces) {
      got.set(piece, await this.received(folder, piece));
      if (!(await this.isHere(folder, piece))) queue.push(piece);
    }
    const sum = (): number => [...got.values()].reduce((all, size) => all + size, 0);
    const { bavail, bsize } = await statfs(folder);
    const needed = this.total - sum() + (this.hasEngine(folder) ? 0 : UNPACKED);
    if (this.pieces === PIECES && bavail * bsize < needed) {
      throw new Problem('room', `${Math.ceil(needed / GB)} GB are needed on this disk.`);
    }

    /** Those on their way, and whether their connection is lost. */
    const active = new Map<Piece, boolean>();
    const measures: { at: number; bytes: number }[] = [];
    const tell = (): void => {
      const now = { at: Date.now(), bytes: sum() };
      const isCut = active.size > 0 && [...active.values()].every(Boolean);
      if (isCut) measures.length = 0;
      measures.push(now);
      if (measures.length > MEASURES) measures.shift();
      const [first = now] = measures;
      const speed = (now.bytes - first.bytes) / Math.max(1, now.at - first.at);
      const minutes =
        measures.length < 5 || speed <= 0
          ? null
          : Math.ceil((this.total - now.bytes) / speed / 60_000);
      const percent = this.percentOf(now.bytes);
      const { work } = this;
      if (work?.percent === percent && work.minutes === minutes && work.isCut === isCut) return;
      this.show({ step: 'download', percent, minutes, isCut });
    };
    const timer = setInterval(tell, TELL_MS);
    const inner = new AbortController();
    const either = AbortSignal.any([signal, inner.signal]);
    const workers = Array.from({ length: AT_ONCE }, async () => {
      for (let piece = queue.shift(); piece; piece = queue.shift()) {
        const one = piece;
        active.set(one, false);
        await this.receive(one, parts, either, {
          count: (bytes) => got.set(one, bytes),
          cut: (isCut) => active.set(one, isCut),
        });
        active.delete(one);
      }
    });
    try {
      await Promise.all(workers);
    } catch (error) {
      inner.abort();
      await Promise.allSettled(workers);
      throw error;
    } finally {
      clearInterval(timer);
    }
  }

  /** Downloads one file, whatever happens to the connection, and checks it. */
  private async receive(
    piece: Piece,
    parts: string,
    signal: AbortSignal,
    tell: { count: (bytes: number) => void; cut: (isCut: boolean) => void },
  ): Promise<void> {
    const part = path.join(parts, `${piece.name}.part`);
    for (let isSecond = false; ; isSecond = true) {
      const file = await open(part, constants.O_RDWR | constants.O_CREAT);
      let digest: string;
      try {
        digest = await this.fill(file, piece, signal, tell);
        await file.sync();
      } finally {
        await file.close();
      }
      if (digest === piece.hash) return move(part, path.join(parts, piece.name));
      await rm(part, { force: true });
      tell.count(0);
      if (isSecond) throw new Problem('source', `${piece.name} is not the expected file.`);
    }
  }

  private async fill(
    file: FileHandle,
    piece: Piece,
    signal: AbortSignal,
    tell: { count: (bytes: number) => void; cut: (isCut: boolean) => void },
  ): Promise<string> {
    const { size: before } = await file.stat();
    let at = Math.max(0, Math.min(before, piece.size) - (this.options.tail ?? TAIL));
    let hash = createHash('sha256');
    await file.truncate(at);
    tell.count(at);
    if (at > 0) {
      const again = { start: 0, end: at - 1, autoClose: false, highWaterMark: 4 * BATCH, signal };
      for await (const chunk of file.createReadStream(again)) hash.update(chunk as Buffer);
    }
    const add = async (chunks: Uint8Array[], size: number): Promise<void> => {
      const { bytesWritten } = await file.writev(chunks, at);
      if (bytesWritten !== size) throw new Problem('room', 'The disk is full.');
      for (const chunk of chunks) hash.update(chunk);
      at += size;
      tell.count(at);
      tell.cut(false);
    };
    let last = Date.now();
    for (let tries = 0; at < piece.size; tries += 1) {
      const from = at;
      try {
        await this.read(piece, at, signal, {
          // The server sends everything again.
          restart: async () => {
            at = 0;
            hash = createHash('sha256');
            await file.truncate(0);
          },
          add,
        });
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof Problem || isFull(error)) throw error;
        if (at > from) {
          tries = 0;
          last = Date.now();
        }
        if (Date.now() - last > (this.options.giveUpMs ?? GIVE_UP_MS)) {
          throw new Problem('network', error instanceof Error ? error.message : String(error));
        }
        tell.cut(true);
        const wait = Math.min(LONGEST_WAIT_MS, (this.options.wait ?? 1000) * 2 ** tries);
        await sleep(wait, undefined, { signal });
      }
    }
    return (hash as Hash).digest('hex');
  }

  private async read(
    { url, size }: Piece,
    from: number,
    signal: AbortSignal,
    to: {
      restart: () => Promise<void>;
      add: (chunks: Uint8Array[], size: number) => Promise<void>;
    },
  ): Promise<void> {
    const stall = new AbortController();
    const late = (): void => stall.abort(new Error('Nothing comes any more.'));
    let timer = setTimeout(late, STALL_MS);
    try {
      const response = await fetch(url, {
        headers: from > 0 ? { range: `bytes=${from}-` } : {},
        signal: AbortSignal.any([signal, stall.signal]),
      });
      const { status, body } = response;
      if ([401, 403, 404, 410].includes(status)) {
        await body?.cancel();
        throw new Problem('source', `${new URL(url).host} answered ${status}.`);
      }
      if (!response.ok || !body) throw new Error(`${new URL(url).host} answered ${status}.`);
      let at = from;
      if (from > 0 && status !== 206) {
        await to.restart();
        at = 0;
      }
      let chunks: Uint8Array[] = [];
      let waiting = 0;
      const flush = async (): Promise<void> => {
        if (waiting === 0) return;
        const [some, bytes] = [chunks, waiting];
        [chunks, waiting] = [[], 0];
        await to.add(some, bytes);
      };
      try {
        for await (const chunk of body) {
          clearTimeout(timer);
          timer = setTimeout(late, STALL_MS);
          at += chunk.length;
          if (at > size) throw new Problem('source', 'This file is longer than expected.');
          chunks.push(chunk);
          waiting += chunk.length;
          if (waiting >= BATCH) await flush();
        }
      } finally {
        // Also after a cut: what came is not asked again.
        await flush();
      }
      if (at < size) throw new Error('The connection ended too early.');
    } finally {
      clearTimeout(timer);
    }
  }

  /** The last model to arrive makes everything ready: it can be cut at any time. */
  private async unpack(folder: string, signal: AbortSignal): Promise<void> {
    this.show({ step: 'unpack', percent: 100, minutes: null, isCut: false });
    const parts = path.join(folder, PARTS);
    const archive = this.pieces.find(({ to }) => to === null);
    if (!this.hasEngine(folder) && archive) {
      const fresh = path.join(parts, ENGINE);
      await rm(fresh, { recursive: true, force: true, maxRetries: 10 });
      const windows = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
      const args = ['-xf', path.join(parts, archive.name), '-C', parts];
      await promisify(execFile)(this.options.tar ?? windows, args, {
        ...{ signal, windowsHide: true },
      }).catch((error: unknown) => {
        signal.throwIfAborted();
        const text = error instanceof Error ? error.message : String(error);
        throw new Problem(/no space|not enough space/i.test(text) ? 'room' : 'unpack', text);
      });
      await move(fresh, path.join(folder, ENGINE));
      if (!this.hasEngine(folder)) throw new Problem('unpack', 'The archive is not complete.');
    }
    for (const piece of this.pieces) {
      const place = this.placeOf(folder, piece);
      if (place === null || (await sizeOf(place)) === piece.size) continue;
      await mkdir(path.dirname(place), { recursive: true });
      await move(path.join(parts, piece.name), place);
    }
    await rm(parts, { recursive: true, force: true, maxRetries: 10 });
  }
}
