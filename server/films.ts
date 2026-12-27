import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { WebSocket } from 'ws';
import { z } from 'zod';
import type { Shape } from './google.ts';
import { freePort } from './voices.ts';

/** What LTX-2.5 needs in the "models" folder of ComfyUI. */
const PARTS = {
  model: ['diffusion_models', /ltx-?2\.5.*distilled.*\.safetensors$/i],
  text: ['text_encoders', /ltx-?2\.5.*\.safetensors$/i],
  pictures: ['vae', /ltx-?2\.5-video-vae.*\.safetensors$/i],
  sound: ['vae', /ltx-?2\.5-audio-vae.*\.safetensors$/i],
  upscaler: ['latent_upscale_models', /ltx-?2\.5.*spatial-upscaler-x2.*\.safetensors$/i],
} as const satisfies Record<string, readonly [string, RegExp]>;
type Part = keyof typeof PARTS;

export interface FilmPlace {
  python: string;
  main: string;
  parts: Record<Part, string>;
}

const PYTHONS = [
  '../python_embeded/python.exe',
  '.venv/Scripts/python.exe',
  'venv/Scripts/python.exe',
  '.venv/bin/python',
  'venv/bin/python',
];

/** ComfyUI with everything LTX-2.5 needs. Null when something is missing. */
export async function findFilms(folder: string): Promise<FilmPlace | null> {
  for (const inside of ['', 'ComfyUI', 'ComfyUI_windows_portable/ComfyUI']) {
    const root = path.join(folder, inside);
    const main = path.join(root, 'main.py');
    const python = PYTHONS.map((one) => path.join(root, one)).find((one) => existsSync(one));
    if (!existsSync(main) || python === undefined) continue;
    const found = await Promise.all(
      Object.entries(PARTS).map(async ([part, [where, look]]) => {
        const names = await readdir(path.join(root, 'models', where)).catch(() => []);
        return [part, names.find((name) => look.test(name))] as const;
      }),
    );
    if (found.some(([, name]) => name === undefined)) continue;
    return { python, main, parts: Object.fromEntries(found) as Record<Part, string> };
  }
  return null;
}

/** Short, near the root of the disk: ComfyUI has very long names inside. */
export const filmFolder = (letter: string): string =>
  path.join(`${letter}:\\`, 'Deskterity', 'video-locale');

export const diskLetters = (): string[] =>
  process.platform === 'win32'
    ? [...'CDEFGHIJKLMNOPQRSTUVWXYZ'].filter((letter) => existsSync(`${letter}:\\`))
    : [];

/** Where it may be when the person said nothing. */
const usualPlaces = (): string[] => [
  ...diskLetters().map(filmFolder),
  path.join(os.homedir(), 'ComfyUI'),
];

export interface FilmOrder {
  prompt: string;
  shape: Shape;
  seconds: number;
  /** The picture that the video starts from. */
  image?: string | undefined;
}

const FRAMES = 24;
/** Multiples of 64: the first pass works at half this size. */
const SIZES: Record<Shape, [number, number]> = {
  wide: [1280, 704],
  tall: [704, 1280],
  square: [960, 960],
};
const AVOID = 'pc game, console game, video game, cartoon, childish, ugly';

