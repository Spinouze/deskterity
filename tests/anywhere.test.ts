import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findHome } from '../server/addresses.ts';
import { Anywhere } from '../server/anywhere.ts';
import { Phones } from '../server/phones.ts';

const PORT = 43947;
const SIGN_IN = { state: 'sign-in', url: 'https://login.tailscale.com/a/1b2c3' };
const PLAIN = { state: 'ready', origin: 'http://100.101.2.3', account: 'me@example' };
const SECURE = { ...PLAIN, origin: 'https://deskterity.tail1a2b.ts.net' };

let home: string;
let anywhere: Anywhere;
let phones: Phones;

/** Plays the program: it says the lines of a file, one after the other, and notes its life. */
const PROGRAM = `
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
const [home, ...args] = process.argv.slice(2);
const note = (line) => appendFileSync(home + '/life.txt', line + '\\n');
note('start ' + args.join(' ') + ' ' + Object.keys(process.env).filter((name) => /^TS/i.test(name)));
if (args.includes('-forget')) process.exit(0);
let said = 0;
setInterval(() => {
  if (!existsSync(home + '/lines.txt')) return;
  const lines = readFileSync(home + '/lines.txt', 'utf8').split('\\n').filter(Boolean);
  for (; said < lines.length; said++) {
    if (lines[said] === 'die') process.exit(1);
    console.log(lines[said]);
  }
}, 10);
process.stdin.on('end', () => { note('end'); process.exit(0); }).resume();
`;

const life = async (): Promise<string[]> =>
  (await readFile(path.join(home, 'life.txt'), 'utf8').catch(() => '')).split('\n').filter(Boolean);
const say = (...lines: (object | string)[]): Promise<void> =>
  writeFile(
    path.join(home, 'lines.txt'),
    lines.map((line) => (typeof line === 'string' ? line : JSON.stringify(line))).join('\n'),
  );
const make = (): void => {
  anywhere = new Anywhere({
    folder: path.join(home, 'identity'),
    program: process.execPath,
    args: [path.join(home, 'program.mjs'), home],
    retryMs: 30,
  });
  phones = new Phones({
    file: path.join(home, 'phones.json'),
    port: PORT,
    host: '127.0.0.1',
    find: async () => '127.0.0.1',
    isNear: () => true,
    isOwnAddress: (address) => address === '127.0.0.1',
    anywhere,
  });
  phones.createServer = () =>
    createServer((asked, answer) => {
      const isOwn = [phones.hasOwnHost(asked), phones.hasOwnOrigin(asked)];
      answer.end(JSON.stringify([...isOwn, phones.phoneOf(asked) !== null]));
    });
};
/** Whether the name, the page and the phone are the right ones. */
const ask = (headers: Record<string, string>, host = '127.0.0.1'): Promise<boolean[]> =>
  new Promise((resolve, reject) => {
    request({ host, port: PORT, headers, agent: false }, async (answer) => {
      let body = '';
      for await (const part of answer) body += String(part);
      resolve(JSON.parse(body) as boolean[]);
    })
      .on('error', reject)
      .end();
  });
const until = (state: string): Promise<void> =>
  vi.waitFor(() => expect(anywhere.tunnel.state).toBe(state), 5000);

beforeEach(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), 'deskterity-anywhere-'));
  await writeFile(path.join(home, 'program.mjs'), PROGRAM);
  vi.spyOn(console, 'error').mockReturnValue(undefined);
  make();
});
afterEach(async () => {
  await phones.close();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(home, { recursive: true, force: true, maxRetries: 5 });
});

describe('the private access', () => {
  it('leads the person until all is ready, then stops with Deskterity', async () => {
    vi.stubEnv('TS_CONTROL_URL', 'https://evil.example');
    anywhere.start('127.0.0.1:1');
    expect(anywhere.tunnel).toEqual({ state: 'starting' });
    await say(SIGN_IN);
    await until('sign-in');
    expect(anywhere.tunnel).toEqual(SIGN_IN);
    expect(anywhere.origin).toBeNull();
    await say(SIGN_IN, PLAIN);
    await until('ready');
    expect(anywhere.tunnel).toEqual({ state: 'ready', account: 'me@example' });
    expect(anywhere.origin).toBe(PLAIN.origin);
    await anywhere.stop();
    expect(anywhere.tunnel).toEqual({ state: 'off' });
    expect(anywhere.origin).toBeNull();
    const [start = '', ...others] = await life();
    // What surrounds Deskterity never sends the connection elsewhere.
    expect(start).toMatch(/-folder \S+ -target 127\.0\.0\.1:1 $/);
    expect(others).toEqual(['end']);
  });

  it('never believes an address from elsewhere', async () => {
    anywhere.start('127.0.0.1:1');
    await say(
      'not json',
      { state: 'sign-in', url: 'https://login.tailscale.com.evil.example/a/1' },
      { state: 'sign-in', url: 'javascript:alert(1)' },
      { ...PLAIN, origin: 'http://192.168.1.2' },
      { ...PLAIN, origin: 'https://evil.example' },
      { ...PLAIN, origin: 'https://evil.example/?.ts.net' },
      { state: 'approve' },
    );
    await until('approve');
    expect(anywhere.origin).toBeNull();
    expect(console.error).toHaveBeenCalledTimes(5);
  });

  it('tries again when it breaks', async () => {
    await say(PLAIN, 'die');
    anywhere.start('127.0.0.1:1');
    await vi.waitFor(async () => expect((await life()).length).toBeGreaterThan(1), 5000);
    await say(PLAIN);
    await until('ready');
    await anywhere.stop();
    const before = (await life()).length;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await life()).toHaveLength(before);
  });
});

