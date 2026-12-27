import { execFile, fork, type ForkOptions } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmod } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { promisify } from 'node:util';
import type { IPty } from 'node-pty';
import {
  MAX_TERMINALS,
  type TerminalInfo,
  type ErrorCode,
  type ServerMessage,
  type Shell,
  type TerminalMessage,
  type TerminalsState,
} from '../shared/protocol.ts';
import { findProgram, isFolder } from './computer.ts';
import { findGit } from './git-program.ts';
import { LOCAL_SCRIPTS } from './surroundings.ts';

const isWindows = process.platform === 'win32';
const run = promisify(execFile);
const load = createRequire(import.meta.url);

/** What a console keeps, to show it again in a page that opens later. */
const MAX_KEPT = 300_000;
/** A program that starts or ends leaves the console quiet for that long. */
const QUIET_MS = 500;
/** One that never stops writing is still looked at. */
const PATIENCE_MS = 4000;
/** A console that ends sooner never worked. */
const TOO_SOON_MS = 1500;
/** Windows asks this first, and waits three seconds for an answer. */
const WHO = '\x1b[c';
const A_TERMINAL = '\x1b[?1;2c';

/** Everything that a console wrote, as far as it is still useful. */
export class Shown {
  private text = '';
  /** How much was forgotten. */
  private start = 0;
  /** What the forgotten part had turned on or off: the full screen of a program, its mouse… */
  private readonly modes = new Map<string, string>();

  get end(): number {
    return this.start + this.text.length;
  }

  /** A program holds the whole screen, and what it drew first is forgotten. */
  get needsDrawing(): boolean {
    return this.modes.get('1049') === 'h';
  }

  add(text: string): void {
    this.text += text;
    // Not at each word: the text is long.
    if (this.text.length <= MAX_KEPT * 1.25) return;
    const least = this.text.length - MAX_KEPT;
    const line = this.text.indexOf('\n', least);
    const cut = line === -1 || line > least + MAX_KEPT / 10 ? least : line + 1;
    for (const [, names = '', state = ''] of this.text
      .slice(0, cut)
      .matchAll(/\x1b\[\?([\d;]+)([hl])/g)) {
      for (const name of names.split(';')) this.modes.set(name, state);
    }
    this.text = this.text.slice(cut);
    this.start += cut;
  }

  /** What came after this place. When a part of it is forgotten, all that is left. */
  since(place: number | null): { text: string; isWhole: boolean } {
    if (place !== null && place >= this.start) {
      return { text: this.text.slice(place - this.start), isWhole: false };
    }
    const modes = [...this.modes].map(([name, state]) => `\x1b[?${name}${state}`);
    return { text: modes.join('') + this.text, isWhole: true };
  }
}

interface Kind extends Shell {
  file: string;
  args: string[];
  /** How many programs it holds while nothing runs in it. Null when that tells nothing. */
  own: number | null;
}

/** The consoles of this computer. The first one is the usual one. */
export async function findShells(): Promise<Kind[]> {
  if (!isWindows) {
    const file = process.env.SHELL ?? '/bin/sh';
    return [{ id: 'login', name: path.basename(file), file, args: ['-l'], own: null }];
  }
  const { SystemRoot = 'C:\\Windows', ProgramFiles = 'C:\\Program Files' } = process.env;
  const system = path.join(SystemRoot, 'System32');
  const kinds: Kind[] = [
    {
      id: 'powershell',
      name: 'PowerShell',
      file: path.join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      args: ['-NoLogo'],
      own: 1,
    },
    { id: 'cmd', name: 'CMD', file: path.join(system, 'cmd.exe'), args: [], own: 1 },
  ];
  const newer = findProgram('pwsh', path.join(ProgramFiles, 'PowerShell', '7', 'pwsh.exe'));
  if (newer) {
    kinds.unshift({ id: 'pwsh', name: 'PowerShell 7', file: newer, args: ['-NoLogo'], own: 1 });
  }
  // `git` is in its folder `cmd`, and the console in `bin`.
  const git = findGit();
  const bash = git && path.join(path.dirname(git), '..', 'bin', 'bash.exe');
  if (bash && findProgram('bash', bash) === bash) {
    kinds.push({ id: 'git-bash', name: 'Git Bash', file: bash, args: ['-i', '-l'], own: 2 });
  }
  if (await hasLinux()) {
    kinds.push({
      id: 'wsl',
      name: 'WSL',
      file: path.join(system, 'wsl.exe'),
      args: [],
      own: null,
    });
  }
  return kinds;
}

/** The program `wsl` is always there, even when nothing is behind it. */
const hasLinux = (): Promise<boolean> =>
  run('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss', '/s'], {
    windowsHide: true,
  }).then(
    ({ stdout }) => /DistributionName/i.test(stdout),
    () => false,
  );

