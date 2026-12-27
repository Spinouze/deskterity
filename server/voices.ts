import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { chmod, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import net, { type AddressInfo } from 'node:net';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import type { VoiceLanguage, VoicePack } from '../shared/protocol.ts';

/** Pocket TTS, by Kyutai: the program is under MIT, the voices under CC BY 4.0. */
const MODELS = 'https://huggingface.co/kyutai/pocket-tts-without-voice-cloning/resolve';
const ENGINES = 'https://github.com/kyutai-labs/pocket-tts/releases/download/v4.0.1';
const VOICES_REVISION = 'a3055dcb533cf2ec90458008a01e7cef550bae2a';

/** Exact versions: a file that changed since is refused. */
interface Asset {
  name: string;
  url: string;
  size: number;
  hash: string;
}

const ENGINE_OF: Record<string, { target: string; size: number; hash: string }> = {
  'win32-x64': {
    target: 'x86_64-pc-windows-msvc.zip',
    size: 7_900_000,
    hash: '98753041f2e65744b989776f87bccb93f1f574a08afe1890c5427ec94cd6309c',
  },
  'darwin-arm64': {
    target: 'aarch64-apple-darwin.tar.gz',
    size: 7_700_000,
    hash: 'ee9ca6c7c000ee72c5846e3a8ba01d08f56636d94a614d2259c3f12b8fd69afa',
  },
  'darwin-x64': {
    target: 'x86_64-apple-darwin.tar.gz',
    size: 8_400_000,
    hash: 'f04baa94d4fc47a689cc9f11ca2b0ba869dc002f9e78e15d387c6ecaeb1d654b',
  },
  'linux-x64': {
    target: 'x86_64-unknown-linux-gnu.tar.gz',
    size: 8_600_000,
    hash: '9abff0aa138a804e44052952d8c3bdaae247fb267ca8f4b83fe178897d1a0559',
  },
  'linux-arm64': {
    target: 'aarch64-unknown-linux-gnu.tar.gz',
    size: 8_200_000,
    hash: '2b9a727bffd86ea6d73370d675cbd91a7db118f11b7f5a60343c2d5da12b187a',
  },
};

const file = (name: string, link: string, size: number, hash: string): Asset => ({
  name,
  url: `${MODELS}/${link}`,
  size,
  hash,
});

const PACKS: Record<VoiceLanguage, { voices: string[]; files: Asset[] }> = {
  fr: {
    voices: ['Estelle'],
    files: [
      file(
        'model.safetensors',
        '1e08e6a23401048648a9fdcfde2f89348215c2a7/languages/french_24l/model.safetensors',
        672_178_676,
        'f1d2ac7f063b54b08f8fef5a6c10cd38bc10c3768adaab8c56ab7f7d411ac6e4',
      ),
      file(
        'tokenizer.json',
        '8843db76457a91db32077edf8dfcd1c0e3e755fd/languages/french_24l/tokenizer.json',
        246_403,
        '6211acffe9cb95172f71f0051f18e26ea305b2b32ea00b331ee976551c70887f',
      ),
      file(
        'Estelle.safetensors',
        `${VOICES_REVISION}/languages/french_24l/embeddings/estelle.safetensors`,
        30_285_152,
        '67e6a77965ff80c91755f29319521069ee3f41e70753afd1a64d7a35b54f48af',
      ),
    ],
  },
  en: {
    voices: ['Alba', 'Vera', 'Paul'],
    files: [
      file(
        'model.safetensors',
        'a7056f505a4a8ca72d8b5fb1440071d6f1a35739/languages/english/model.safetensors',
        219_029_196,
        '4c56cbd171c63e8a26ea61f5d48b8a0cd8f3c51f4652c0ab9a19bfcced8c931d',
      ),
      file(
        'tokenizer.json',
        '00eac05ed3d16bdc3f6b5d598874019c34a89214/languages/english/tokenizer.json',
        245_020,
        'f498428e1eafee50492f7be13dc9bfafcfc12e508cd0eb1b01c92ecd5d8c6687',
      ),
      file(
        'Alba.safetensors',
        `${VOICES_REVISION}/languages/english/embeddings/alba.safetensors`,
        6_244_152,
        '4206b7194018c7e345e5cfd99f147caad36285df858ea153d0188c40d9f261e5',
      ),
      file(
        'Vera.safetensors',
        `${VOICES_REVISION}/languages/english/embeddings/vera.safetensors`,
        6_686_520,
        '6deb7eb7606810edbba1c9639376d6750a8f441e464e279c43341debf5c29765',
      ),
      file(
        'Paul.safetensors',
        `${VOICES_REVISION}/languages/english/embeddings/paul.safetensors`,
        6_833_976,
        '02b77e48b791c7ece818d7f85b98459bc8dc035104e6327635053ffb56898050',
      ),
    ],
  },
};
const LANGUAGES = Object.keys(PACKS) as VoiceLanguage[];

/** What Pocket TTS must know about a model, with files that are already here: it downloads nothing. */
function describeModel(language: VoiceLanguage, folder: string): object {
  const quotes = { '’': "'", '‘': "'" };
  const isFrench = language === 'fr';
  return {
    weights_path: path.join(folder, 'model.safetensors'),
    remove_semicolons: isFrench,
    ...(isFrench ? {} : { default_temperature: 0.3 }),
    replace_characters: isFrench
      ? {
          ...quotes,
          ...Object.fromEntries([...'"“”„«»()[]'].map((sign) => [sign, ''])),
          ':': ',',
          '–': ',',
        }
      : { ...quotes, '“': '"', '”': '"' },
    flow_lm: {
      insert_bos_before_voice: true,
      dtype: 'float32',
      flow: { depth: 6, dim: 512 },
      transformer: {
        d_model: 1024,
        hidden_scale: 4,
        max_period: 10_000,
        num_heads: 16,
        num_layers: isFrench ? 24 : 6,
      },
      lookup_table: {
        dim: 1024,
        n_bins: 4000,
        tokenizer: 'tokenizers',
        tokenizer_path: path.join(folder, 'tokenizer.json'),
      },
    },
    mimi: {
      dtype: 'float32',
      sample_rate: 24_000,
      inner_dim: 32,
      outer_dim: 512,
      channels: 1,
      frame_rate: 12.5,
      seanet: {
        dimension: 512,
        channels: 1,
        n_filters: 64,
        n_residual_layers: 1,
        ratios: [6, 5, 4],
        kernel_size: 7,
        residual_kernel_size: 3,
        last_kernel_size: 3,
        dilation_base: 2,
        pad_mode: 'constant',
        compress: 2,
      },
      transformer: {
        d_model: 512,
        num_heads: 8,
        num_layers: 2,
        layer_scale: 0.01,
        context: 250,
        dim_feedforward: 2048,
        input_dimension: 512,
        output_dimensions: [512],
      },
      quantizer: { dimension: 32, output_dimension: 512 },
    },
  };
}

/** The engine writes the header of a sound without end: players need the real length. */
export function closeWav(sound: Buffer): Buffer {
  if (sound.toString('latin1', 0, 4) !== 'RIFF' || sound.length < 44) throw new Error('No sound.');
  sound.writeUInt32LE(sound.length - 8, 4);
  sound.writeUInt32LE(sound.length - 44, 40);
  return sound;
}

export const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const probe = net.createServer().once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });

