import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import type { NetworkInterfaceInfo } from 'node:os';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { findHome, isNear, isOwnAddress } from '../server/addresses.ts';
import { App } from '../server/app.ts';
import { MediaStore } from '../server/media.ts';
import { CODE_MS, kindOf, Phones } from '../server/phones.ts';
import { Previews } from '../server/preview.ts';
import { Projects } from '../server/projects.ts';
import { findProviders } from '../server/providers.ts';
import { SettingsFile } from '../server/settings.ts';
import { Store } from '../server/store.ts';
import { Terminals } from '../server/terminals.ts';
import { ToolHub } from '../server/tools.ts';
import { Vault } from '../server/vault.ts';
import { createPhoneServer } from '../server/web.ts';
import { suggestConfig } from '../shared/config.ts';
import type { ClientMessage, ServerMessage } from '../shared/protocol.ts';
import { stringify } from 'yaml';

const PORT = 23937;
const HOST = `127.0.0.1:${PORT}`;
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)';
const VERSION = 'a'.repeat(40);
const ALLOWED_VERSIONS = [
  { type: 'git-look' },
  { type: 'git-file', path: 'a.txt', version: null },
  { type: 'git-version', version: VERSION },
  { type: 'git-save', paths: ['a.txt'], text: 'One' },
  { type: 'git-send' },
  { type: 'git-suggest', paths: ['a.txt'], language: 'en' },
];
/** They change the files or the settings of the computer. */
const REFUSED_VERSIONS = [
  { type: 'git-start' },
  { type: 'git-discard', paths: ['a.txt'] },
  { type: 'git-bring-back' },
  { type: 'git-receive' },
  { type: 'git-branch', name: 'other', isNew: false },
  { type: 'git-join' },
  { type: 'git-return', version: VERSION },
  { type: 'git-undo', version: VERSION },
  { type: 'git-connect', address: 'https://a.example/b.git' },
  { type: 'git-ignore', path: 'a.txt' },
  { type: 'git-name', name: 'Me', email: '' },
];
let folder: string;
let app: App;
let phones: Phones;
/** What the page of the computer receives. */
let seen: ServerMessage[];

const make = (): Phones => {
  const made = new Phones({
    file: path.join(folder, 'phones.json'),
    port: PORT,
    host: '127.0.0.1',
    find: async () => '127.0.0.1',
    isNear: () => true,
    isOwnAddress: (address) => address === '127.0.0.1',
  });
  return made;
};

const start = async (): Promise<void> => {
  const vault = new Vault(path.join(folder, 'accounts.json'));
  const media = new MediaStore(path.join(folder, 'media'));
  phones = make();
  const terminals = new Terminals();
  await terminals.load();
  app = new App({
    previews: new Previews('test'),
    vault,
    media,
    phones,
    terminals,
    tools: new ToolHub(vault, media, PORT),
    projects: new Projects(path.join(folder, 'projects.json'), path.join(folder, 'made')),
    store: new Store(path.join(folder, 'saved')),
    providers: findProviders(folder),
    settings: new SettingsFile(path.join(folder, 'config.yaml')),
  });
  phones.createServer = () =>
    createPhoneServer(app, phones, { media, folder: path.join(folder, 'dist') });
  await phones.load();
  seen = [];
  app.connect((message) => seen.push(message));
};

beforeEach(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'deskterity-phones-'));
  await mkdir(path.join(folder, 'dist', 'assets'), { recursive: true });
  await writeFile(path.join(folder, 'dist', 'index.html'), 'page');
  await writeFile(path.join(folder, 'dist', 'assets', 'index-abc.js'), 'program');
  await writeFile(path.join(folder, 'secret.txt'), 'secret');
  await start();
});
afterEach(async () => {
  vi.useRealTimers();
  await app.close();
  await rm(folder, { recursive: true, force: true, maxRetries: 5 });
});

interface Answer {
  status: number;
  cookie: string;
  body: string;
  headers: Record<string, unknown>;
}
const get = (url: string, headers: Record<string, string> = {}, method = 'GET'): Promise<Answer> =>
  new Promise((resolve, reject) => {
    request(
      { host: '127.0.0.1', port: PORT, path: url, method, headers: { host: HOST, ...headers } },
      async (response) => {
        let body = '';
        for await (const part of response) body += String(part);
        const cookie = (response.headers['set-cookie']?.[0] ?? '').split(';', 1)[0] ?? '';
        resolve({ status: response.statusCode ?? 0, cookie, body, headers: response.headers });
      },
    )
      .on('error', reject)
      .end();
  });

