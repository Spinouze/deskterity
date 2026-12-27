import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FilmInstaller,
  PIECES,
  type InstallerOptions,
  type Piece,
} from '../server/film-install.ts';
import { findFilms } from '../server/films.ts';
import { readDiskKinds } from '../server/hardware.ts';

const TAR = process.platform === 'win32' ? 'C:\\Windows\\System32\\tar.exe' : 'tar';
const ENGINE = 'ComfyUI_windows_portable';
const NAMES: [string, string][] = [
  ['text_encoders', 'gemma4-12b-with-proj-ltx-2.5-bf16.safetensors'],
  ['diffusion_models', 'ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors'],
  ['vae', 'ltx-2.5-video-vae-conv-bf16.safetensors'],
  ['vae', 'ltx-2.5-audio-vae-bf16.safetensors'],
  ['latent_upscale_models', 'ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors'],
];

const contents = new Map<string, Buffer>();
const asked: string[] = [];
/** What the server does wrong, once for each. */
let mishaps: ('cut' | 'busy' | 'no-range' | 'wrong')[] = [];
/** The server keeps the connection open, and sends nothing more. */
let hangAfter = Infinity;
let server: Server;
let pieces: Piece[];
let home: string;
let folder: string;

beforeAll(async () => {
  const source = await mkdtemp(path.join(os.tmpdir(), 'films-source-'));
  for (const file of ['python_embeded/python.exe', 'ComfyUI/main.py', 'ComfyUI/models/vae/x']) {
    await mkdir(path.dirname(path.join(source, ENGINE, file)), { recursive: true });
    await writeFile(path.join(source, ENGINE, file), file);
  }
  execFileSync(TAR, ['-cf', path.join(source, 'engine.tar'), '-C', source, ENGINE]);
  contents.set('engine.7z', await readFile(path.join(source, 'engine.tar')));
  await rm(source, { recursive: true, force: true });
  NAMES.forEach(([, name], index) => contents.set(name, Buffer.alloc(300_000 + index, index + 65)));

  server = createServer((request, response) => {
    const name = path.basename(request.url ?? '');
    const range = /bytes=(\d+)-/.exec(request.headers.range ?? '')?.[1];
    asked.push(`${name.slice(0, 10)} ${range ?? 0}`);
    const all = contents.get(name);
    if (!all) return void response.writeHead(404).end();
    const mishap = mishaps.shift();
    if (mishap === 'busy') return void response.writeHead(503).end();
    const from = mishap === 'no-range' ? 0 : Number(range ?? 0);
    const body = mishap === 'wrong' ? Buffer.alloc(all.length - from, 1) : all.subarray(from);
    response.writeHead(from > 0 ? 206 : 200, { 'content-length': body.length });
    if (mishap === 'cut') {
      response.write(body.subarray(0, 100_000), () => response.destroy());
    } else if (body.length > hangAfter) response.write(body.subarray(0, hangAfter));
    else response.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const describePiece = (name: string, to: string | null): Piece => {
    const all = contents.get(name) ?? Buffer.alloc(0);
    const hash = createHash('sha256').update(all).digest('hex');
    return { name, url: `${address}/${name}`, size: all.length, hash, to };
  };
  pieces = [
    ...NAMES.map(([to, name]) => describePiece(name, to)),
    describePiece('engine.7z', null),
  ];
});
afterAll(() => server.close());
beforeEach(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), 'films-install-'));
  folder = path.join(home, 'F', 'Deskterity', 'video-locale');
  asked.length = 0;
  mishaps = [];
  hangAfter = Infinity;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(async () => {
  vi.restoreAllMocks();
  server.closeAllConnections();
  await rm(home, { recursive: true, force: true, maxRetries: 5 });
});

