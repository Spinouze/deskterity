import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer, request, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import type { App } from '../server/app.ts';
import type { Decision } from '../server/driver.ts';
import { Guard } from '../server/guard.ts';
import { Launcher, type LaunchDesk } from '../server/launcher.ts';
import { MediaStore } from '../server/media.ts';
import { Previews } from '../server/preview.ts';
import { headersFor, headersFrom } from '../server/proxy.ts';
import {
  Apps,
  freePort,
  portsIn,
  readListening,
  type AppOutcome,
  type Target,
} from '../server/running.ts';
import { ToolHub } from '../server/tools.ts';
import { isUsualStart } from '../server/usual.ts';
import { Vault } from '../server/vault.ts';
import { createWebServer } from '../server/web.ts';
import { newConversation } from '../server/worklog.ts';
import type { Activity, Approvals, Conversation } from '../shared/protocol.ts';

const PORT = 23931;
const nobody = new AbortController().signal;
let folder: string;

beforeAll(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'deskterity-'));
  await mkdir(path.join(folder, 'project', 'web'), { recursive: true });
  await mkdir(path.join(folder, 'other'));
  await symlink(path.join(folder, 'other'), path.join(folder, 'project', 'out'), 'junction');
  await writeFile(
    path.join(folder, 'app.js'),
    `const { createServer } = require('node:http');
    const page = createServer((asked, answer) => {
      answer.setHeader('Content-Type', 'text/html');
      answer.end(JSON.stringify({ home: process.env.DESKTERITY_HOME, port: process.env.PORT }));
    }).listen(process.env.PORT, '127.0.0.1', () =>
      console.log('Ready on http://localhost:' + page.address().port));`,
  );
});
afterAll(() => rm(folder, { recursive: true, force: true, maxRetries: 5 }));

const isAnswering = ({ host, port }: Target): Promise<string | null> =>
  new Promise((resolve) => {
    request({ host, port, agent: false }, (answer) => {
      let body = '';
      answer.on('data', (part) => (body += String(part))).on('end', () => resolve(body));
    })
      .on('error', () => resolve(null))
      .end();
  });

describe('The words of a program', () => {
  it('give its ports, addresses first', () => {
    expect(portsIn('Local: http://localhost:5173/\nport 24678')).toEqual([5173, 24678]);
    expect(portsIn('Listening on port 3000, http://0.0.0.0:3001')).toEqual([3001, 3000]);
    expect(portsIn(' * Running on http://127.0.0.1:5000')).toEqual([5000]);
    expect(portsIn('https://example.com:8080 at 12:30, port 99999')).toEqual([]);
  });

  it('tell what already listens, in any language', () => {
    const windows = `
  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING
  TCP    127.0.0.1:4317         0.0.0.0:0              ABHÖREN
  TCP    127.0.0.1:4317         127.0.0.1:60123        ESTABLISHED
  TCP    [::1]:5173             [::]:0                 LISTENING
  UDP    0.0.0.0:500            *:*`;
    expect([...readListening(windows)]).toEqual(['127.0.0.1 135', '127.0.0.1 4317', '::1 5173']);
    const linux = 'tcp6       0      0 :::3000                 :::*                    LISTEN';
    expect([...readListening(linux)]).toEqual(['127.0.0.1 3000', '::1 3000']);
  });
});

describe('The number given to an app', () => {
  it('is free, and never one that a system lends to its connections', () => {
    const all = Array.from({ length: 5000 }, (_, rank) => 27_500 + rank);
    const left = 30_123;
    const taken = new Set(all.filter((port) => port !== left).map((port) => `127.0.0.1 ${port}`));
    expect(freePort(taken)).toBe(left);
    for (let turn = 0; turn < 2000; turn += 1) expect(freePort(new Set())).toBeLessThan(32_768);
  });
});

