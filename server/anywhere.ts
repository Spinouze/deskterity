import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import type { Tunnel } from '../shared/protocol.ts';

/** What the program of the folder `anywhere` tells. An address from elsewhere is never believed. */
const step = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('sign-in'),
    url: z.string().regex(/^https:\/\/login\.tailscale\.com\/[\w/?=&.-]+$/),
  }),
  z.object({ state: z.literal('approve') }),
  z.object({
    state: z.literal('ready'),
    origin: z
      .string()
      .regex(/^(http:\/\/100(\.\d{1,3}){3}|https:\/\/[a-z\d-]+(\.[a-z\d-]+)*\.ts\.net)$/),
    account: z.string().default(''),
  }),
  z.object({ state: z.literal('failed'), reason: z.string().default('') }),
]);

/** After the network was lost, or the computer slept. */
const RETRY_MS = 30_000;
/** Then it is stopped for good. */
const LEAVE_MS = 5000;
const FORGET_MS = 40_000;

const PROGRAM = path.join(import.meta.dirname, '..', 'anywhere', 'deskterity-anywhere.exe');

/** Nothing around Deskterity may send the connection to another account or another service. */
const cleanEnv = (): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^TS(NET)?_/i.test(name)));

interface Options {
  /** Where the identity of this computer is kept. */
  folder: string;
  program?: string;
  /** Before the program, for the tests. */
  args?: string[];
  retryMs?: number;
}

/**
 * The private way from the phone to this computer, through the Tailscale account of the person.
 * Nothing else goes through it: see `anywhere/door.go`.
 */
export class Anywhere {
  onChange: () => void = () => undefined;
  private readonly options: Options;
  private child: ChildProcess | null = null;
  private target: string | null = null;
  private retry: NodeJS.Timeout | undefined;
  private now: Tunnel = { state: 'off' };
  private from: string | null = null;

  constructor(options: Options) {
    this.options = options;
  }

  get isPossible(): boolean {
    return existsSync(this.options.program ?? PROGRAM);
  }

  get tunnel(): Tunnel {
    return this.now;
  }

  /** Where the phone finds this computer. Null until all is ready. */
  get origin(): string | null {
    return this.from;
  }

  /** `target` is what answers phones on this computer, such as 127.0.0.1:5317. */
  start(target: string): void {
    if (this.target !== null) return;
    this.target = target;
    void this.launch(target);
  }

  async stop(): Promise<void> {
    this.target = null;
    clearTimeout(this.retry);
    const { child } = this;
    this.child = null;
    this.tell({ state: 'off' });
    if (child) await leave(child);
  }

  /** This computer leaves the account. The next time, the person signs in again. */
  async forget(): Promise<void> {
    await this.stop();
    if (!existsSync(this.options.folder)) return;
    const child = this.run(['-forget']);
    // Without internet, the account keeps a computer whose identity is lost: nobody can use it.
    const late = setTimeout(() => child.kill(), FORGET_MS);
    await gone(child);
    clearTimeout(late);
    await rm(this.options.folder, { recursive: true, force: true, maxRetries: 5 });
  }

  private async launch(target: string): Promise<void> {
    this.tell({ state: 'starting' });
    await mkdir(this.options.folder, { recursive: true, mode: 0o700 });
    if (this.target !== target) return;
    const child = this.run(['-target', target]);
    this.child = child;
    if (child.stdout) {
      createInterface({ input: child.stdout }).on('line', (line) => {
        if (this.child === child) this.hear(line);
      });
    }
    await gone(child);
    if (this.child !== child) return;
    this.child = null;
    this.tell({ state: 'failed' });
    this.retry = setTimeout(() => void this.launch(target), this.options.retryMs ?? RETRY_MS);
    this.retry.unref();
  }

  private run(args: string[]): ChildProcess {
    const { folder, program = PROGRAM, args: first = [] } = this.options;
    const child = spawn(program, [...first, '-folder', folder, ...args], {
      // It ends as soon as its input closes: it never outlives Deskterity.
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
      env: cleanEnv(),
    });
    child.stdin?.on('error', () => undefined);
    return child;
  }

  private hear(line: string): void {
    let said: unknown;
    try {
      said = JSON.parse(line);
    } catch {
      return;
    }
    const known = step.safeParse(said);
    if (!known.success) return console.error('Deskterity: the private access said something odd.');
    const { data } = known;
    if (data.state === 'failed') console.error('Deskterity: private access:', data.reason);
    if (data.state === 'ready')
      return this.tell({ state: 'ready', account: data.account }, data.origin);
    this.tell(
      data.state === 'sign-in' ? { state: 'sign-in', url: data.url } : { state: data.state },
    );
  }

  private tell(now: Tunnel, origin: string | null = null): void {
    this.now = now;
    this.from = origin;
    this.onChange();
  }
}

const gone = (child: ChildProcess): Promise<void> =>
  new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    child.once('exit', () => resolve());
    child.once('error', (error) => {
      console.error('Deskterity:', error);
      resolve();
    });
  });

async function leave(child: ChildProcess): Promise<void> {
  const over = gone(child);
  child.stdin?.end();
  const late = setTimeout(() => child.kill(), LEAVE_MS);
  await over;
  clearTimeout(late);
}