/** What a console finds around it: the same as the person, without what is only for Deskterity. */
export function surroundingsOf(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const kept: Record<string, string> = isWindows ? { ...LOCAL_SCRIPTS } : {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && !/^(?:DESKTERITY_|NODE_CHANNEL_|NODE_UNIQUE_ID)/i.test(name)) {
      kept[name] = value;
    }
  }
  return { ...kept, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'Deskterity' };
}

const partOfPty = (...names: string[]): string =>
  path.join(path.dirname(load.resolve('node-pty/package.json')), ...names);

/** Its part that starts the programs on a Mac comes without the right to be run. */
async function loadPty(): Promise<typeof import('node-pty')> {
  if (process.platform === 'darwin') {
    const helper = partOfPty('prebuilds', `darwin-${process.arch}`, 'spawn-helper');
    await chmod(helper, 0o755).catch(() => undefined);
  }
  return import('node-pty');
}

/** The programs that share the console of this one, itself included. */
function countPrograms(pid: number): Promise<number | null> {
  const helper = partOfPty('lib', 'conpty_console_list_agent.js');
  return new Promise((resolve) => {
    const child = fork(helper, [String(pid)], {
      silent: true,
      windowsHide: true,
      timeout: PATIENCE_MS,
    } as ForkOptions);
    child.once('message', ({ consoleProcessList: all }: { consoleProcessList: number[] }) =>
      resolve(all.filter((one) => one !== child.pid).length),
    );
    child.once('error', () => resolve(null));
    child.once('exit', () => resolve(null));
  });
}

/** A page that shows a console. It asks for what follows once it has drawn what it has. */
interface Reader {
  place: number | null;
  isReading: boolean;
}

interface Terminal {
  id: string;
  folder: string;
  number: number;
  kind: Kind;
  pty: IPty;
  shown: Shown;
  readers: Map<Send, Reader>;
  isBusy: boolean;
  /** Something was asked since the last look. */
  isAsked: boolean;
  quiet: NodeJS.Timeout | null;
  lookedAt: number;
  errand: Errand;
  onEnd?: (() => void) | undefined;
}

/** What Deskterity started it for. Empty for a console that the person opened. */
type Errand = Pick<TerminalInfo, 'signIn' | 'setUp'>;
const isErrand = ({ signIn, setUp }: Errand): boolean =>
  signIn !== undefined || setUp !== undefined;

/** The program of an AI, that only runs to sign in to an account. */
interface SignIn {
  who: NonNullable<TerminalInfo['signIn']>;
  file: string;
  args: string[];
  folder: string;
  env: NodeJS.ProcessEnv;
  /** It is over, well or not. Not called when its account leaves, or when Deskterity stops. */
  onEnd: () => void;
}

/** An AI that is installed, or that signs in for the first time. */
interface SetUp extends Omit<SignIn, 'who' | 'onEnd'> {
  who: Pick<NonNullable<TerminalInfo['setUp']>, 'provider' | 'step'>;
  /** Tells whether it worked. */
  onEnd: (exitCode: number) => Promise<boolean>;
}

type Send = (message: ServerMessage) => void;

interface Options {
  onChange?: () => void;
  /** Loaded at the first use only: some computers cannot open any. */
  start?: () => Promise<typeof import('node-pty')>;
  shells?: Kind[];
}

/**
 * The consoles that the person uses by themselves, in the folders of their projects. They stay
 * open when the page is loaded again, and stop with Deskterity.
 */
export class Terminals {
  onChange: () => void;
  private readonly start: () => Promise<typeof import('node-pty')>;
  private shells: Kind[];
  private readonly terminals = new Map<string, Terminal>();

  constructor({ onChange, start, shells }: Options = {}) {
    this.onChange = onChange ?? (() => undefined);
    this.start = start ?? loadPty;
    this.shells = shells ?? [];
  }

  async load(): Promise<void> {
    this.shells = await findShells();
  }

  get state(): TerminalsState {
    return {
      shells: this.shells.map(({ id, name }) => ({ id, name })),
      list: [...this.terminals.values()].map(({ id, folder, number, kind, isBusy, errand }) => ({
        id,
        folder,
        number,
        shell: kind.name,
        isBusy,
        ...errand,
      })),
    };
  }

  /** A program runs in one of them: it must not be cut without a word. */
  get isBusy(): boolean {
    return [...this.terminals.values()].some(({ isBusy }) => isBusy);
  }