/** The official recipe of LTX-2.5 in two passes, as ComfyUI wants it. */
export function describeFilm(
  { prompt, shape, seconds }: FilmOrder,
  parts: Record<Part, string>,
  name: string,
  image: string | null,
  seed: number,
): Record<string, { class_type: string; inputs: Record<string, unknown> }> {
  const [width, height] = SIZES[shape];
  const length = seconds * FRAMES + 1;
  const node = (class_type: string, inputs: Record<string, unknown>) => ({ class_type, inputs });
  const sampler = { guider: ['guide', 0], sampler: ['sampler', 0] };
  const start = (latent: [string, number]) =>
    node('LTXVImgToVideoInplace', {
      ...{ vae: ['vae', 0], image: ['ready', 0], latent, strength: 1, bypass: false },
    });
  return {
    model: node('UNETLoader', { unet_name: parts.model, weight_dtype: 'default' }),
    clip: node('CLIPLoader', { clip_name: parts.text, type: 'ltxv', device: 'default' }),
    vae: node('VAELoader', { vae_name: parts.pictures }),
    ears: node('VAELoader', { vae_name: parts.sound }),
    upscaler: node('LatentUpscaleModelLoader', { model_name: parts.upscaler }),
    wanted: node('CLIPTextEncode', { clip: ['clip', 0], text: prompt }),
    avoided: node('CLIPTextEncode', { clip: ['clip', 0], text: AVOID }),
    words: node('LTXVConditioning', {
      ...{ positive: ['wanted', 0], negative: ['avoided', 0], frame_rate: FRAMES },
    }),
    guide: node('LTXVDualCFGGuider', {
      ...{ model: ['model', 0], positive: ['words', 0], negative: ['words', 1] },
      ...{ video_cfg: 1, audio_cfg: 1 },
    }),
    sampler: node('KSamplerSelect', { sampler_name: 'euler_ancestral' }),
    empty: node('EmptyLTXVLatentVideo', {
      ...{ width: width / 2, height: height / 2, length, batch_size: 1 },
    }),
    silence: node('LTXVEmptyLatentAudio', {
      ...{ audio_vae: ['ears', 0], frames_number: length, frame_rate: FRAMES, batch_size: 1 },
    }),
    ...(image === null
      ? {}
      : {
          photo: node('LoadImage', { image }),
          ready: node('LTXVPreprocess', { image: ['photo', 0], img_compression: 18 }),
          start: start(['empty', 0]),
          restart: start(['larger', 0]),
        }),
    draft: node('LTXVConcatAVLatent', {
      ...{ video_latent: [image === null ? 'empty' : 'start', 0], audio_latent: ['silence', 0] },
    }),
    chance: node('RandomNoise', { noise_seed: seed }),
    steps: node('ManualSigmas', {
      sigmas: '1.0, 0.99375, 0.9875, 0.98125, 0.975, 0.909375, 0.725, 0.421875, 0.0',
    }),
    first: node('SamplerCustomAdvanced', {
      ...{ ...sampler, noise: ['chance', 0], sigmas: ['steps', 0], latent_image: ['draft', 0] },
    }),
    halves: node('LTXVSeparateAVLatent', { av_latent: ['first', 0] }),
    larger: node('LTXVLatentUpsampler', {
      ...{ samples: ['halves', 0], upscale_model: ['upscaler', 0], vae: ['vae', 0] },
    }),
    fine: node('LTXVConcatAVLatent', {
      ...{ video_latent: [image === null ? 'larger' : 'restart', 0], audio_latent: ['halves', 1] },
    }),
    again: node('RandomNoise', { noise_seed: seed + 1 }),
    details: node('ManualSigmas', { sigmas: '0.85, 0.7250, 0.4219, 0.0' }),
    second: node('SamplerCustomAdvanced', {
      ...{ ...sampler, noise: ['again', 0], sigmas: ['details', 0], latent_image: ['fine', 0] },
    }),
    result: node('LTXVSeparateAVLatent', { av_latent: ['second', 0] }),
    frames: node('VAEDecodeTiled', {
      ...{ samples: ['result', 0], vae: ['vae', 0], tile_size: 512, overlap: 64 },
      ...{ temporal_size: 64, temporal_overlap: 16 },
    }),
    audio: node('LTXVAudioVAEDecode', { samples: ['result', 1], audio_vae: ['ears', 0] }),
    video: node('CreateVideo', { images: ['frames', 0], audio: ['audio', 0], fps: FRAMES }),
    // Apart and without loss, to set its volume.
    track: node('SaveAudio', { audio: ['audio', 0], filename_prefix: name }),
    save: node('SaveVideo', {
      ...{ video: ['video', 0], filename_prefix: name, format: 'auto', codec: 'auto' },
    }),
  };
}