describe('phones that come from anywhere', () => {
  it('get their code once the way is open, at the private address only', async () => {
    await phones.choose('anywhere');
    await phones.turn(true);
    expect(phones.access).toMatchObject({ isOn: true, place: 'anywhere', isInviting: false });
    // Nobody is expected yet: not even under the name of this computer.
    expect(await ask({ host: `127.0.0.1:${PORT}` })).toEqual([false, false, false]);
    await say(SECURE);
    await vi.waitFor(() => expect(phones.access.door).toMatch(/^https:.*\.ts\.net\/\?code=/), 5000);

    const code = new URL(phones.access.door ?? '').searchParams.get('code') ?? '';
    const cookie = await phones.enter(code, 'Android');
    expect(cookie).toMatch(/; HttpOnly; SameSite=Lax; .*; Secure$/);
    expect(await phones.enter(code, 'Android')).toBeNull();
    const mine = { host: 'deskterity.tail1a2b.ts.net', cookie: cookie?.split(';', 1)[0] ?? '' };
    expect(await ask({ ...mine, origin: SECURE.origin })).toEqual([true, true, true]);
    expect(await ask({ ...mine, origin: 'http://deskterity.tail1a2b.ts.net' })).toEqual([
      true,
      false,
      true,
    ]);
    for (const host of [`127.0.0.1:${PORT}`, 'deskterity.tail1a2b.ts.net:80', 'evil.example']) {
      expect(await ask({ ...mine, host, origin: `https://${host}` }), host).toEqual([
        false,
        false,
        true,
      ]);
    }
  });

  it('are the only ones: the network of the house finds nothing', async () => {
    const lan = await findHome();
    await phones.choose('anywhere');
    await phones.turn(true);
    for (const other of ['192.168.1.7', '100.101.9.9', '::1', undefined])
      expect(phones.isNear(other), other).toBe(false);
    expect(phones.isNear('::ffff:127.0.0.1')).toBe(true);
    if (lan) await expect(ask({}, lan)).rejects.toThrow();
  });

  it('scan again when the person changes the way', async () => {
    await phones.turn(true);
    expect(phones.access.door).toMatch(/^http:\/\/127\.0\.0\.1:/);
    expect(await life()).toEqual([]);
    await say(PLAIN);
    await phones.choose('anywhere');
    expect(phones.access.door).toBeNull();
    await vi.waitFor(
      () => expect(phones.access.door).toMatch(/^http:\/\/100\.101\.2\.3\/\?/),
      5000,
    );
    await phones.choose('home');
    expect(phones.access).toMatchObject({ place: 'home', tunnel: { state: 'off' } });
    expect(phones.access.door).toMatch(/^http:\/\/127\.0\.0\.1:/);
    expect((await life()).at(-1)).toBe('end');
  });

  it('find the way again after a restart, until the person leaves the account', async () => {
    await say(PLAIN);
    await phones.choose('anywhere');
    await phones.turn(true);
    await until('ready');
    await phones.close();
    make();
    await phones.load();
    await until('ready');
    expect(phones.access).toMatchObject({ isOn: true, place: 'anywhere' });
    expect(existsSync(path.join(home, 'identity'))).toBe(true);
    await phones.forget();
    expect(phones.access).toMatchObject({ isOn: false, tunnel: { state: 'off' } });
    expect((await life()).at(-1)).toContain('-forget');
    expect(existsSync(path.join(home, 'identity'))).toBe(false);
  });

  it('are not offered without the program', async () => {
    const without = new Phones({
      file: path.join(home, 'other.json'),
      port: PORT,
      anywhere: new Anywhere({ folder: home, program: path.join(home, 'missing.exe') }),
    });
    expect(without.access.tunnel).toBeNull();
    await expect(without.choose('anywhere')).rejects.toThrow();
    expect(without.access.place).toBe('home');
    // Even when it was there before, and then the Wi-Fi of the house is not opened instead.
    const saved = { isOn: true, place: 'anywhere', phones: [] };
    await writeFile(path.join(home, 'other.json'), JSON.stringify(saved));
    await without.load();
    expect(without.access).toMatchObject({ isOn: false, place: 'home' });
    await without.close();
  });
});
