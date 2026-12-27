import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { request } from 'node:http';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify, stripVTControlCharacters } from 'node:util';

/** Where a program of the project answers, on this computer only. */
export interface Target {
  host: '127.0.0.1' | '::1';
  port: number;
}

export interface AppOrder {
  command: string;
  /** The full path of the folder in which it runs. */
  folder: string;
  /** Where it should answer, when the AI knows it. */
  port?: number | undefined;
}

export type AppOutcome = { target: Target } | { problem: string; output: string };

const STOPPED: AppOutcome = { problem: 'Stopped.', output: '' };
const START_MS = 90_000;
/** Time left to a page that comes after a first program without one. */
const PAGE_MS = 4000;
const LOOK_MS = 250;
/** The first page is often prepared when it is asked for. */
const ANSWER_MS = 60_000;
const STOP_MS = 5000;
const MAX_OUTPUT = 20_000;
/** More would slow the computer down: the oldest one leaves its place. */
const MAX_APPS = 3;
const KEEPER = path.join(import.meta.dirname, 'keeper.ts');

const ADDRESS = /http:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{2,5})\b/gi;
const PORT = /\bport\s*[:=]?\s*(\d{2,5})\b/gi;

/** The ports that a program says it uses, full addresses first. */
export function portsIn(output: string): number[] {
  const found = [ADDRESS, PORT].flatMap((words) =>
    [...output.matchAll(words)].map(([, port]) => Number(port)),
  );
  return [...new Set(found)].filter((port) => port > 0 && port < 65_536);
}

const nameOf = ({ host, port }: Target): string => `${host} ${port}`;
const HOSTS = ['127.0.0.1', '::1'] as const;

/** What already listens, from the answer of netstat in any language. */
export function readListening(output: string): Set<string> {
  const names = new Set<string>();
  for (const line of output.split(/\r?\n/)) {
    // Something that waits for anybody has no address on the other side.
    const [, address = '', port] =
      /^\s*tcp\S*\s+(?:\d+\s+\d+\s+)?(\S+)[:.](\d+)\s+(?:0\.0\.0\.0|\[::\]|::|\*)[:.][0*]\s/i.exec(
        line,
      ) ?? [];
    if (port === undefined) continue;
    const isAll = /^(?:\[::\]|::|\*)$/.test(address);
    for (const host of HOSTS) {
      if (isAll || address.includes(':') === host.includes(':')) {
        names.add(nameOf({ host, port: Number(port) }));
      }
    }
  }
  return names;
}

/** Another program may already use the port that an app names: it must not be shown instead. */
async function whoListens(): Promise<Set<string>> {
  const { stdout } = await promisify(execFile)('netstat', ['-an'], {
    windowsHide: true,
    maxBuffer: 10_000_000,
  }).catch(() => ({ stdout: '' }));
  return readListening(stdout);
}

type Answer = 'page' | 'other' | null;

interface Place {
  target: Target;
  /** Somebody is there, and prepares its answer. */
  isBusy: boolean;
  answer?: Answer;
}

/** Whether a page answers there, or something else, or nothing. */
function knock(place: Place, signal: AbortSignal): Promise<Answer> {
  const { host, port } = place.target;
  return new Promise((resolve) => {
    const asked = request({
      host,
      port,
      path: '/',
      headers: { host: `localhost:${port}`, accept: 'text/html,*/*' },
      timeout: ANSWER_MS,
      signal,
    });
    asked.on('socket', (socket) => socket.on('connect', () => (place.isBusy = true)));
    asked.on('response', (answer) => {
      const { statusCode = 0, headers } = answer;
      const isMoved = statusCode >= 300 && statusCode < 400;
      const isPage = statusCode < 300 && headers['content-type']?.includes('html');
      resolve(isMoved || isPage ? 'page' : 'other');
      answer.destroy();
    });
    asked.on('timeout', () => asked.destroy());
    asked.on('error', () => resolve(null));
    asked.end();
  });
}