  /** The folder was checked: only those of the projects come here. */
  async receive(message: TerminalMessage, send: Send): Promise<ErrorCode | undefined> {
    if (message.type === 'terminal-open') return this.open(message, send);
    const terminal = this.terminals.get(message.terminalId);
    // It may have ended while the message was on its way.
    if (!terminal) return undefined;
    switch (message.type) {
      case 'terminal-see':
        terminal.readers.set(send, { place: null, isReading: false });
        this.tell(terminal, send);
        if (terminal.shown.needsDrawing) this.redraw(terminal);
        return undefined;
      case 'terminal-read': {
        const reader = terminal.readers.get(send);
        if (reader) reader.isReading = false;
        this.tell(terminal, send);
        return undefined;
      }
      case 'terminal-write':
        // It is over, and only stays to be read.
        if (terminal.errand.setUp?.hasWorked !== undefined) return undefined;
        terminal.pty.write(message.text);
        if (/[\r\n]/.test(message.text)) terminal.isAsked = true;
        return undefined;
      case 'terminal-size':
        this.resize(terminal, message.columns, message.rows);
        return undefined;
      case 'terminal-close':
        this.stop(terminal);
        return undefined;
    }
  }

  /** This folder leaves: a console without any program must not hold it. */
  leave(isThere: (folder: string) => boolean): void {
    for (const terminal of [...this.terminals.values()])
      if (!terminal.isBusy && isThere(terminal.folder)) this.stop(terminal);
  }

  /** A page was closed. */
  forget(send: Send): void {
    for (const { readers } of this.terminals.values()) readers.delete(send);
  }

  close(): void {
    for (const terminal of this.terminals.values()) {
      delete terminal.onEnd;
      this.stop(terminal);
    }
  }

  /** Lets the program of an AI sign in by itself, before the eyes of the person. */
  async signIn(
    { who, file, args, folder, env, onEnd }: SignIn,
    send: Send,
  ): Promise<ErrorCode | undefined> {
    this.leaveSignIn(who);
    const name = path.basename(file, '.exe');
    const kind: Kind = { id: 'sign-in', name, file, args, own: null };
    const size = { columns: 100, rows: 24 };
    return this.begin(kind, { folder, env, ...size, errand: { signIn: who }, onEnd }, send);
  }

  /**
   * Installs an AI, or lets it sign in for the first time. What it wrote can still be read when it
   * is over: when it does not work, the reason is there.
   */
  async setUp(
    { who, file, args, folder, env, onEnd }: SetUp,
    send: Send,
  ): Promise<ErrorCode | undefined> {
    for (const terminal of [...this.terminals.values()]) {
      const { setUp } = terminal.errand;
      if (setUp?.provider !== who.provider) continue;
      // Asked twice: the first one goes on.
      if (setUp.hasWorked === undefined) return undefined;
      this.stop(terminal);
    }
    const name = path.basename(file, '.exe');
    const kind: Kind = { id: 'set-up', name, file, args, own: null };
    const size = { columns: 100, rows: 24 };
    const onExit = (terminal: Terminal, exitCode: number): void => {
      terminal.isBusy = false;
      void onEnd(exitCode).then((hasWorked) => {
        terminal.errand = { setUp: { ...who, hasWorked } };
        this.onChange();
      });
    };
    return this.begin(kind, { folder, env, ...size, errand: { setUp: who }, onExit }, send);
  }

  leaveSignIn({ provider, account }: SignIn['who']): void {
    for (const terminal of [...this.terminals.values()]) {
      const { signIn } = terminal.errand;
      if (signIn?.provider !== provider || signIn.account !== account) continue;
      delete terminal.onEnd;
      this.stop(terminal);
    }
  }

  private async open(
    { folder, shell, columns, rows }: Extract<TerminalMessage, { type: 'terminal-open' }>,
    send: Send,
  ): Promise<ErrorCode | undefined> {
    const kind = this.shells.find(({ id }) => id === shell) ?? this.shells[0];
    if (!kind) return 'terminal-refused';
    return this.begin(kind, { folder, columns, rows, env: process.env }, send);
  }