const START_MS = 30_000;
const SAY_MS = 60_000;
/** The voice takes memory: it leaves when nobody listens. */
const IDLE_MS = 5 * 60_000;

interface Reader {
  key: string;
  child: ChildProcess;
  ready: Promise<string>;
}

/** Natural voices that read on this computer, without the internet, once downloaded. */
export class OfflineVoices {
  onChange: () => void = () => undefined;
  private readonly folder: string;
  private readonly engine: (typeof ENGINE_OF)[string] | undefined;
  private readonly packs = new Map<VoiceLanguage, VoicePack>();
  private readonly downloads = new Map<VoiceLanguage, AbortController>();
  private engineDownload: Promise<void> | null = null;
  private reader: Reader | null = null;
  private idle: NodeJS.Timeout | undefined;
  private starting: Promise<void> = Promise.resolve();

  constructor(folder: string, system = `${process.platform}-${process.arch}`) {
    this.folder = folder;
    this.engine = ENGINE_OF[system];
  }

  /** Empty where the engine does not exist. */
  get infos(): VoicePack[] {
    return [...this.packs.values()];
  }

  get isDownloading(): boolean {
    return this.downloads.size > 0;
  }

  async load(): Promise<void> {
    if (!this.engine) return;
    const program = await this.findProgram();
    for (const language of LANGUAGES) {
      const { files, voices } = PACKS[language];
      const sizes = await Promise.all(
        files.map(({ name }) => stat(path.join(this.folder, language, name)).catch(() => null)),
      );
      const isReady =
        program !== null && files.every(({ size }, index) => sizes[index]?.size === size);
      const size = files.reduce((sum, one) => sum + one.size, 0);
      this.packs.set(language, {
        language,
        voices,
        size,
        isReady,
        percent: null,
        hasFailed: false,
      });
    }
  }