/** How far the work is when a step begins, and how much this step counts. */
const STEPS: Record<string, [number, number]> = {
  clip: [5, 10],
  wanted: [10, 10],
  model: [20, 5],
  first: [25, 35],
  second: [60, 30],
  frames: [90, 8],
  save: [98, 2],
};

/** Ends with Deskterity in every case: the graphics card must not stay full. */
const BOOT = `
import os, runpy, sys, threading, time
parent = int(sys.argv[1])
def follow():
    if os.name == "nt":
        import ctypes
        kernel = ctypes.WinDLL("kernel32")
        kernel.OpenProcess.restype = ctypes.c_void_p
        kernel.WaitForSingleObject.argtypes = [ctypes.c_void_p, ctypes.c_uint32]
        handle = kernel.OpenProcess(0x100000, False, parent)
        if handle:
            kernel.WaitForSingleObject(handle, 0xFFFFFFFF)
    else:
        try:
            while True:
                os.kill(parent, 0)
                time.sleep(2)
        except OSError:
            pass
    os._exit(0)
threading.Thread(target=follow, daemon=True).start()
sys.argv = sys.argv[2:]
sys.path.insert(0, os.path.dirname(sys.argv[0]))
runpy.run_path(sys.argv[0], run_name="__main__")
`;

/**
 * The model makes some sounds so low that nobody hears them. Raises them to a usual level,
 * without touching the pictures. A track that is really silent stays so.
 */
const LEVEL = `
import sys, av, numpy as np
film, track, target = sys.argv[1:4]
RATE, USUAL, PEAK, MOST = 48000, 0.08, 0.9, 40
with av.open(track) as source:
    same = av.AudioResampler(format="fltp", layout="stereo", rate=RATE)
    parts = [one.to_ndarray() for frame in source.decode(audio=0) for one in same.resample(frame)]
    parts += [one.to_ndarray() for one in same.resample(None)]
sound = np.concatenate(parts, axis=1)
size = RATE // 5
windows = [sound[:, i:i + size] for i in range(0, sound.shape[1], size)]
loud = np.percentile([np.sqrt(np.mean(one ** 2)) for one in windows], 90)
gain = min(USUAL / max(loud, 1e-9), PEAK / max(np.abs(sound).max(), 1e-9), MOST)
sound = (sound * max(gain, 1)).astype(np.float32)
with av.open(film) as source, av.open(target, "w", format="mp4") as out:
    old = source.streams.video[0]
    pictures = out.add_stream_from_template(old)
    voice = out.add_stream("aac", rate=RATE, layout="stereo", bit_rate=192000)
    for packet in source.demux(old):
        if packet.dts is not None:
            packet.stream = pictures
            out.mux(packet)
    for i in range(0, sound.shape[1], 1024):
        frame = av.AudioFrame.from_ndarray(np.ascontiguousarray(sound[:, i:i + 1024]), format="fltp", layout="stereo")
        frame.sample_rate, frame.pts = RATE, i
        out.mux(voice.encode(frame))
    out.mux(voice.encode(None))
`;
const LEVEL_MS = 60_000;

const START_MS = 3 * 60_000;
/** A video takes a minute on a large card, much longer on a small one. */
const FILM_MS = 40 * 60_000;
/** Another video may come right after. */
const IDLE_MS = 60_000;
/** In GB. Below, the video would take hours, or never end. */
const ROOM = 12;
const ROOM_MS = 10_000;
/** In GB, for the screen and the other programs: without it, the card overflows. */
const HEADROOM = '3';

/** What is free on the graphics card, in GB. Null when nothing can tell. */
async function readRoom(): Promise<number | null> {
  const ask = ['--query-gpu=memory.free', '--format=csv,noheader,nounits'];
  const answer = await promisify(execFile)('nvidia-smi', ask, { windowsHide: true }).catch(
    () => null,
  );
  const sizes = (answer?.stdout ?? '').split('\n').map(Number.parseFloat).filter(Number.isFinite);
  return sizes.length === 0 ? null : Math.max(...sizes) / 1024;
}