  private async begin(
    kind: Kind,
    {
      folder,
      columns,
      rows,
      env,
      errand = {},
      onEnd,
      onExit = (terminal) => this.stop(terminal),
    }: {
      folder: string;
      columns: number;
      rows: number;
      env: NodeJS.ProcessEnv;
      errand?: Errand;
      onEnd?: () => void;
      /** Its program ended by itself. */
      onExit?: (terminal: Terminal, exitCode: number) => void;
    },
    send: Send,
  ): Promise<ErrorCode | undefined> {
    if (this.terminals.size >= MAX_TERMINALS) return 'terminal-refused';
    if (!(await isFolder(folder))) return 'folder-not-found';
    let pty: IPty;
    try {
      const { spawn } = await this.start();
      pty = spawn(kind.file, kind.args, {
        name: 'xterm-256color',
        cols: columns,
        rows,
        cwd: folder,
        env: surroundingsOf(env),
        // The one of Windows leaves hidden programs behind it.
        useConptyDll: true,
      });
    } catch (error) {
      console.error('Deskterity:', error);
      return 'terminal-refused';
    }
    const terminal: Terminal = {
      id: randomUUID(),
      folder,
      number: this.freeNumber(folder),
      kind,
      pty,
      shown: new Shown(),
      readers: new Map(),
      // It is all that runs there, until its end.
      isBusy: isErrand(errand),
      errand,
      onEnd,
      isAsked: false,
      quiet: null,
      lookedAt: Date.now(),
    };
    const openedAt = Date.now();
    this.terminals.set(terminal.id, terminal);
    let isKnown = !isWindows;
    pty.onData((text) => {
      let rest = text;
      if (!isKnown && text.includes(WHO)) {
        isKnown = true;
        pty.write(A_TERMINAL);
        rest = text.replace(WHO, '');
      }
      terminal.shown.add(rest);
      for (const reader of terminal.readers.keys()) this.tell(terminal, reader);
      if (!isErrand(errand) && (terminal.isAsked || terminal.isBusy)) this.watch(terminal);
    });
    pty.onExit(({ exitCode }) => {
      if (!this.terminals.has(terminal.id)) return;
      if (!isErrand(errand) && exitCode !== 0 && Date.now() - openedAt < TOO_SOON_MS) {
        send({ type: 'error', code: 'terminal-refused' });
      }
      onExit(terminal, exitCode);
    });
    this.onChange();
    send({ type: 'terminal-opened', terminalId: terminal.id });
    return undefined;
  }

  private freeNumber(folder: string): number {
    const taken = [...this.terminals.values()].filter((one) => one.folder === folder);
    let number = 1;
    while (taken.some((one) => one.number === number)) number += 1;
    return number;
  }

  /** One message at a time: a page that is slow to draw is never drowned. */
  private tell(terminal: Terminal, send: Send): void {
    const reader = terminal.readers.get(send);
    if (!reader || reader.isReading) return;
    const { text, isWhole } = terminal.shown.since(reader.place);
    if (text === '' && !isWhole) return;
    reader.place = terminal.shown.end;
    reader.isReading = true;
    send({ type: 'terminal-output', terminalId: terminal.id, text, isWhole });
  }

  private resize({ pty }: Terminal, columns: number, rows: number): void {
    if (pty.cols === columns && pty.rows === rows) return;
    try {
      pty.resize(columns, rows);
    } catch {
      // It is just ending.
    }
  }

  /** A program draws its whole screen again when its size changes. */
  private redraw(terminal: Terminal): void {
    const { cols, rows } = terminal.pty;
    this.resize(terminal, cols, Math.max(rows - 1, 1));
    this.resize(terminal, cols, rows);
  }

  /** Looks at what runs there, once it is quiet. */
  private watch(terminal: Terminal): void {
    if (terminal.quiet && Date.now() - terminal.lookedAt > PATIENCE_MS) return;
    if (terminal.quiet) clearTimeout(terminal.quiet);
    terminal.quiet = setTimeout(() => {
      terminal.quiet = null;
      terminal.lookedAt = Date.now();
      terminal.isAsked = false;
      void this.look(terminal);
    }, QUIET_MS);
  }

  private async look(terminal: Terminal): Promise<void> {
    const { kind, pty } = terminal;
    let isBusy = false;
    if (!isWindows) isBusy = path.basename(pty.process) !== path.basename(kind.file);
    else if (kind.own !== null) isBusy = ((await countPrograms(pty.pid)) ?? 0) > kind.own;
    if (isBusy === terminal.isBusy || !this.terminals.has(terminal.id)) return;
    terminal.isBusy = isBusy;
    this.onChange();
  }

  private stop(terminal: Terminal): void {
    if (!this.terminals.delete(terminal.id)) return;
    if (terminal.quiet) clearTimeout(terminal.quiet);
    try {
      terminal.pty.kill();
    } catch {
      // It ended by itself.
    }
    letGo(terminal.pty);
    // First, so that nobody sees an account that is neither at its door nor known.
    terminal.onEnd?.();
    this.onChange();
  }
}

/** A console that ended by itself keeps a helper of node-pty at work, which has no way out. */
function letGo(pty: IPty): void {
  const { _agent } = pty as { _agent?: { _conoutSocketWorker?: { dispose?: () => void } } };
  _agent?._conoutSocketWorker?.dispose?.();
}
