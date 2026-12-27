import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { forPhone, mayAsk } from '../server/rights.ts';
import { Shown, surroundingsOf, Terminals } from '../server/terminals.ts';
import { clientMessage, type ServerMessage } from '../shared/protocol.ts';
import { cleaned, linesOf, pasted } from '../web/consoles.ts';

let folder = '';
beforeAll(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'deskterity-terminals-'));
});
afterAll(() => rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

const size = { columns: 90, rows: 24 };

/** A page that draws at once all that it receives. */
function openPage(terminals: Terminals) {
  const page = { text: '', opened: '', errors: [] as string[], messages: 0 };
  const send = (message: ServerMessage): void => {
    if (message.type === 'terminal-opened') page.opened = message.terminalId;
    if (message.type === 'error') page.errors.push(message.code);
    if (message.type !== 'terminal-output') return;
    page.messages += 1;
    page.text = message.isWhole ? message.text : page.text + message.text;
    const { terminalId } = message;
    setImmediate(() => void terminals.receive({ type: 'terminal-read', terminalId }, send));
  };
  return { page, send };
}

async function until(isTrue: () => boolean, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (!isTrue()) {
    if (Date.now() > end) throw new Error('It never came.');
    await sleep(20);
  }
}

describe('what a console keeps', () => {
  it('gives only what is new', () => {
    const shown = new Shown();
    shown.add('one ');
    const place = shown.end;
    shown.add('two');
    expect(shown.since(place)).toEqual({ text: 'two', isWhole: false });
    expect(shown.since(null)).toEqual({ text: 'one two', isWhole: true });
    expect(shown.since(shown.end)).toEqual({ text: '', isWhole: false });
  });

  it('forgets the oldest lines, and not what they had turned on', () => {
    const shown = new Shown();
    shown.add('\x1b[?1049h\x1b[?25;1000h');
    shown.add('\x1b[?25l');
    for (let line = 0; line < 60_000; line += 1) shown.add(`line ${line}\r\n`);
    const { text, isWhole } = shown.since(0);
    expect(isWhole).toBe(true);
    expect(text.length).toBeLessThan(400_000);
    expect(text).toMatch(/^\x1b\[\?1049h\x1b\[\?25l\x1b\[\?1000hline \d+\r\n/);
    expect(text.endsWith('line 59999\r\n')).toBe(true);
    expect(shown.needsDrawing).toBe(true);
    expect(shown.since(shown.end)).toEqual({ text: '', isWhole: false });
  });
});

describe('what the page does with it', () => {
  it('runs nothing that is pasted before Enter', () => {
    expect(pasted('npm test\r\n')).toEqual({ text: 'npm test', count: 1 });
    expect(pasted('one\r\ntwo\rthree\n\n')).toEqual({ text: 'one\ntwo\nthree', count: 3 });
  });

  it('gives the last lines, in one piece when they were too long', () => {
    const lines = ['first', 'a long li', 'ne       ', '', 'last   ', '', ''];
    const buffer = {
      length: lines.length,
      getLine: (index: number) => ({
        isWrapped: index === 2,
        translateToString: (isTrimmed: boolean) =>
          isTrimmed ? (lines[index] ?? '').trimEnd() : (lines[index] ?? ''),
      }),
    };
    expect(linesOf(buffer)).toBe('first\na long line\n\nlast');
    expect(linesOf({ ...buffer, length: 0 })).toBe('');
    const many = { length: 500, getLine: (index: number) => buffer.getLine(index === 0 ? 0 : 4) };
    expect(linesOf(many).split('\n')).toHaveLength(60);
  });

  it('leaves no useless space in what it gives', () => {
    expect(cleaned('\n\none  \n\ntwo   \n\n')).toBe('one\n\ntwo');
  });
});

it('does not tell a console how Deskterity runs', () => {
  const env = surroundingsOf({ PATH: 'here', DESKTERITY_HOME: 'x', NODE_CHANNEL_FD: '3' });
  expect(env).toMatchObject({ PATH: 'here', TERM: 'xterm-256color' });
  expect(Object.keys(env).filter((name) => /DESKTERITY_|NODE_CHANNEL/.test(name))).toEqual([]);
});

it('keeps the consoles for the computer', () => {
  const terminalId = '00000000-0000-4000-8000-000000000000';
  const asked = [
    { type: 'terminal-open', folder: 'D:\\x', ...size },
    { type: 'terminal-see', terminalId },
    { type: 'terminal-read', terminalId },
    { type: 'terminal-write', terminalId, text: 'dir\r' },
    { type: 'terminal-size', terminalId, ...size },
    { type: 'terminal-close', terminalId },
  ];
  for (const one of asked) expect(mayAsk(clientMessage.parse(one), () => true)).toBe(false);
  const told: ServerMessage[] = [
    { type: 'terminals', terminals: { shells: [], list: [] } },
    { type: 'terminal-opened', terminalId },
    { type: 'terminal-output', terminalId, text: 'secret', isWhole: true },
  ];
  expect(told.map(forPhone)).toEqual([null, null, null]);
});

describe('a real console', { timeout: 40_000 }, () => {
  const isWindows = process.platform === 'win32';

  it('works, is seen again later, tells when a program runs, and stops', async () => {
    const terminals = new Terminals();
    await terminals.load();
    const { page, send } = openPage(terminals);
    const { shells } = terminals.state;
    // The console of the tests starts faster than the usual one.
    const shell = isWindows ? 'cmd' : shells[0]?.id;
    await terminals.receive({ type: 'terminal-open', folder, shell, ...size }, send);
    const terminalId = page.opened;
    expect(terminals.state.list).toMatchObject([
      { id: terminalId, folder, number: 1, isBusy: false },
    ]);
    const type = (text: string) =>
      terminals.receive({ type: 'terminal-write', terminalId, text }, send);
    await terminals.receive({ type: 'terminal-see', terminalId }, send);
    await until(() => page.text.includes(path.basename(folder)) || !isWindows);
    // The question of Windows never reaches the page, which would answer it a second time.
    expect(page.text).not.toContain('\x1b[c');

    await type('echo one-%RANDOM%-$((40+2))\r');
    await until(() => (isWindows ? /one-\d+-/ : /one-.*42/).test(page.text));
    expect(terminals.isBusy).toBe(false);

    const later = openPage(terminals);
    await terminals.receive({ type: 'terminal-see', terminalId }, later.send);
    await until(() => later.page.text === page.text);

    await type('node -e "setTimeout(() => {}, 60000)"\r');
    await until(() => terminals.isBusy);
    await type('\x03');
    await until(() => !terminals.isBusy);

    const before = page.messages;
    terminals.forget(send);
    await type('echo gone\r');
    await until(() => later.page.text.includes('gone\r\n'));
    expect(page.messages).toBe(before);

    await terminals.receive({ type: 'terminal-size', terminalId, columns: 60, rows: 10 }, send);
    await terminals.receive({ type: 'terminal-close', terminalId }, send);
    expect(terminals.state.list).toEqual([]);
    // What was on its way is simply lost.
    expect(await type('late\r')).toBeUndefined();
    terminals.close();
  });

  it('closes by itself when the person leaves it', async () => {
    const terminals = new Terminals();
    await terminals.load();
    const { page, send } = openPage(terminals);
    const shell = isWindows ? 'cmd' : undefined;
    await terminals.receive({ type: 'terminal-open', folder, shell, ...size }, send);
    const terminalId = page.opened;
    await terminals.receive({ type: 'terminal-write', terminalId, text: 'exit\r' }, send);
    await until(() => terminals.state.list.length === 0);
    expect(page.errors).toEqual([]);
  });

  it('refuses a folder that is gone, and says when no console can open', async () => {
    const terminals = new Terminals({
      start: () => Promise.reject(new Error('This computer has none.')),
    });
    await terminals.load();
    const { send } = openPage(terminals);
    const open = (where: string) =>
      terminals.receive({ type: 'terminal-open', folder: where, ...size }, send);
    expect(await open(path.join(folder, 'gone'))).toBe('folder-not-found');
    const { error } = console;
    console.error = () => undefined;
    expect(await open(folder)).toBe('terminal-refused');
    console.error = error;
  });
});