const create = (options: Partial<InstallerOptions> = {}) => {
  const tryOut = vi.fn(async () => undefined);
  const close = vi.fn(async () => undefined);
  const installer = new FilmInstaller({
    films: { tryOut, close },
    pieces,
    folderOf: (letter) => path.join(home, letter, 'Deskterity', 'video-locale'),
    ...{ system: 'win32-x64', tar: TAR, wait: 1, tail: 1000, ...options },
  });
  const onMoved = vi.fn(async () => undefined);
  installer.onMoved = onMoved;
  return { installer, tryOut, close, onMoved };
};
const waitFor = async (isTrue: () => boolean): Promise<void> => {
  await vi.waitFor(() => expect(isTrue()).toBe(true), { timeout: 15_000, interval: 5 });
};
const sizeOnDisk = async (): Promise<number> => {
  const parts = path.join(folder, 'downloads');
  const names = await readdir(parts).catch(() => []);
  const all = await Promise.all(names.map((name) => readFile(path.join(parts, name))));
  return all.reduce((sum, { length }) => sum + length, 0);
};

describe('installing the video AI', () => {
  it('puts everything where Deskterity finds it, then tries it', async () => {
    const { installer, tryOut, onMoved } = create();
    const steps = new Set<string>();
    installer.onChange = () => steps.add(installer.info.work?.step ?? 'over');
    await installer.install('F');
    expect(installer.info).toMatchObject({ work: null, folder });
    expect([...steps]).toEqual(['download', 'unpack', 'try', 'over']);
    expect(tryOut).toHaveBeenCalledWith(folder, expect.anything());
    expect(onMoved).toHaveBeenCalledWith(folder, true);
    expect((await findFilms(folder))?.parts.text).toBe(NAMES[0]?.[1]);
    expect((await readdir(folder)).toSorted()).toEqual([ENGINE, 'deskterity.json']);
  });

  it('goes on by itself after a cut, without asking again for what came', async () => {
    mishaps = ['cut', 'busy', 'cut', 'busy', 'cut'];
    const { installer } = create();
    await installer.install('F');
    expect(await findFilms(folder)).not.toBeNull();
    expect(asked.some((one) => !one.endsWith(' 0'))).toBe(true);
  });

  it('stops when asked, and goes on later, even after a restart', async () => {
    hangAfter = 200_000;
    const { installer } = create({ tail: 0 });
    const work = installer.install('F');
    await waitFor(() => asked.length >= 3);
    await vi.waitFor(async () => expect(await sizeOnDisk()).toBeGreaterThan(0)).catch(() => null);
    await installer.pause();
    await work;
    expect(installer.info.work).toMatchObject({ isPaused: true, problem: null, step: 'download' });
    expect(installer.isWorking).toBe(false);

    const { installer: next } = create();
    await next.load(['C', 'F']);
    expect(next.info.work).toMatchObject({ folder, isPaused: true });
    hangAfter = Infinity;
    // Another disk was chosen since: what was begun stays where it is.
    await next.install('C');
    expect(next.info).toMatchObject({ work: null, folder });
    expect(existsSync(path.join(home, 'C'))).toBe(false);
  });

  it('says at once that the internet is lost, then goes on', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    mishaps = Array.from({ length: 3000 }, () => 'busy' as const);
    const { installer } = create({ wait: 20 });
    const work = installer.install('F');
    await waitFor(() => asked.length >= 6);
    vi.advanceTimersByTime(1000);
    expect(installer.info.work).toMatchObject({ isCut: true, minutes: null, problem: null });
    mishaps = [];
    await work;
    vi.useRealTimers();
    expect(installer.info.work).toBeNull();
  });

  it('begins again when the server ignores where it was', async () => {
    mishaps = ['cut', 'cut', 'cut', 'no-range', 'no-range', 'no-range'];
    const { installer } = create();
    await installer.install('F');
    expect(await findFilms(folder)).not.toBeNull();
  });

  it('asks once more for a file that is not the right one, then refuses it', async () => {
    mishaps = ['wrong'];
    const { installer } = create();
    await installer.install('F');
    expect(installer.info.work).toBeNull();

    await installer.remove();
    mishaps = Array.from({ length: 12 }, () => 'wrong' as const);
    await installer.install('F');
    expect(installer.info.work).toMatchObject({ problem: 'source', isPaused: false });
    expect(await findFilms(folder)).toBeNull();
  });

  it('says why it stopped', async () => {
    const [first, ...others] = pieces;
    if (!first) throw new Error('No piece.');
    const gone = create({ pieces: [{ ...first, url: `${first.url}-gone` }, ...others] });
    await gone.installer.install('F');
    expect(gone.installer.info.work).toMatchObject({ problem: 'source' });

    const offline = create({
      pieces: [{ ...first, url: 'http://127.0.0.1:9/x' }, ...others],
      giveUpMs: 20,
    });
    await offline.installer.install('F');
    expect(offline.installer.info.work).toMatchObject({ problem: 'network' });

    const broken = create({ tar: path.join(home, 'nothing.exe') });
    await broken.installer.install('F');
    expect(broken.installer.info.work).toMatchObject({ problem: 'unpack' });

    const { installer, tryOut } = create();
    tryOut.mockRejectedValueOnce(new Error('The NVIDIA driver is too old.'));
    await installer.install('F');
    expect(installer.info.work).toMatchObject({ problem: 'engine', step: 'try' });
    asked.length = 0;
    await installer.install('F');
    expect(asked).toEqual([]);
    expect(installer.info.work).toBeNull();
  });

  it('takes away only what it put there', async () => {
    const { installer, close, onMoved } = create();
    await installer.install('F');
    const own = path.join(folder, 'my notes.txt');
    await writeFile(own, 'mine');
    await installer.remove();
    expect(close).toHaveBeenCalled();
    expect(onMoved).toHaveBeenLastCalledWith(folder, false);
    expect(await readdir(folder)).toEqual(['my notes.txt']);
    expect(installer.info).toMatchObject({ work: null, folder: null });
  });

  it('completes a ComfyUI that was already there, and never removes it', async () => {
    const main = path.join(folder, ENGINE, 'ComfyUI', 'main.py');
    const python = path.join(folder, ENGINE, 'python_embeded', 'python.exe');
    for (const file of [main, python]) {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, 'mine');
    }
    const { installer } = create();
    await installer.install('F');
    expect(asked.some((one) => one.startsWith('engine'))).toBe(false);
    await installer.remove();
    expect(await readFile(main, 'utf8')).toBe('mine');
  });
});