const message = z.object({
  type: z.string(),
  data: z.looseObject({
    prompt_id: z.string().nullish(),
    node: z.string().nullish(),
    value: z.number().optional(),
    max: z.number().optional(),
    exception_message: z.string().optional(),
  }),
});
const accepted = z.object({ prompt_id: z.string() });

interface Runner {
  child: ChildProcess;
  address: string;
  folder: string;
  /** The end of what it wrote, to explain a failure. */
  log: () => string;
  /** Closed, and its folder removed. */
  over: Promise<void>;
}

const FOLDER = 'deskterity-video-';

/** What a Deskterity that was cut in the middle of its work left behind. */
async function sweep(): Promise<void> {
  for (const name of await readdir(os.tmpdir()).catch(() => [])) {
    const [, id] = /^deskterity-video-(\d+)-/.exec(name) ?? [];
    if (id === undefined || Number(id) === process.pid) continue;
    try {
      process.kill(Number(id), 0);
    } catch {
      await rm(path.join(os.tmpdir(), name), { recursive: true, force: true }).catch(() => null);
    }
  }
}

export interface FilmsOptions {
  /** Asks the other AIs of this computer to leave the graphics card. */
  makeRoom?: () => Promise<void>;
  room?: () => Promise<number | null>;
  places?: () => string[];
  idleMs?: number;
  run?: typeof spawn;
}

/** Makes videos on the graphics card of the person, with ComfyUI and LTX-2.5. */
export class Films {
  onChange: () => void = () => undefined;
  private place: FilmPlace | null = null;
  private readonly options: FilmsOptions;
  private runner: Runner | null = null;
  private idle: NodeJS.Timeout | undefined;
  /** The card does one video at a time. */
  private line: Promise<unknown> = Promise.resolve();
  private waiting = 0;
  /** The other programs may use the card: its place must be asked for again. */
  private isAway = true;

  constructor(options: FilmsOptions = {}) {
    this.options = options;
  }

  get isReady(): boolean {
    return this.place !== null;
  }

  /** Looks where the person said, or in the usual places. */
  async look(chosen?: string): Promise<void> {
    const before = this.isReady;
    let found: FilmPlace | null = null;
    const places = chosen === undefined ? (this.options.places ?? usualPlaces)() : [chosen];
    for (const folder of places) found ??= await findFilms(folder);
    this.place = found;
    if (before !== this.isReady) this.onChange();
  }

  /** Makes one video there. Tells how far it is, in percent. */
  make(
    order: FilmOrder,
    target: string,
    tell: (percent: number) => void,
    signal: AbortSignal,
  ): Promise<void> {
    this.waiting += 1;
    clearTimeout(this.idle);
    const work = async (): Promise<void> => {
      try {
        signal.throwIfAborted();
        const limit = AbortSignal.any([signal, AbortSignal.timeout(FILM_MS)]);
        await this.film(order, target, tell, limit);
      } catch (error) {
        // The simplest way to stop at once, whatever it was doing.
        await this.stop();
        throw error;
      } finally {
        this.waiting -= 1;
        if (this.waiting === 0) await this.rest();
      }
    };
    const mine = this.line.then(work, work);
    this.line = mine.catch(() => undefined);
    return mine;
  }

  /** Starts it once, to know that it works on this computer. */
  async tryOut(folder: string, signal: AbortSignal): Promise<void> {
    const place = await findFilms(folder);
    if (!place) throw new Error('Some files are missing.');
    const work = async (): Promise<void> => {
      await this.stop();
      try {
        await this.open(place, signal);
      } finally {
        await this.stop();
      }
    };
    const mine = this.line.then(work, work);
    this.line = mine.catch(() => undefined);
    return mine;
  }

  async close(): Promise<void> {
    clearTimeout(this.idle);
    await this.stop();
  }