/** What the app receives: nothing about Deskterity, nor how Deskterity itself runs. */
function surroundings(port: number): NodeJS.ProcessEnv {
  const kept = Object.entries(process.env).filter(
    ([name]) => !/^(?:DESKTERITY_.*|NODE_ENV|FORCE_COLOR)$/i.test(name),
  );
  return {
    ...Object.fromEntries(kept),
    PORT: String(port),
    // The page is shown here: no window must open, and the words are read by a program.
    BROWSER: 'none',
    NO_COLOR: '1',
    PYTHONUNBUFFERED: '1',
  };
}

class RunningProgram {
  readonly folder: string;
  readonly startedAt = Date.now();
  target: Target | null = null;
  /** Its page keeps a line open: it changes by itself. */
  isLive = false;
  private text = '';
  private readonly child: ChildProcess;
  private readonly over = new AbortController();
  readonly ended: Promise<void>;

  constructor({ command, folder }: AppOrder, port: number) {
    this.folder = folder;
    this.child = spawn(process.execPath, [KEEPER, command], {
      cwd: folder,
      windowsHide: true,
      // Windows would end it at once with Deskterity, before it stops the app.
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: surroundings(port),
    });
    const listen = (part: unknown): void => {
      this.text = (this.text + stripVTControlCharacters(String(part))).slice(-MAX_OUTPUT);
    };
    this.child.stdout?.setEncoding('utf8').on('data', listen);
    this.child.stderr?.setEncoding('utf8').on('data', listen);
    // It may end just when its line is cut.
    this.child.stdin?.on('error', () => undefined);
    this.ended = new Promise((resolve) => {
      const end = (): void => {
        this.over.abort();
        resolve();
      };
      this.child.on('error', (error) => {
        listen(error.message);
        end();
      });
      this.child.on('close', end);
    });
  }

  get output(): string {
    return this.text.trim();
  }

  get isOver(): boolean {
    return this.over.signal.aborted;
  }

  get signal(): AbortSignal {
    return this.over.signal;
  }

  /** Its keeper stops it with everything that it started. */
  async stop(): Promise<void> {
    if (this.isOver) return;
    this.child.stdin?.end();
    // A slow computer may need more time. Ending the keeper then would leave the app alone:
    // it was told to stop, and it does so even once Deskterity is closed.
    await Promise.race([this.ended, sleep(STOP_MS, undefined, { ref: false })]);
    if (!this.isOver) this.child.unref();
  }
}

export interface AppsOptions {
  startMs?: number;
  /** What already listens before a start. */
  listening?: () => Promise<Set<string>>;
}

/**
 * A number that programs rarely choose by themselves. The systems lend the higher ones to outgoing
 * connections, from 32,768 on Linux: one could be taken just before the app wants it.
 */
export function freePort(taken: Set<string>): number {
  for (;;) {
    const port = 27_500 + Math.floor(Math.random() * 5000);
    if (!HOSTS.some((host) => taken.has(nameOf({ host, port })))) return port;
  }
}

/**
 * The apps that must run to be seen: websites with a server, dashboards, games...
 * Each conversation has one at most. They run as the person, like the commands of an AI.
 */
export class Apps {
  /** An app ended without being asked to. */
  onEnded: (owner: string, output: string) => void = () => undefined;
  /** An app was stopped to leave its place to another. */
  onStopped: (owner: string) => void = () => undefined;
  private readonly options: AppsOptions;
  private readonly programs = new Map<string, RunningProgram>();
  /** The last start of each one: a former start that was slow must give up. */
  private readonly turns = new Map<string, symbol>();

  constructor(options: AppsOptions = {}) {
    this.options = options;
  }