  async download(language: VoiceLanguage): Promise<void> {
    const { engine } = this;
    if (!engine || this.downloads.has(language) || this.packs.get(language)?.isReady) return;
    const controller = new AbortController();
    this.downloads.set(language, controller);
    this.show(language, { percent: 0, hasFailed: false });
    try {
      const { files } = PACKS[language];
      const total = files.reduce((sum, { size }) => sum + size, 0);
      let received = 0;
      let percent = 0;
      const count = (bytes: number): void => {
        received += bytes;
        const next = Math.min(99, Math.floor((100 * received) / total));
        if (next <= percent) return;
        percent = next;
        this.show(language, { percent });
      };
      // Both languages share the same program.
      this.engineDownload ??= this.getEngine(engine).finally(() => {
        this.engineDownload = null;
      });
      await this.engineDownload;
      const folder = path.join(this.folder, language);
      for (const asset of files) await this.fetchFile(asset, folder, controller.signal, count);
      this.show(language, { isReady: true, percent: null });
    } catch (error) {
      const isStopped = controller.signal.aborted;
      if (!isStopped) console.error('Deskterity:', error);
      this.show(language, { percent: null, hasFailed: !isStopped });
    } finally {
      this.downloads.delete(language);
      this.onChange();
    }
  }

  /** The complete files stay for the next time. */
  cancel(language: VoiceLanguage): void {
    this.downloads.get(language)?.abort();
  }

  async remove(language: VoiceLanguage): Promise<void> {
    if (this.downloads.has(language)) return;
    if (this.reader?.key.startsWith(`${language}/`)) await this.stop();
    await rm(path.join(this.folder, language), { recursive: true, force: true, maxRetries: 5 });
    this.show(language, { isReady: false, hasFailed: false });
  }

  /** The sound of a sentence. */
  async say(language: VoiceLanguage, voice: string, text: string): Promise<Buffer> {
    const pack = this.packs.get(language);
    if (!pack?.isReady || !pack.voices.includes(voice)) throw new Error('This voice is not here.');
    const address = await this.open(language, voice);
    clearTimeout(this.idle);
    this.idle = setTimeout(() => void this.stop(), IDLE_MS);
    this.idle.unref();
    const body = new FormData();
    body.set('text', text);
    const signal = AbortSignal.timeout(SAY_MS);
    const response = await fetch(`${address}/tts`, { method: 'POST', body, signal });
    if (!response.ok) throw new Error(`The voice answered ${response.status}.`);
    return closeWav(Buffer.from(await response.arrayBuffer()));
  }

  async close(): Promise<void> {
    for (const controller of this.downloads.values()) controller.abort();
    await this.stop();
  }