  private async film(
    order: FilmOrder,
    target: string,
    tell: (percent: number) => void,
    signal: AbortSignal,
    isSecond = false,
  ): Promise<void> {
    const { place } = this;
    if (!place) {
      throw new Error(
        'ComfyUI with LTX-2.5 was not found. The user can install it with one button in "Settings" of Deskterity, under "Images, videos and sounds".',
      );
    }
    tell(0);
    if (this.isAway) await this.checkRoom(signal);
    this.isAway = false;
    const runner = await this.open(place, signal);
    tell(5);
    const name = randomUUID();
    let image: string | null = null;
    if (order.image !== undefined) {
      image = name + path.extname(order.image);
      await copyFile(order.image, path.join(runner.folder, 'in', image));
    }
    const recipe = describeFilm(order, place.parts, name, image, randomInt(2 ** 40));
    try {
      await this.follow(runner, recipe, tell, signal);
    } catch (error) {
      if (isSecond || signal.aborted) throw error;
      // A game or another AI may have taken the card in the meantime: once more, from the start.
      await this.stop();
      this.isAway = true;
      return this.film(order, target, tell, signal, true);
    }
    const out = path.join(runner.folder, 'out');
    const made = (await readdir(out)).filter((one) => one.startsWith(name));
    const film = made.find((one) => !one.endsWith('.flac'));
    if (film === undefined) throw new Error('No video came out.');
    const track = made.find((one) => one.endsWith('.flac'));
    const level = async (): Promise<void> => {
      const files = [film, track ?? '', `${name}.level`].map((one) => path.join(out, one));
      await promisify(execFile)(place.python, ['-s', '-c', LEVEL, ...files], {
        ...{ windowsHide: true, timeout: LEVEL_MS, signal },
      });
      await copyFile(path.join(out, `${name}.level`), target);
    };
    await level().catch(async () => {
      signal.throwIfAborted();
      await copyFile(path.join(out, film), target);
    });
    await Promise.all(
      [...made, `${name}.level`].map((one) => rm(path.join(out, one), { force: true })),
    );
  }

