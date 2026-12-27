import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { describeFilm, Films, findFilms, type FilmOrder } from '../server/films.ts';
import { barOf } from '../server/makers.ts';

const FILES = [
  'diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors',
  'text_encoders/gemma4-12b-with-proj-ltx-2.5-bf16.safetensors',
  'vae/ltx-2.5-video-vae-conv-bf16.safetensors',
  'vae/ltx-2.5-audio-vae-bf16.safetensors',
  'latent_upscale_models/ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors',
];
let home: string;
let root: string;
beforeAll(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), 'films-test-'));
  root = path.join(home, 'ComfyUI_windows_portable');
  const files = [
    'python_embeded/python.exe',
    'ComfyUI/main.py',
    ...FILES.map((one) => `ComfyUI/models/${one}`),
  ];
  for (const file of files) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), '');
  }
});
afterAll(() => rm(home, { recursive: true, force: true }));

const never = new AbortController().signal;
const order = (prompt: string): FilmOrder => ({ prompt, shape: 'wide', seconds: 5 });

describe('finding ComfyUI', () => {
  it('works from the folder above it, or its own', async () => {
    for (const folder of [home, root, path.join(root, 'ComfyUI')]) {
      expect((await findFilms(folder))?.parts).toMatchObject({
        sound: 'ltx-2.5-audio-vae-bf16.safetensors',
        text: 'gemma4-12b-with-proj-ltx-2.5-bf16.safetensors',
      });
    }
  });

  it('says no when a file is missing', async () => {
    const file = path.join(root, 'ComfyUI/models', FILES[3] ?? '');
    await rm(file);
    expect(await findFilms(home)).toBeNull();
    await writeFile(file, '');
    expect(await findFilms(path.join(home, 'nowhere'))).toBeNull();
  });
});

describe('the recipe', () => {
  const parts = { model: 'm', text: 't', pictures: 'p', sound: 's', upscaler: 'u' };

  it('has the right length and size', () => {
    const film = describeFilm({ ...order('A cat'), shape: 'tall' }, parts, 'name', null, 7);
    expect(film.empty?.inputs).toMatchObject({ width: 352, height: 640, length: 121 });
    expect(film.wanted?.inputs.text).toBe('A cat');
    expect(film.start).toBeUndefined();
  });

  it('only leads to steps that exist, with and without a picture', () => {
    for (const image of [null, 'cat.png']) {
      const film = describeFilm(order('A cat'), parts, 'name', image, 7);
      const links = Object.values(film)
        .flatMap(({ inputs }) => Object.values(inputs))
        .filter((one) => Array.isArray(one));
      for (const [name] of links) expect(film).toHaveProperty(String(name));
    }
  });
});

describe('making a video', () => {
  const run = vi.fn((_: string, args: string[], options: object) =>
    spawn(
      process.execPath,
      [path.join(import.meta.dirname, 'fixtures', 'comfy.ts'), ...args.slice(2)],
      options,
    ),
  );
  const makeRoom = vi.fn(async () => undefined);
  let room = 20;
  const create = async (idleMs = 60_000): Promise<Films> => {
    const films = new Films({
      ...{ places: () => [home], makeRoom, room: async () => room, idleMs },
      run: run as unknown as typeof spawn,
    });
    await films.look();
    return films;
  };
  let films: Films;
  afterEach(async () => {
    await films.close();
    vi.clearAllMocks();
    room = 20;
  });
  const target = (name: string): string => path.join(home, `${name}.mp4`);

  it('starts once, tells how far it is, and keeps nothing', async () => {
    films = await create();
    const seen: number[] = [];
    await Promise.all([
      films.make(order('one'), target('one'), (percent) => seen.push(percent), never),
      films.make(order('two'), target('two'), () => undefined, never),
    ]);
    expect(await readFile(target('one'), 'utf8')).toBe('one');
    expect(await readFile(target('two'), 'utf8')).toBe('two');
    expect(seen).toEqual([0, 5, 25, 42, 98]);
    expect(run).toHaveBeenCalledOnce();
    expect(makeRoom).toHaveBeenCalledOnce();
    const args = run.mock.calls[0]?.[1] ?? [];
    expect(args).toContain('--disable-metadata');
    expect(args[args.indexOf('--listen') + 1]).toBe('127.0.0.1');
    await films.close();
    const folder = args[args.indexOf('--temp-directory') + 1] ?? '';
    expect(await stat(folder).catch(() => null)).toBeNull();
  });

  it('explains a failure, and works again after it', async () => {
    films = await create();
    const make = (text: string): Promise<void> =>
      films.make(order(text), target(text), () => undefined, never);
    await expect(make('fail')).rejects.toThrow('Out of memory');
    // The second try begins with a card that is free.
    expect(run).toHaveBeenCalledTimes(2);
    expect(makeRoom).toHaveBeenCalledTimes(2);
    await expect(make('crash')).rejects.toThrow('ComfyUI stopped');
    await make('fine');
    expect(await readFile(target('fine'), 'utf8')).toBe('fine');
  });

  it('stops at once when the person says so', async () => {
    films = await create();
    const controller = new AbortController();
    const work = films.make(
      order('hang'),
      target('hang'),
      (percent) => {
        if (percent > 30) controller.abort();
      },
      controller.signal,
    );
    await expect(work).rejects.toThrow();
    expect(run.mock.results[0]?.value.killed).toBe(true);
  });

  it('closes by itself when nothing more is asked', async () => {
    films = await create(50);
    await films.make(order('short'), target('short'), () => undefined, never);
    await vi.waitFor(() => expect(run.mock.results[0]?.value.killed).toBe(true), 10_000);
  });

  it('asks for the card again when it was left to the others', async () => {
    films = await create();
    for (const name of ['first', 'later']) {
      await films.make(order(name), target(name), () => undefined, never);
    }
    expect(run).toHaveBeenCalledOnce();
    expect(makeRoom).toHaveBeenCalledTimes(2);
  });

  it('does not begin when a game fills the graphics card', async () => {
    films = await create();
    room = 4;
    vi.useFakeTimers({ toFake: ['Date'] });
    const work = films.make(order('late'), target('late'), () => undefined, never);
    const end = expect(work).rejects.toThrow('only 4 GB free');
    await vi.waitFor(() => expect(makeRoom).toHaveBeenCalled(), 10_000);
    vi.setSystemTime(Date.now() + 60_000);
    await end;
    vi.useRealTimers();
    expect(run).not.toHaveBeenCalled();
  });
});

it('shows a long work without words', () => {
  expect(barOf(0)).toBe(`${'░'.repeat(20)} 0 %`);
  expect(barOf(50)).toBe(`${'█'.repeat(10)}${'░'.repeat(10)} 50 %`);
});