  /** Starts it again when it runs already. Ready once a page answers. */
  async start(owner: string, order: AppOrder): Promise<AppOutcome> {
    const turn = Symbol(owner);
    const leaving = this.stop(owner);
    this.turns.set(owner, turn);
    await leaving;
    await this.makeRoom(owner, order.folder);
    const taken = await (this.options.listening ?? whoListens)();
    if (this.turns.get(owner) !== turn) return STOPPED;

    const port = freePort(taken);
    const program = new RunningProgram(order, port);
    this.programs.set(owner, program);
    void program.ended.then(() => {
      // Stopped on purpose, or replaced.
      if (this.programs.get(owner) !== program) return;
      this.programs.delete(owner);
      if (program.target) this.onEnded(owner, program.output);
    });
    const ports = (): number[] => [order.port ?? port, ...portsIn(program.output), port];
    const target = await this.find(ports, taken, program.signal);
    if (this.turns.get(owner) !== turn) return STOPPED;
    if (target && !program.isOver) {
      program.target = target;
      return { target };
    }
    const problem = program.isOver
      ? 'The program ended by itself.'
      : 'No page answered on this computer (http://localhost).';
    await this.stop(owner);
    return { problem, output: program.output };
  }

  async stop(owner: string): Promise<void> {
    const program = this.programs.get(owner);
    this.programs.delete(owner);
    this.turns.delete(owner);
    await program?.stop();
  }

  async close(): Promise<void> {
    this.turns.clear();
    await Promise.all([...this.programs.keys()].map((owner) => this.stop(owner)));
  }

  targetOf(owner: string): Target | null {
    return this.programs.get(owner)?.target ?? null;
  }

  outputOf(owner: string): string {
    return this.programs.get(owner)?.output ?? '';
  }

  isLive(owner: string): boolean {
    return this.programs.get(owner)?.isLive === true;
  }

  /** Its page asked for a line that stays open, as those that change by themselves do. */
  noteLive(owner: string): void {
    const program = this.programs.get(owner);
    if (program) program.isLive = true;
  }

  /** The same app twice would fight for its port and its files. */
  private async makeRoom(owner: string, folder: string): Promise<void> {
    const others = [...this.programs]
      .filter(([id]) => id !== owner)
      .toSorted(([, a], [, b]) => b.startedAt - a.startedAt);
    const isSame = (one: RunningProgram): boolean => path.relative(one.folder, folder) === '';
    const leaving = others.filter(([, one], rank) => isSame(one) || rank >= MAX_APPS - 1);
    await Promise.all(
      leaving.map(async ([id]) => {
        await this.stop(id);
        this.onStopped(id);
      }),
    );
  }

  /** Looks at every place that it names, until a page answers. */
  private async find(
    ports: () => number[],
    taken: Set<string>,
    signal: AbortSignal,
  ): Promise<Target | null> {
    const end = Date.now() + (this.options.startMs ?? START_MS);
    const tries = new AbortController();
    const until = AbortSignal.any([signal, tries.signal]);
    // A slow answer at one place does not keep from looking at the others.
    const known = new Map<string, Place>();
    let since = 0;
    try {
      while (!signal.aborted && Date.now() < end) {
        for (const target of ports().flatMap((port) => HOSTS.map((host) => ({ host, port })))) {
          const name = nameOf(target);
          if (taken.has(name) || known.has(name)) continue;
          const place: Place = { target, isBusy: false };
          known.set(name, place);
          void knock(place, until).then((answer) => {
            place.isBusy = false;
            place.answer = answer;
            // Nobody yet: it is asked again at the next turn.
            if (answer === null) known.delete(name);
          });
        }
        await sleep(LOOK_MS, undefined, { signal }).catch(() => undefined);
        const places = [...known.values()];
        const page = places.find(({ answer }) => answer === 'page');
        if (page) return page.target;
        const other = places.find(({ answer }) => answer === 'other');
        if (other) since ||= Date.now();
        const isWaiting = places.some(({ isBusy }) => isBusy);
        if (other && !isWaiting && Date.now() - since > PAGE_MS) return other.target;
      }
      return null;
    } finally {
      tries.abort();
    }
  }
}