const say = (message: ClientMessage): Promise<void> =>
  app.receive(JSON.stringify(message), (answer) => seen.push(answer));
const codeNow = (): string => new URL(phones.access.door ?? 'http://none').search;

/** Scans the code, as the camera of a phone does. */
async function pair(): Promise<string> {
  await say({ type: 'phones', action: phones.access.isOn ? 'invite' : 'on' });
  const { status, cookie } = await get(`/${codeNow()}`, { 'user-agent': IPHONE });
  expect(status).toBe(303);
  return cookie;
}

interface Page {
  received: ServerMessage[];
  /** What this request brings: the news come among the answers. */
  ask: (message: object) => Promise<ServerMessage | undefined>;
  isOver: Promise<void>;
  close: () => void;
}
const isAnswer = ({ type }: ServerMessage): boolean => type === 'error' || type === 'found';
const open = (headers: Record<string, string>): Promise<Page | null> =>
  new Promise((resolve) => {
    const socket = new WebSocket(`ws://${HOST}`, { headers });
    const received: ServerMessage[] = [];
    const isOver = new Promise<void>((over) => socket.on('close', () => over()));
    const ask = async (message: object): Promise<ServerMessage | undefined> => {
      const before = received.filter(isAnswer).length;
      socket.send(JSON.stringify(message));
      await vi.waitFor(() => expect(received.filter(isAnswer).length).toBe(before + 1), 2000);
      return received.findLast(isAnswer);
    };
    socket.on('message', (data) => {
      const message = JSON.parse(String(data)) as ServerMessage;
      received.push(message);
      if (message.type === 'hello') resolve({ received, ask, isOver, close: () => socket.close() });
    });
    socket.on('error', () => resolve(null));
  });
const origin = `http://${HOST}`;