describe('An app that runs', () => {
  let apps: Apps;
  const command = 'node app.js';
  const start = (owner = 'a'): Promise<AppOutcome> => apps.start(owner, { command, folder });
  beforeEach(() => {
    apps = new Apps({ startMs: 10_000 });
  });
  afterEach(() => apps.close());

  it('is found, and stopped with its helpers', async () => {
    vi.stubEnv('DESKTERITY_HOME', 'private');
    const outcome = await start();
    vi.unstubAllEnvs();
    if (!('target' in outcome)) throw new Error(outcome.problem);
    const { target } = outcome;
    expect(apps.targetOf('a')).toEqual(target);
    // It knows its port, and nothing about Deskterity.
    expect(await isAnswering(target)).toBe(JSON.stringify({ port: String(target.port) }));
    expect(apps.outputOf('a')).toContain('Ready on');
    await apps.stop('a');
    expect(await isAnswering(target)).toBeNull();
    expect(apps.targetOf('a')).toBeNull();
  });

  it('gives its last words when it fails', async () => {
    const outcome = await apps.start('a', { command: 'node missing.js', folder });
    expect(outcome).toEqual({
      problem: expect.stringContaining('ended by itself'),
      output: expect.stringContaining('missing.js'),
    });
    const slow = new Apps({ startMs: 600 });
    const silent = await slow.start('a', { command: 'node -e "setInterval(() => 0, 9)"', folder });
    expect(silent).toEqual({ problem: expect.stringContaining('No page answered'), output: '' });
    expect(slow.targetOf('a')).toBeNull();
  });

  it('is not mistaken for a program that was already there', async () => {
    const former = createServer((_, answer) => {
      answer.writeHead(200, { 'Content-Type': 'text/html' }).end('another');
    });
    await new Promise<void>((resolve) => former.listen(0, '127.0.0.1', resolve));
    const { port } = former.address() as AddressInfo;
    const outcome = await apps.start('a', { command, folder, port });
    expect(outcome).toEqual({ target: { host: '127.0.0.1', port: expect.any(Number) } });
    expect(apps.targetOf('a')?.port).not.toBe(port);
    former.close();
  });

  it('leaves its place to the same app of another conversation', async () => {
    const stopped = vi.fn();
    const ended = vi.fn();
    Object.assign(apps, { onStopped: stopped, onEnded: ended });
    await start('a');
    await start('b');
    expect(stopped.mock.calls).toEqual([['a']]);
    expect(apps.targetOf('a')).toBeNull();
    expect(apps.targetOf('b')).not.toBeNull();
    // Stopped on purpose: this is not a problem.
    expect(ended).not.toHaveBeenCalled();
  });

  it('gives up when it is stopped while it starts', async () => {
    const outcome = start();
    await apps.stop('a');
    expect(await outcome).toEqual({ problem: 'Stopped.', output: '' });
    expect(apps.targetOf('a')).toBeNull();
  });

  it('stops when Deskterity ends at once', async () => {
    const running = new URL('../server/running.ts', import.meta.url).href;
    const code = `const { Apps } = await import(${JSON.stringify(running)});
      const { target } = await new Apps().start('a', ${JSON.stringify({ command, folder })});
      console.log(JSON.stringify(target));`;
    const parent = spawn(process.execPath, ['--input-type=module', '-e', code]);
    const target = await new Promise<Target>((resolve) =>
      parent.stdout.once('data', (line) => resolve(JSON.parse(String(line)) as Target)),
    );
    expect(await isAnswering(target)).not.toBeNull();
    parent.kill('SIGKILL');
    await vi.waitFor(async () => expect(await isAnswering(target)).toBeNull(), 3500);
  });
});