  /** Sends the work and waits for its end. */
  private follow(
    { address, child, log }: Runner,
    prompt: object,
    tell: (percent: number) => void,
    signal: AbortSignal,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const client = randomUUID();
      const socket = new WebSocket(`${address.replace('http', 'ws')}/ws?clientId=${client}`);
      let last = 5;
      const show = (percent: number): void => {
        if (Math.floor(percent) <= last) return;
        last = Math.floor(percent);
        tell(last);
      };
      const end = (error?: unknown): void => {
        signal.removeEventListener('abort', stop);
        child.off('exit', fall);
        socket.terminate();
        if (error === undefined) resolve();
        else reject(error);
      };
      const stop = (): void => end(signal.reason);
      const fall = (): void => end(new Error(`ComfyUI stopped. ${log()}`));
      signal.addEventListener('abort', stop, { once: true });
      child.once('exit', fall);
      socket.on('error', end);
      socket.once('open', () => {
        this.call(address, 'prompt', { prompt, client_id: client })
          .then((answer) => accepted.parse(answer))
          .catch(end);
      });
      socket.on('message', (raw, isBinary) => {
        if (isBinary) return;
        const { data: said } = message.safeParse(JSON.parse(String(raw)));
        if (!said) return;
        const { node, value, max, exception_message: problem } = said.data;
        const [from, part] = STEPS[node ?? ''] ?? [0, 0];
        if (said.type === 'executing') show(from);
        if (said.type === 'progress' && value !== undefined && max)
          show(from + (part * value) / max);
        if (said.type === 'execution_success') end();
        if (said.type === 'execution_error') end(new Error(problem?.trim() || 'ComfyUI failed.'));
        if (said.type === 'execution_interrupted') end(new Error('Stopped in ComfyUI.'));
      });
    });
  }

  private async call(address: string, name: string, body: object): Promise<unknown> {
    const response = await fetch(`${address}/api/${name}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`ComfyUI refused: ${text.slice(0, 600)}`);
    return text === '' ? null : JSON.parse(text);
  }

  private async open(place: FilmPlace, signal: AbortSignal): Promise<Runner> {
    if (this.runner && this.runner.child.exitCode === null) return this.runner;
    await this.stop();
    await sweep();
    const folder = await mkdtemp(path.join(os.tmpdir(), `${FOLDER}${process.pid}-`));
    const own = (name: string): string => path.join(folder, name);
    await Promise.all(['in', 'out', 'user'].map((name) => mkdir(own(name))));
    const port = await freePort();
    const child = (this.options.run ?? spawn)(
      place.python,
      [
        ...['-s', '-c', BOOT, String(process.pid), place.main],
        ...['--listen', '127.0.0.1', '--port', String(port), '--disable-auto-launch'],
        ...['--input-directory', own('in'), '--output-directory', own('out')],
        ...['--temp-directory', folder, '--user-directory', own('user')],
        // Nothing goes to the internet, and the words of the person stay out of the file.
        ...['--disable-api-nodes', '--disable-all-custom-nodes', '--disable-metadata'],
        ...['--vram-headroom', HEADROOM],
      ],
      {
        cwd: path.dirname(place.main),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        env: { ...process.env, HF_HUB_OFFLINE: '1' },
      },
    );
    let log = '';
    const keep = (part: Buffer): void => void (log = (log + part.toString('utf8')).slice(-1500));
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    const address = `http://127.0.0.1:${port}`;
    const over = new Promise<void>((resolve) => {
      const clean = (): void => {
        if (this.runner === runner) this.runner = null;
        rm(folder, { recursive: true, force: true, maxRetries: 5 }).then(resolve, () => resolve());
      };
      child.once('exit', clean).once('error', clean);
    });
    const runner: Runner = { child, address, folder, log: () => log.slice(-600).trim(), over };
    this.runner = runner;
    await this.waitFor(runner, AbortSignal.any([signal, AbortSignal.timeout(START_MS)]));
    return runner;
  }

  private async waitFor({ child, address, log }: Runner, signal: AbortSignal): Promise<void> {
    let problem: Error | null = null;
    child.once('error', (error) => (problem = error));
    child.once('exit', () => (problem ??= new Error(`ComfyUI did not start. ${log()}`)));
    for (;;) {
      signal.throwIfAborted();
      if (problem) throw problem as Error;
      const isUp = await fetch(`${address}/api/system_stats`, {
        signal: AbortSignal.timeout(2000),
      }).then(
        ({ ok }) => ok,
        () => false,
      );
      if (isUp) return;
      await sleep(200);
    }
  }

  /** The model fills the card: a game or another AI must not be there. */
  private async checkRoom(signal: AbortSignal): Promise<void> {
    await this.options.makeRoom?.().catch(() => undefined);
    const read = this.options.room ?? readRoom;
    const end = Date.now() + ROOM_MS;
    for (;;) {
      const room = await read();
      if (room === null || room >= ROOM) return;
      if (Date.now() >= end) {
        throw new Error(
          `The graphics card has only ${Math.floor(room)} GB free, and this needs ${ROOM}. Tell the user to close the game or the program that uses it, then to ask again.`,
        );
      }
      await sleep(500, undefined, { signal });
    }
  }

  /** Leaves the card at once to the other programs, and closes a little later. */
  private async rest(): Promise<void> {
    this.isAway = true;
    const { runner } = this;
    if (!runner) return;
    clearTimeout(this.idle);
    this.idle = setTimeout(() => void this.stop(), this.options.idleMs ?? IDLE_MS);
    const all = { unload_models: true, free_memory: true };
    await this.call(runner.address, 'free', all).catch(() => undefined);
    // A local AI that comes back too early would only find half of the card.
    const read = this.options.room ?? readRoom;
    for (let tries = 0; tries < 10 && ((await read()) ?? ROOM) < ROOM; tries += 1) await sleep(300);
  }

  private async stop(): Promise<void> {
    clearTimeout(this.idle);
    const { runner } = this;
    this.runner = null;
    runner?.child.kill();
    await runner?.over;
  }
}