describe('phones', () => {
  it('cannot come in until the person allows it', async () => {
    await expect(get('/')).rejects.toThrow();
    await say({ type: 'phones', action: 'on' });
    expect((await get('/')).status).toBe(403);
    expect((await get('/?code=wrong')).status).toBe(403);
    expect((await get('/?code=')).status).toBe(403);
    expect((await get('/assets/index-abc.js')).status).toBe(403);
    expect(await open({ origin })).toBeNull();
    await say({ type: 'phones', action: 'off' });
    await expect(get('/')).rejects.toThrow();
  });

  it('come in once with a code, then with their own secret', async () => {
    await say({ type: 'phones', action: 'on' });
    const used = codeNow();
    // A phone that looks at the link before it is opened does not use the code up.
    expect((await get(`/${used}`, { 'sec-purpose': 'prefetch' })).status).toBe(403);
    const { cookie, headers } = await get(`/${used}`, { 'user-agent': IPHONE });
    expect(String(headers['set-cookie'])).toMatch(/HttpOnly; SameSite=Lax/);
    expect(headers.location).toBe('/');
    expect((await get('/', { cookie })).body).toBe('page');
    expect((await get(`/${used}`)).status).toBe(403);
    // The same phone may open the former address again.
    expect((await get(`/${used}`, { cookie })).status).toBe(303);
    expect(phones.access).toMatchObject({ door: null, phones: [{ kind: 'iphone' }] });
    // The file never holds what opens the door.
    const secret = cookie.split('.')[1] ?? '';
    expect(secret.length).toBeGreaterThan(40);
    expect(await readFile(path.join(folder, 'phones.json'), 'utf8')).not.toContain(secret);
  });

  it('cannot use a code that is too old, replaced or hidden', async () => {
    await say({ type: 'phones', action: 'on' });
    const first = codeNow();
    await say({ type: 'phones', action: 'invite' });
    expect((await get(`/${first}`)).status).toBe(403);
    const second = codeNow();
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + CODE_MS + 1 });
    expect((await get(`/${second}`)).status).toBe(403);
    expect(phones.access.door).toBeNull();
    vi.useRealTimers();
    await say({ type: 'phones', action: 'invite' });
    const third = codeNow();
    await say({ type: 'phones', action: 'hide' });
    expect((await get(`/${third}`)).status).toBe(403);
  });

  it('are refused from another website or under another name', async () => {
    const cookie = await pair();
    expect((await get('/', { cookie, host: `evil.example:${PORT}` })).status).toBe(403);
    expect((await get('/', { cookie, host: '127.0.0.1:80' })).status).toBe(403);
    expect(await open({ cookie })).toBeNull();
    expect(await open({ cookie, origin: 'http://evil.example' })).toBeNull();
    expect(await open({ origin })).toBeNull();
    const [name = '', value = ''] = cookie.split('=');
    const [id = '', secret = ''] = value.split('.');
    for (const wrong of [`${id}.`, id, `${id}.${secret}x`, `.${secret}`, `x.${secret}`]) {
      expect((await get('/', { cookie: `${name}=${wrong}` })).status, wrong).toBe(403);
    }
  });

  it('only find the page there', async () => {
    const cookie = await pair();
    expect((await get('/assets/index-abc.js', { cookie })).headers['cache-control']).toMatch(
      /immutable/,
    );
    expect((await get('/', { cookie })).headers['cache-control']).toBe('no-store');
    for (const url of [
      '/../secret.txt',
      '/..%2fsecret.txt',
      '/oauth/callback?code2=1',
      '/mcp/setup',
    ])
      expect((await get(url, { cookie })).status, url).toBe(404);
    expect((await get('/mcp/setup', { cookie, origin }, 'POST')).status).toBe(405);
    expect((await get('/files', { cookie }, 'POST')).status).toBe(403);
  });

  it('never see nor touch the consoles of the computer', async () => {
    await say({ type: 'add-project', folder });
    const cookie = await pair();
    const page = await open({ cookie, origin });
    const size = { columns: 80, rows: 20 };
    await say({ type: 'terminal-open', folder: path.join(folder, 'made'), ...size });
    expect(seen.at(-1)).toEqual({ type: 'error', code: 'folder-not-found' });

    await say({ type: 'terminal-open', folder, ...size });
    const opened = seen.find((message) => message.type === 'terminal-opened');
    const terminalId = opened?.type === 'terminal-opened' ? opened.terminalId : '';
    expect(terminalId).not.toBe('');
    await say({ type: 'terminal-see', terminalId });
    await vi.waitFor(() => expect(seen.some(({ type }) => type === 'terminal-output')).toBe(true));
    for (const message of [
      { type: 'terminal-open', folder, ...size },
      { type: 'terminal-see', terminalId },
      { type: 'terminal-write', terminalId, text: 'dir\r' },
      { type: 'terminal-close', terminalId },
    ]) {
      expect(await page?.ask(message), message.type).toMatchObject({ code: 'not-from-phone' });
    }
    expect(page?.received.filter(({ type }) => type.startsWith('terminal'))).toEqual([]);
    await say({ type: 'terminal-close', terminalId });
  });

  it('work with the agents, and nothing else', async () => {
    const config = {
      ...suggestConfig([]),
      tools: { mine: { url: 'https://a.example/?k=secret' } },
    };
    await writeFile(path.join(folder, 'config.yaml'), stringify(config));
    const cookie = await pair();
    const page = await open({ cookie, origin });
    const hello = page?.received.find(({ type }) => type === 'hello');
    expect(hello).toMatchObject({
      type: 'hello',
      isPhone: true,
      phones: null,
      terminals: null,
      projectsHome: '',
      settings: { yaml: '', file: '', config: { tools: {} } },
    });
    const refused: object[] = [
      { type: 'phones', action: 'invite' },
      { type: 'phones', action: 'forget' },
      { type: 'phone-place', place: 'anywhere' },
      { type: 'configure', config: {} },
      { type: 'import', yaml: '' },
      { type: 'set-key', service: 'api/google', key: null },
      { type: 'browse', path: '' },
      { type: 'startup', isOn: true },
      { type: 'open-data' },
      { type: 'add-project', folder },
      { type: 'list-old' },
      { type: 'delete', conversationId: 'one' },
      ...REFUSED_VERSIONS.map((one) => ({ folder, ...one })),
    ];
    for (const message of refused) {
      expect(await page?.ask(message), JSON.stringify(message)).toEqual({
        type: 'error',
        code: 'not-from-phone',
      });
    }
    // To let the agents do everything is decided in front of the computer.
    const looser = { type: 'adjust', conversationId: 'one', approvals: 'all', effort: 'auto' };
    expect(await page?.ask(looser)).toMatchObject({ code: 'not-from-phone' });
    expect(await page?.ask({ ...looser, approvals: 'ask' })).toMatchObject({
      code: 'invalid-request',
    });
    expect(await page?.ask({ type: 'search', text: 'bread' })).toMatchObject({ type: 'found' });
    // To see the versions, save one and send it is allowed, in the projects of the list only.
    for (const message of ALLOWED_VERSIONS)
      expect(await page?.ask({ folder, ...message }), message.type).toMatchObject({
        code: 'folder-not-found',
      });
    // A new code is only shown on the computer.
    await say({ type: 'phones', action: 'invite' });
    expect(await page?.ask({ type: 'search', text: 'code' })).toMatchObject({ type: 'found' });
    expect(page?.received.some(({ type }) => type === 'phones')).toBe(false);
    expect(seen.some(({ type }) => type === 'phones')).toBe(true);
    expect(JSON.stringify(page?.received)).not.toContain('secret');
    page?.close();
  });

  it('leave at once when the person removes them', async () => {
    const cookie = await pair();
    const other = await pair();
    const page = await open({ cookie, origin });
    const kept = await open({ cookie: other, origin });
    const [first] = phones.access.phones;
    expect(first?.isHere).toBe(true);
    await say({ type: 'remove-phone', id: first?.id ?? '' });
    await page?.isOver;
    expect((await get('/', { cookie })).status).toBe(403);
    expect((await get('/', { cookie: other })).status).toBe(200);
    await say({ type: 'phones', action: 'off' });
    await kept?.isOver;
    await vi.waitFor(() => expect(phones.access.phones[0]?.isHere).toBe(false));
  });

  it('come back after a restart, and keep the program there', async () => {
    expect(app.isExpecting()).toBe(false);
    const cookie = await pair();
    expect(app.isExpecting()).toBe(true);
    await app.close();
    await start();
    expect(phones.access.isOn).toBe(true);
    expect((await get('/', { cookie })).status).toBe(200);
    expect(app.isExpecting()).toBe(true);
    await say({ type: 'phones', action: 'off' });
    expect(app.isExpecting()).toBe(false);
    await app.close();
    await start();
    expect(phones.access.isOn).toBe(false);
    await expect(get('/')).rejects.toThrow();
  });

  it('are known by their kind', () => {
    expect(kindOf(IPHONE)).toBe('iphone');
    expect(kindOf('Mozilla/5.0 (Linux; Android 16; Pixel 9)')).toBe('android');
    expect(kindOf(undefined)).toBe('other');
  });
});