describe('Starting an app', () => {
  let conversation: Conversation;
  let desk: LaunchDesk;
  let launcher: Launcher;
  let decision: Decision;
  const apps = {
    onStopped: (_: string) => undefined as void,
    onEnded: (_: string, __: string) => undefined as void,
    start: vi.fn<Apps['start']>(),
    stop: vi.fn(async () => undefined),
    targetOf: () => ({ host: '127.0.0.1', port: 5173 }),
    outputOf: () => (conversation.app?.status === 'running' ? 'words' : ''),
    isLive: vi.fn(() => false),
  };
  const launch = (command = 'npm run dev', inside = ''): ReturnType<Launcher['launch']> =>
    launcher.launch(desk, { command, folder: inside }, nobody);

  beforeEach(() => {
    vi.clearAllMocks();
    decision = 'once';
    apps.start.mockResolvedValue({ target: { host: '127.0.0.1', port: 5173 } });
    conversation = newConversation({
      id: 'one',
      provider: 'claude',
      model: 'default',
      folder: path.join(folder, 'project'),
      approvals: 'ask',
      effort: 'auto',
      text: 'go',
      now: 1,
    });
    desk = { conversation, agentId: 'main', askPermission: vi.fn(async () => decision) };
    launcher = new Launcher({
      apps: apps as unknown as Apps,
      previews: new Previews('secret'),
      find: (id) => (id === conversation.id ? conversation : undefined),
      onChange: vi.fn(),
    });
  });

  it('is asked, with the whole command, and can be remembered', async () => {
    decision = 'always';
    expect(await launch('npm run dev', 'web')).toMatchObject({ status: 'done' });
    expect(desk.askPermission).toHaveBeenCalledWith(
      { kind: 'run', isApp: true, title: 'cd web && npm run dev', lines: [], usual: 'runs' },
      true,
      nobody,
    );
    await launch('npm run dev', 'web');
    expect(desk.askPermission).toHaveBeenCalledOnce();
    // Elsewhere, it may be something else.
    await launch('npm run dev');
    expect(desk.askPermission).toHaveBeenCalledTimes(2);
    expect(apps.start).toHaveBeenLastCalledWith('one', {
      command: 'npm run dev',
      folder: conversation.folder,
      port: undefined,
    });
  });

  it('is refused by the person, for a plan, or outside the project', async () => {
    for (const refusal of ['refuse', 'cancelled'] as const) {
      decision = refusal;
      expect(await launch()).toMatchObject({ status: 'failed' });
    }
    conversation.approvals = 'all';
    for (const outside of ['..', 'out', 'missing', path.join(folder, 'other')]) {
      expect(await launch('npm run dev', outside)).toMatchObject({ status: 'failed' });
    }
    conversation.approvals = 'plan';
    expect(await launch()).toMatchObject({ status: 'failed' });
    expect(apps.start).not.toHaveBeenCalled();
    expect(conversation.app).toBeUndefined();
  });

  it.each<[Approvals, string, number]>([
    // The desk knows whether the project may start freely. Anything else is always seen.
    ['auto', 'npm run dev', 2],
    ['auto', 'npm run dev && rm -rf /', 2],
    ['edits', 'npm run dev', 2],
    ['all', 'anything', 0],
  ])('with "%s", %s is asked %i time for two starts', async (approvals, command, times) => {
    conversation.approvals = approvals;
    await launch(command);
    await launch(command);
    expect(desk.askPermission).toHaveBeenCalledTimes(times);
    for (const [description] of vi.mocked(desk.askPermission).mock.calls)
      expect(description.usual).toBe(command === 'npm run dev' ? 'runs' : undefined);
    expect(apps.start).toHaveBeenCalledTimes(2);
  });

  it('knows the usual commands', () => {
    const usual = [
      'npm start',
      'pnpm dev --port 3000',
      'npm run dev -- --host=127.0.0.1',
      'npx vite',
      'node --watch server/index.js',
      'python manage.py runserver',
      'python -m http.server 8000 --bind 127.0.0.1',
      'streamlit run app.py',
    ];
    const others = [
      'npm install evil',
      'npx evil',
      'npm run dev; evil',
      'npm run dev & evil',
      'npm run dev > file',
      'npm start %PATH%',
      'node ../evil.js',
      'node /evil.js',
      'node C:\\evil.js',
      'node -e "evil()"',
      'python -m pip install evil',
      'powershell evil.ps1',
    ];
    expect(usual.filter((one) => !isUsualStart(one))).toEqual([]);
    expect(others.filter(isUsualStart)).toEqual([]);
  });

  it('shows how it goes, and starts again when the person wants', async () => {
    let finish = (_: AppOutcome): void => undefined;
    apps.start.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const waiting = launch();
    await vi.waitFor(() => expect(conversation.app?.status).toBe('starting'));
    expect(launcher.again(conversation)).toBe(false);
    finish({ problem: 'No page.', output: 'Broken' });
    expect(await waiting).toMatchObject({
      status: 'failed',
      text: expect.stringMatching(/No page\.[^]*Broken/),
    });
    // The person only needs what the app said.
    expect(conversation.app).toMatchObject({ status: 'failed', output: 'Broken' });

    apps.start.mockResolvedValue({ target: { host: '127.0.0.1', port: 5173 } });
    expect(launcher.again(conversation)).toBe(true);
    const { text } = await launcher.read(conversation, nobody);
    expect(text).toMatch(/localhost:5173[^]*words/);
    expect(conversation.app).toMatchObject({ status: 'running', output: '' });

    apps.onEnded('one', 'Crashed');
    expect(conversation.app).toMatchObject({ status: 'failed', output: 'Crashed' });
    launcher.again(conversation);
    await launcher.stop(conversation);
    expect(conversation.app?.status).toBe('stopped');
  });

  it('is shown again after a change, unless it follows by itself', async () => {
    await launch();
    const version = (): number | undefined => conversation.app?.version;
    const first = version();
    for (const kind of ['read', 'run'] as const) {
      launcher.noteChange(conversation, { kind } as Activity);
    }
    expect(version()).toBe(first);
    launcher.noteChange(conversation, { kind: 'edit' } as Activity);
    expect(version()).not.toBe(first);
    const second = version();
    apps.isLive.mockReturnValue(true);
    launcher.noteChange(conversation, { kind: 'edit' } as Activity);
    expect(version()).toBe(second);
  });

  it('does not outlive Deskterity', async () => {
    await launch();
    launcher.restore(conversation);
    expect(conversation.app?.status).toBe('stopped');
  });
});