  private async open(language: VoiceLanguage, voice: string): Promise<string> {
    const key = `${language}/${voice}`;
    if (this.reader?.key === key) return this.reader.ready;
    const folder = path.join(this.folder, language);
    const start = async (): Promise<Reader> => {
      const program = await this.findProgram();
      if (program === null) throw new Error('The program of the voices is missing.');
      const config = path.join(folder, 'model.yaml');
      // JSON is also YAML.
      await writeFile(config, JSON.stringify(describeModel(language, folder)));
      const port = await freePort();
      const child = spawn(
        program,
        [
          ...['serve', '--host', '127.0.0.1', '--port', String(port), '--quantize'],
          ...['--config', config, '--default-voice', path.join(folder, `${voice}.safetensors`)],
        ],
        { stdio: 'ignore', windowsHide: true, env: { ...process.env, HF_HUB_OFFLINE: '1' } },
      );
      const ready = this.waitFor(child, `http://127.0.0.1:${port}`);
      const reader = { key, child, ready };
      child.once('exit', () => {
        if (this.reader === reader) this.reader = null;
      });
      return reader;
    };
    // Two sentences may be asked at once: the second waits for the same start.
    const starting = (this.starting = this.starting
      .catch(() => undefined)
      .then(async () => {
        if (this.reader?.key === key) return;
        await this.stop();
        this.reader = await start();
      }));
    await starting;
    const current = this.reader as Reader | null;
    if (current?.key !== key) throw new Error('Another voice reads now.');
    return current.ready;
  }
  private async waitFor(child: ChildProcess, address: string): Promise<string> {
    let problem: Error | null = null;
    child.once('error', (error) => (problem = error));
    child.once('exit', (code) => (problem ??= new Error(`The voice stopped (${code}).`)));
    const end = Date.now() + START_MS;
    while (Date.now() < end) {
      if (problem) throw problem as Error;
      const isUp = await fetch(address, { signal: AbortSignal.timeout(1000) }).then(
        ({ ok }) => ok,
        () => false,
      );
      if (isUp) return address;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    child.kill();
    throw new Error('The voice did not start.');
  }

  private async stop(): Promise<void> {
    clearTimeout(this.idle);
    const { reader } = this;
    this.reader = null;
    if (!reader || reader.child.exitCode !== null) return;
    const isOver = new Promise<void>((resolve) => reader.child.once('exit', () => resolve()));
    if (reader.child.kill()) await isOver;
  }

  private async findProgram(): Promise<string | null> {
    const root = path.join(this.folder, 'engine');
    const name = process.platform === 'win32' ? 'pocket-tts.exe' : 'pocket-tts';
    for (const folder of await readdir(root).catch(() => [])) {
      const program = path.join(root, folder, name);
      if (await stat(program).catch(() => null)) return program;
    }
    return null;
  }

  private async getEngine({ target, size, hash }: (typeof ENGINE_OF)[string]): Promise<void> {
    if (await this.findProgram()) return;
    const name = `pocket-tts-3.3.0-${target}`;
    const asset = { name, url: `${ENGINES}/${name}`, size, hash };
    await this.fetchFile(asset, this.folder, AbortSignal.timeout(300_000), () => undefined);
    const archive = path.join(this.folder, name);
    const root = path.join(this.folder, 'engine');
    await mkdir(root, { recursive: true });
    // The tar of Windows opens ZIP files. Another tar, found first, may not.
    const tar =
      process.platform === 'win32'
        ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
        : 'tar';
    await promisify(execFile)(tar, ['-xf', archive, '-C', root], { windowsHide: true });
    await rm(archive, { force: true });
    const program = await this.findProgram();
    if (program === null) throw new Error('The program of the voices is missing.');
    await chmod(program, 0o755);
  }

  private async fetchFile(
    { name, url, size, hash }: Asset,
    folder: string,
    signal: AbortSignal,
    count: (bytes: number) => void,
  ): Promise<void> {
    const target = path.join(folder, name);
    if ((await stat(target).catch(() => null))?.size === size) {
      if ((await hashOf(target)) === hash) return count(size);
    }
    await mkdir(folder, { recursive: true });
    const response = await fetch(url, { signal });
    if (!response.ok || !response.body) throw new Error(`${name}: ${response.status}`);
    const sum = createHash('sha256');
    const measure = new Transform({
      transform(chunk: Buffer, _, done) {
        sum.update(chunk);
        count(chunk.length);
        done(null, chunk);
      },
    });
    const part = `${target}.part`;
    try {
      await pipeline(Readable.from(response.body), measure, createWriteStream(part), { signal });
      if (sum.digest('hex') !== hash) throw new Error(`${name} is not the expected file.`);
      await rename(part, target);
    } finally {
      await rm(part, { force: true });
    }
  }

  private show(language: VoiceLanguage, changes: Partial<VoicePack>): void {
    const pack = this.packs.get(language);
    if (!pack) return;
    this.packs.set(language, { ...pack, ...changes });
    this.onChange();
  }
}

async function hashOf(name: string): Promise<string> {
  const sum = createHash('sha256');
  await pipeline(createReadStream(name), sum);
  return sum.digest('hex');
}
