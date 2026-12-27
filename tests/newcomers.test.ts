import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { findProgram } from '../server/computer.ts';
import { commandFor, Newcomers } from '../server/newcomers.ts';
import type { Send } from '../server/pages.ts';
import { findProviders, isSignedOut, note } from '../server/providers.ts';
import { forPhone, mayAsk } from '../server/rights.ts';
import { Terminals } from '../server/terminals.ts';
import type { Workforce } from '../server/workforce.ts';
import {
  clientMessage,
  INSTALLABLE,
  type Installable,
  type ServerMessage,
  type SetUpMessage,
} from '../shared/protocol.ts';

const windows = process.platform === 'win32';
let folder = '';
let terminals: Terminals;
let newcomers: Newcomers;
/** What the maker's command does here. */
let command = '';
let looked: string[] = [];
const told: ServerMessage[] = [];
const page: Send = Object.assign((message: ServerMessage) => {
  told.push(message);
  if (message.type !== 'terminal-output') return;
  const { terminalId } = message;
  setImmediate(() => void terminals.receive({ type: 'terminal-read', terminalId }, page));
});

const program = (): string => path.join(folder, 'program');
beforeEach(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'deskterity-new-'));
  looked = [];
  told.length = 0;
  terminals = new Terminals();
  const provider = { find: () => (existsSync(program()) ? process.execPath : null) };
  newcomers = new Newcomers({
    terminals,
    workforce: { provider: () => provider } as unknown as Workforce,
    discover: async (only) => void looked.push(...only),
    commandOf: () => command,
  });
});
afterEach(async () => {
  vi.unstubAllEnvs();
  terminals.close();
  await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const ask = (provider: Installable, step: SetUpMessage['step'], to = page) =>
  newcomers.receive({ type: 'set-up', provider, step }, to);
const setUp = () => terminals.state.list[0]?.setUp;
const until = (isTrue: () => boolean): Promise<void> =>
  vi.waitFor(() => expect(isTrue()).toBe(true), { timeout: 25_000, interval: 50 });
const makes = (file: string): string =>
  windows
    ? `Write-Output 'Hello'; New-Item -Path '${file}' | Out-Null`
    : `echo Hello; : > '${file}'`;
/** Goes on once this file is there: how fast the computer is does not matter. */
const waits = (file: string): string =>
  windows
    ? `while (-not (Test-Path '${file}')) { Start-Sleep -Milliseconds 50 }; `
    : `while [ ! -e '${file}' ]; do sleep 0.05; done; `;

it('only runs the command of the maker', () => {
  for (const id of INSTALLABLE) {
    const own = { claude: 'claude.ai', codex: 'chatgpt.com', gemini: 'antigravity.google' }[id];
    for (const system of [true, false]) {
      const words = commandFor(id, system);
      expect(words.match(/https?:\/\/[^/\s]+/g)).toEqual([`https://${own}`]);
    }
  }
  const asked = { type: 'set-up', provider: 'claude', step: 'install' };
  expect(clientMessage.safeParse(asked).success).toBe(true);
  expect(clientMessage.safeParse({ ...asked, command: 'other' }).success).toBe(false);
  expect(clientMessage.safeParse({ ...asked, provider: 'local' }).success).toBe(false);
});

it('installs before the eyes of the person, then looks for it', async () => {
  const signal = path.join(folder, 'go-on');
  command = waits(signal) + makes(program());
  expect(await ask('codex', 'install')).toBeUndefined();
  expect(terminals.state.list).toMatchObject([
    { isBusy: true, setUp: { provider: 'codex', step: 'install' } },
  ]);
  const terminalId = terminals.state.list[0]?.id ?? '';
  await terminals.receive({ type: 'terminal-see', terminalId }, page);
  // A second click changes nothing.
  expect(await ask('codex', 'install')).toBeUndefined();
  expect(terminals.state.list).toHaveLength(1);
  await writeFile(signal, '');
  await until(() => setUp()?.hasWorked === true);
  // Codex also makes the AIs of the computer work.
  expect(looked).toEqual(['codex', 'local', 'online']);
  await until(() => JSON.stringify(told).includes('Hello'));
  await terminals.receive({ type: 'terminal-close', terminalId }, page);
  expect(terminals.state.list).toEqual([]);
}, 40_000);

it('keeps the reason when it does not work, and can start again', async () => {
  command = windows ? "Write-Output 'No room left'; exit 3" : 'echo No room left; exit 3';
  await ask('claude', 'install');
  await until(() => setUp()?.hasWorked === false);
  expect(terminals.isBusy).toBe(false);
  const terminalId = terminals.state.list[0]?.id ?? '';
  // Nothing can be written in it any more.
  await terminals.receive({ type: 'terminal-write', terminalId, text: 'dir\r' }, page);
  await terminals.receive({ type: 'terminal-see', terminalId }, page);
  await until(() => JSON.stringify(told).includes('No room left'));
  command = makes(program());
  await ask('claude', 'install');
  expect(terminals.state.list).toHaveLength(1);
  await until(() => setUp()?.hasWorked === true);
}, 60_000);

it('never replaces what is there, and signs in only where nothing else does', async () => {
  expect(await ask('gemini', 'sign-in')).toBe('agent-missing');
  await writeFile(program(), '');
  expect(await ask('gemini', 'install')).toBeUndefined();
  expect(await ask('claude', 'sign-in')).toBe('invalid-request');
  expect(terminals.state.list).toEqual([]);
  expect(looked).toEqual(['gemini']);
  // Node stands for Antigravity here: it does not know the word "login", and fails.
  await ask('gemini', 'sign-in');
  await until(() => setUp()?.hasWorked === false);
}, 40_000);

it('knows when nobody is signed in to Antigravity', async () => {
  const exits = (code: number): string[] => ['-e', `process.exit(${code})`];
  expect(await isSignedOut(process.execPath, exits(1))).toBe(true);
  expect(await isSignedOut(process.execPath, exits(0))).toBe(false);
  // An older version does not know the question: it is left alone.
  expect(await isSignedOut(process.execPath, exits(2))).toBe(false);
  expect(await isSignedOut(path.join(folder, 'nothing'))).toBe(false);

  const { gemini } = findProviders(folder);
  note(gemini.info, 'main', { isIn: false });
  expect(gemini.info.isOut).toBe(true);
  note(gemini.info, 'main', { models: [] });
  expect(gemini.info.isOut).toBe(true);
  note(gemini.info, 'main', { isIn: true });
  expect(gemini.info.isOut).toBe(false);
});

it('is not for a phone', async () => {
  const phone = Object.assign((message: ServerMessage) => void told.push(message), {
    isPhone: true,
  });
  expect(await ask('claude', 'install', phone)).toBe('terminal-refused');
  expect(mayAsk({ type: 'set-up', provider: 'claude', step: 'install' }, () => true)).toBe(false);
  expect(forPhone({ type: 'terminals', terminals: terminals.state })).toBeNull();
});

it.runIf(windows)('finds Codex where its installer puts it', async () => {
  vi.stubEnv('LOCALAPPDATA', folder);
  vi.stubEnv('PATH', '');
  const place = path.join(folder, 'Programs', 'OpenAI', 'Codex', 'bin');
  await mkdir(place, { recursive: true });
  await writeFile(path.join(place, 'codex.exe'), '');
  const found = findProgram('codex');
  // The computer that runs this may also have one in the folder of the person.
  if (!existsSync(path.join(os.homedir(), '.local', 'bin', 'codex.exe')))
    expect(found).toBe(path.join(place, 'codex.exe'));
});