describe('what this computer can do', () => {
  const card = { name: 'RTX', memory: 24, driver: 621 };
  const disk = (letter: string, free: number, isFast: boolean | null) => ({ letter, free, isFast });

  it('proposes a fast disk first, and never one that is too small', async () => {
    const disks = [disk('D', 2900, false), disk('C', 90, true), disk('F', 1800, true)];
    const { installer } = create({
      ...{ readCard: async () => card, readDisks: async () => [...disks, disk('E', 5, true)] },
    });
    await installer.look();
    const { machine } = installer.info;
    expect(machine?.obstacle).toBeNull();
    expect(machine?.disks.map(({ letter }) => letter)).toEqual(['F', 'C', 'D']);
  });

  it('explains what is missing', async () => {
    const why = async (options: Partial<InstallerOptions>): Promise<string | null | undefined> => {
      const { installer } = create({
        ...{ readCard: async () => card, readDisks: async () => [disk('C', 900, true)] },
        ...options,
      });
      await installer.look();
      return installer.info.machine?.obstacle;
    };
    expect(await why({ system: 'darwin-arm64' })).toBe('system');
    expect(await why({ readCard: async () => null })).toBe('card');
    expect(await why({ readCard: async () => ({ ...card, memory: 8 }) })).toBe('card');
    expect(await why({ readCard: async () => ({ ...card, driver: 551 }) })).toBe('driver');
    expect(await why({ pieces: PIECES, readDisks: async () => [disk('C', 40, true)] })).toBe(
      'room',
    );
    expect(await why({})).toBeNull();
  });

  it('understands what Windows says of the disks', () => {
    const kinds = readDiskKinds(
      'D HDD/SATA\r\nF SSD/NVMe\r\nG SSD/USB\r\nH \r\nI Unspecified/RAID\r\n',
    );
    expect([...kinds.values()]).toEqual([false, true, false, null, null]);
  });
});