describe('The address of an app', () => {
  const previews = new Previews('secret');
  const host = `${previews.openApp('one')}.localhost:${PORT}`;
  let target: Target | null;
  let app: Server;
  let server: Server;
  const noteLive = vi.fn();
  const seen: { url?: string | undefined; headers: IncomingHttpHeaders; body: string }[] = [];

  const ask = (
    url: string,
    headers: Record<string, string> = {},
    { method = 'GET', body = '' } = {},
  ): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }> =>
    new Promise((resolve, reject) => {
      const all = { host, ...headers };
      request(
        { host: '127.0.0.1', port: PORT, path: url, method, headers: all, agent: false },
        (answer) => {
          let text = '';
          answer.on('data', (part) => (text += String(part)));
          answer.on('end', () =>
            resolve({ status: answer.statusCode ?? 0, headers: answer.headers, body: text }),
          );
        },
      )
        .on('error', reject)
        .end(body);
    });

  beforeAll(async () => {
    app = createServer((asked, answer) => {
      let body = '';
      asked.on('data', (part) => (body += String(part)));
      asked.on('end', () => {
        seen.push({ url: asked.url, headers: asked.headers, body });
        answer.writeHead(asked.url === '/old' ? 302 : 200, {
          'Content-Type': asked.url === '/events' ? 'text/event-stream' : 'text/html',
          'Content-Security-Policy': "frame-ancestors 'none'",
          'X-Frame-Options': 'DENY',
          'Set-Cookie': 'a=1; Path=/; HttpOnly; SameSite=Lax',
          ...(asked.url === '/old' ? { Location: `http://localhost:${target?.port}/new` } : {}),
        });
        answer.end('hello');
      });
    });
    app.on('upgrade', (asked, socket) => {
      seen.push({ url: asked.url, headers: asked.headers, body: '' });
      socket.end(
        'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nX-Seen: yes\r\n\r\n',
      );
    });
    await new Promise<void>((resolve) => app.listen(0, '127.0.0.1', resolve));
    const media = new MediaStore(path.join(folder, 'media'));
    const hub = new ToolHub(new Vault(path.join(folder, 'accounts.json')), media, PORT);
    const deskterity = { launcher: { targetOf: () => target, noteLive } } as unknown as App;
    server = createWebServer(deskterity, new Guard(PORT), hub, media, folder, previews);
    await new Promise<void>((resolve) => server.listen(PORT, '127.0.0.1', resolve));
  });
  beforeEach(() => {
    target = { host: '127.0.0.1', port: (app.address() as AddressInfo).port };
    seen.length = 0;
    noteLive.mockClear();
  });
  afterAll(() => {
    server.close();
    app.close();
  });

  it('hands everything over, under the name that the app expects', async () => {
    const own = `localhost:${target?.port}`;
    const headers = { origin: `http://${host}`, referer: `http://${host}/form?a=1` };
    const answer = await ask('/send?b=2', headers, { method: 'POST', body: 'data' });
    expect(answer).toMatchObject({ status: 200, body: 'hello' });
    expect(seen).toMatchObject([
      {
        url: '/send?b=2',
        body: 'data',
        headers: { host: own, origin: `http://${own}`, referer: `http://${own}/form?a=1` },
      },
    ]);
  });

  it('can be shown in Deskterity only, with its cookies', async () => {
    const { headers } = await ask('/');
    expect(headers['x-frame-options']).toBeUndefined();
    expect(headers['content-security-policy']).toContain(
      `frame-ancestors http://127.0.0.1:${PORT} http://localhost:${PORT}`,
    );
    expect(headers['content-security-policy']).not.toContain("'none', ");
    expect(headers['set-cookie']).toEqual([
      'a=1; Path=/; HttpOnly; SameSite=None; Secure; Partitioned',
    ]);
    // Another website must not learn this address.
    expect(headers['referrer-policy']).toBe('same-origin');
    expect((await ask('/old')).headers.location).toBe('/new');
  });

  it('is closed to the other websites', async () => {
    const other = { origin: 'https://example.com' };
    expect((await ask('/', other)).status).toBe(403);
    expect((await ask('/', {}, { method: 'POST' })).status).toBe(403);
    const image = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' };
    expect((await ask('/', image)).status).toBe(403);
    expect((await ask('/', { 'service-worker': 'script' })).status).toBe(405);
    expect(seen).toEqual([]);
    const frame = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' };
    expect((await ask('/', frame)).status).toBe(200);
  });

  it('only exists while the app runs', async () => {
    target = null;
    expect((await ask('/')).status).toBe(503);
    const unknown = `${'0'.repeat(32)}.localhost:${PORT}`;
    expect((await ask('/', { host: unknown })).status).toBe(403);
  });

  it('keeps the line on which the app tells its changes', async () => {
    const open = (origin: string): Promise<string> =>
      new Promise((resolve) => {
        const socket = new WebSocket(`ws://127.0.0.1:${PORT}/hot`, 'vite-hmr', {
          headers: { host },
          origin,
        });
        socket.on('upgrade', (answer) => resolve(String(answer.headers['x-seen'])));
        socket.on('unexpected-response', (_, answer) => resolve(String(answer.statusCode)));
        socket.on('error', () => resolve('error'));
      });
    expect(await open('https://example.com')).toBe('403');
    expect(noteLive).not.toHaveBeenCalled();
    expect(await open(`http://${host}`)).toBe('yes');
    expect(seen).toMatchObject([
      { url: '/hot', headers: { 'sec-websocket-protocol': 'vite-hmr', upgrade: 'websocket' } },
    ]);
    expect(noteLive).toHaveBeenCalledWith('one');
    await ask('/events');
    expect(noteLive).toHaveBeenCalledTimes(2);
  });

  it('only changes what it must', () => {
    const near: Target = { host: '::1', port: 5173 };
    expect(headersFor({ host, connection: 'close', origin: 'null', cookie: 'a=1' }, near)).toEqual({
      host: 'localhost:5173',
      origin: 'null',
      cookie: 'a=1',
    });
    const away = { location: 'https://example.com/login', 'x-own': '1', 'keep-alive': '5' };
    expect(headersFrom(away, near)).toEqual({ location: away.location, 'x-own': '1' });
    expect(headersFrom({ location: 'http://localhost:51730/' }, near).location).toBe(
      'http://localhost:51730/',
    );
  });
});