describe('addresses', () => {
  const at = (address: string, netmask: string, internal = false): NetworkInterfaceInfo[] => [
    { address, netmask, internal, family: 'IPv4', mac: '', cidr: null },
  ];
  const networks = {
    'vEthernet (WSL)': at('172.20.0.1', '255.255.240.0'),
    Ethernet: at('192.168.56.2', '255.255.255.0'),
    'Wi-Fi': at('192.168.1.20', '255.255.255.0'),
    Loopback: at('127.0.0.1', '255.0.0.0', true),
  };
  const far = { ...networks, Tailscale: at('100.101.2.3', '255.255.255.255') };

  it('choose the network that the computer uses', async () => {
    expect(await findHome(networks, async () => '192.168.1.20')).toBe('192.168.1.20');
    // A VPN goes out by itself: the house stays the good one.
    expect(await findHome(far, async () => '10.8.0.2')).toBe('192.168.56.2');
    expect(await findHome({}, async () => null)).toBeNull();
  });

  it('only let in the devices of the same network', () => {
    for (const near of ['192.168.1.77', '::ffff:192.168.1.77', '192.168.56.9'])
      expect(isNear(near, networks), near).toBe(true);
    for (const other of ['192.168.2.77', '8.8.8.8', '100.101.9.9', '127.0.0.1', '::1', undefined])
      expect(isNear(other, networks), other).toBe(false);
    // Neither do the people of a private network of another program.
    expect(isNear('100.101.9.9', far)).toBe(false);
    // On a public address, nobody is a neighbour.
    expect(isNear('81.2.3.5', { Modem: at('81.2.3.4', '255.255.255.0') })).toBe(false);
    expect(isOwnAddress('192.168.1.20', networks)).toBe(true);
    expect(isOwnAddress('192.168.1.21', networks)).toBe(false);
  });
});
