import { copyFile, mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { App } from '../server/app.ts';
import { Guard } from '../server/guard.ts';
import { findLinks, isPublicAddress, MediaStore } from '../server/media.ts';
import { ToolHub } from '../server/tools.ts';
import { Vault } from '../server/vault.ts';
import { Previews } from '../server/preview.ts';
import { createWebServer } from '../server/web.ts';
import { newConversation, Worklog } from '../server/worklog.ts';
import type { Activity } from '../shared/protocol.ts';
import { sayOf, workOf } from '../web/model.ts';
import { shownActivity } from '../web/Screen.tsx';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"/>';
let home: string;
let project: string;
let media: MediaStore;
/** Before any file was made. A busy computer may take long between two steps. */
let start = 0;

beforeAll(async () => {
  start = Date.now();
  home = await mkdtemp(path.join(os.tmpdir(), 'deskterity-'));
  project = path.join(home, 'my project');
  await mkdir(project);
  await writeFile(path.join(project, 'logo é.svg'), SVG);
  await writeFile(path.join(home, 'private.png'), 'private');
  media = new MediaStore(path.join(home, 'media'));
});
afterAll(() => rm(home, { recursive: true, force: true }));

const activity = (change: Partial<Activity>): Activity => ({
  id: 'a',
  at: Date.now(),
  kind: 'run',
  title: '',
  lines: [],
  state: 'ok',
  ...change,
});
const line = (text: string): Activity['lines'][number] => ({ mark: ' ', text });

describe('links', () => {
  it('finds media in texts and in JSON', () => {
    expect(
      findLinks(
        'See https://a.com/x.mp4?sig=1&b=2, (https://a.com/y.PNG) https://a.com/z.png. https://a.com/page',
      ),
    ).toEqual(['https://a.com/x.mp4?sig=1&b=2', 'https://a.com/y.PNG', 'https://a.com/z.png']);
    expect(findLinks('{"url":"https:\\/\\/a.com\\/v.webm?a=1\\u0026b=2"}')).toEqual([
      'https://a.com/v.webm?a=1&b=2',
    ]);
    expect(findLinks('http://a.com/x.png https://a.com/x.png.exe')).toEqual([]);
  });

  it('never leads to a device of the home', () => {
    for (const address of [
      '127.0.0.1',
      '10.1.2.3',
      '192.168.1.1',
      '169.254.169.254',
      '172.20.0.1',
      '100.100.1.1',
      '::1',
      'fe80::1',
      'fd00::1',
      '::ffff:127.0.0.1',
      '2002:7f00:1::',
      'nothing',
    ]) {
      expect(isPublicAddress(address), address).toBe(false);
    }
    expect(isPublicAddress('93.184.216.34')).toBe(true);
    expect(isPublicAddress('2606:4700::1111')).toBe(true);
  });

  it('leaves out what cannot be downloaded', async () => {
    const result = { content: [{ type: 'text' as const, text: 'https://127.0.0.1/x.png' }] };
    expect(await media.keepResult(result)).toEqual(result);
    const local = { content: [{ type: 'text' as const, text: 'https://localhost/x.png' }] };
    expect(await media.keepResult(local)).toEqual(local);
  });
});

describe('media of a tool', () => {
  it('are kept once, and found again in the answer of the AI', async () => {
    const image = {
      type: 'image' as const,
      data: Buffer.from(SVG).toString('base64'),
      mimeType: 'image/svg+xml',
    };
    const first = await media.keepResult({ content: [image] });
    expect(first.content).toHaveLength(2);
    expect(first.content[1]).toEqual(image);
    expect(await media.keepResult({ content: [image] })).toEqual(first);
    expect(await readdir(media.folder)).toHaveLength(1);

    const text = first.content[0]?.type === 'text' ? first.content[0].text : '';
    const found = await media.collect(
      activity({ kind: 'tool', lines: text.split('\n').map(line) }),
      project,
    );
    expect(found).toEqual([{ file: expect.stringMatching(/^[0-9a-f]{32}\.svg$/), kind: 'image' }]);
  });
});

describe('media of an action', () => {
  it('are the files it names inside the project', async () => {
    const image = [{ file: expect.stringMatching(/\.svg$/), kind: 'image' }];
    expect(await media.collect(activity({ kind: 'read', title: 'logo é.svg' }), project)).toEqual(
      image,
    );
    const absolute = path.join(project, 'logo é.svg');
    const saved = activity({ at: start, lines: [line(`Saved: ${absolute}`)] });
    expect(await media.collect(saved, project)).toEqual(image);
    const drawn = activity({ at: start, title: 'draw -o "logo é.svg"' });
    expect(await media.collect(drawn, project)).toEqual(image);
  });

  it('shows a picture that a command copied, even when it keeps its former date', async () => {
    const source = path.join(home, 'made-before.png');
    await writeFile(source, 'a picture made a moment ago');
    const old = new Date(Date.now() - 60_000);
    await utimes(source, old, old);
    await setTimeout(1200);
    const at = Date.now();
    await copyFile(source, path.join(project, 'copied.png'));
    const copy = activity({ kind: 'run', title: 'Copy-Item x copied.png', at });
    expect(await media.collect(copy, project)).toHaveLength(1);
  });

  it('are nothing else', async () => {
    const outside = path.join(home, 'private.png');
    const none = [
      activity({ kind: 'read', title: '../private.png' }),
      activity({ lines: [line(outside)] }),
      activity({ kind: 'read', title: 'missing.png' }),
      activity({ kind: 'read', title: 'logo é.svg', state: 'error' }),
      activity({ kind: 'text', lines: [line('logo é.svg')] }),
      // A command that only lists an older file did not make it.
      activity({ lines: [line('"logo é.svg"')], at: Date.now() + 60_000 }),
    ];
    for (const one of none) expect(await media.collect(one, project)).toEqual([]);
  });

  it('are forgotten once nothing shows them', async () => {
    const [name = ''] = await readdir(media.folder);
    await writeFile(path.join(media.folder, 'new.png'), 'new');
    await media.tidy(new Set([name]));
    expect(await readdir(media.folder)).toEqual(expect.arrayContaining([name, 'new.png']));
  });
});

describe('screens', () => {
  const start = (): Worklog =>
    new Worklog(
      newConversation({
        id: 'c',
        provider: 'codex',
        folder: project,
        model: 'default',
        approvals: 'ask',
        effort: 'auto',
        text: 'Draw',
        now: 0,
      }),
    );
  const picture = { file: 'a.png', kind: 'image' as const };

  it('keep what was made in view, and in the chat only once', () => {
    const log = start();
    log.onFinished = (one, agent) => log.attach(one, agent, [picture]);
    log.lead.status = 'working';
    for (const id of ['1', '2']) {
      log.startActivity(log.lead, id, { kind: 'tool', title: 'draw', lines: [] });
      log.finishActivity(id, false);
    }
    log.appendThought(log.lead, 'Checking');
    expect(sayOf(log.lead, 'fr', false)).toBe('Réfléchit');
    expect(sayOf(log.lead, 'en', true)).toBe('Thinks');
    expect(workOf(log.lead, 5)).toHaveLength(2);
    expect(shownActivity(log.lead)?.id).toBe('2');
    log.recordText(log.lead, 'Here it is');
    expect(shownActivity(log.lead)?.media).toEqual([picture]);
    log.startActivity(log.lead, '3', { kind: 'read', title: 'x.ts', lines: [] });
    expect(shownActivity(log.lead)?.id).toBe('3');
    log.lead.status = 'done';
    expect(shownActivity(log.lead)?.id).toBe('2');
    expect(log.conversation.messages.filter((message) => message.media)).toHaveLength(1);
  });

  it('do not add to the chat what was only read', () => {
    const log = start();
    log.onFinished = (one, agent) => log.attach(one, agent, [picture]);
    log.startActivity(log.lead, '1', { kind: 'read', title: 'a.png', lines: [] });
    log.finishActivity('1', false);
    expect(log.lead.activities[0]?.media).toEqual([picture]);
    expect(log.conversation.messages).toHaveLength(0);
  });
});

describe('3D objects', () => {
  it('finds what a script made without saying where', async () => {
    await mkdir(path.join(project, 'out'), { recursive: true });
    await writeFile(path.join(project, 'out', 'vase.stl'), 'solid vase');
    await writeFile(path.join(project, 'out', 'cup.obj'), 'v 0 0 0');
    // What a C compiler makes has the same extension.
    await writeFile(path.join(project, 'out', 'main.obj'), Buffer.from([0x64, 0x86, 0, 0]));
    const run = activity({ title: 'python make.py' });
    const found = await media.collect({ ...run, at: Date.now() }, project);
    expect(found.map(({ kind, file }) => [kind, path.extname(file)]).toSorted()).toEqual([
      ['model', '.obj'],
      ['model', '.stl'],
    ]);
    expect(await media.collect({ ...run, at: Date.now() + 60_000 }, project)).toEqual([]);
  });
});

describe('media on the page', () => {
  const guard = new Guard(0);
  let server: Server;
  let base: string;
  const NAME = `${'a'.repeat(32)}.svg`;

  beforeAll(async () => {
    await writeFile(path.join(media.folder, NAME), '0123456789');
    // The port is only known once it listens.
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
    const { port } = probe.address() as AddressInfo;
    await new Promise((resolve) => probe.close(resolve));
    base = `http://127.0.0.1:${port}`;
    Object.assign(guard, { port });
    const hub = new ToolHub(new Vault(path.join(home, 'accounts.json')), media, port);
    server = createWebServer({} as App, guard, hub, media, project, new Previews('test'));
    await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  const load = (name: string, headers: Record<string, string> = {}): Promise<Response> =>
    fetch(`${base}/media/${name}`, {
      headers: { Cookie: guard.cookie.split(';', 1)[0] ?? '', ...headers },
    });

  it('come whole or in parts, and cannot run anything', async () => {
    const whole = await load(NAME);
    expect(await whole.text()).toBe('0123456789');
    expect(whole.headers.get('content-type')).toBe('image/svg+xml');
    expect(whole.headers.get('content-security-policy')).toContain('sandbox');
    for (const [range, part, place] of [
      ['bytes=2-4', '234', 'bytes 2-4/10'],
      ['bytes=7-', '789', 'bytes 7-9/10'],
      ['bytes=-3', '789', 'bytes 7-9/10'],
      ['bytes=0-99', '0123456789', 'bytes 0-9/10'],
    ] as const) {
      const response = await load(NAME, { Range: range });
      expect([response.status, response.headers.get('content-range')]).toEqual([206, place]);
      expect(await response.text()).toBe(part);
    }
    expect((await load(NAME, { Range: 'bytes=50-' })).status).toBe(416);
  });

  it('are only for the page of the person', async () => {
    expect((await fetch(`${base}/media/${NAME}`)).status).toBe(403);
    expect((await load('..%2Fprivate.png')).status).toBe(404);
    expect((await load(`${'b'.repeat(32)}.png`)).status).toBe(404);
  });
});

describe('old files', () => {
  it('are removed after an hour', async () => {
    const store = new MediaStore(path.join(home, 'old'));
    await store.tidy(new Set());
    await writeFile(path.join(store.folder, 'x.png'), 'x');
    await utimes(path.join(store.folder, 'x.png'), 0, 0);
    // Its change on the disk is recent, whatever the date it claims.
    await store.tidy(new Set());
    expect(await readdir(store.folder)).toEqual(['x.png']);
  });
});
