import { mkdir, mkdtemp, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { request, type Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { App } from '../server/app.ts';
import { Guard } from '../server/guard.ts';
import { MediaStore } from '../server/media.ts';
import { fileOf, lookForPages, Previews } from '../server/preview.ts';
import { ToolHub } from '../server/tools.ts';
import { Vault } from '../server/vault.ts';
import { createWebServer } from '../server/web.ts';
import type { Activity, Agent, ProviderInfo } from '../shared/protocol.ts';
import { moodOf, progressOf, workOf } from '../web/model.ts';

const PORT = 43921;
let folder: string;
let project: string;
let server: Server;
let guard: Guard;
const previews = new Previews('secret');

interface Answer {
  status: number;
  body: string;
  headers: Record<string, unknown>;
}
const get = (url: string, headers: Record<string, string>): Promise<Answer> =>
  new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port: PORT, path: url, headers }, (response) => {
      let body = '';
      response.on('data', (part) => (body += String(part)));
      response.on('end', () =>
        resolve({ status: response.statusCode ?? 0, body, headers: response.headers }),
      );
    })
      .on('error', reject)
      .end();
  });

beforeAll(async () => {
  // Its real name: the temporary folder may be given by a short one, or by a link.
  folder = await realpath(await mkdtemp(path.join(os.tmpdir(), 'deskterity-')));
  project = path.join(folder, 'project');
  await mkdir(path.join(project, 'site'), { recursive: true });
  await mkdir(path.join(project, '.git'));
  await mkdir(path.join(folder, 'dist'));
  await writeFile(path.join(folder, 'dist', 'index.html'), 'app');
  await writeFile(path.join(folder, 'private.txt'), 'private');
  await writeFile(path.join(project, '.env'), 'KEY=1');
  await writeFile(path.join(project, '.git', 'config'), 'git');
  await writeFile(path.join(project, 'site', 'index.html'), '<link href="/style.css">');
  await writeFile(path.join(project, 'site', 'style.css'), 'body{}');
  await symlink(folder, path.join(project, 'out'), 'junction');
  const media = new MediaStore(path.join(folder, 'media'));
  const hub = new ToolHub(new Vault(path.join(folder, 'accounts.json')), media, PORT);
  guard = new Guard(PORT);
  server = createWebServer({} as App, guard, hub, media, path.join(folder, 'dist'), previews);
  await new Promise<void>((resolve) => server.listen(PORT, '127.0.0.1', resolve));
});
afterAll(async () => {
  server.closeAllConnections();
  server.close();
  await rm(folder, { recursive: true, force: true });
});

describe('the address of a project', () => {
  it('shows its files, and nothing hidden or outside', async () => {
    const host = `${previews.addresses(project).host}.localhost:${PORT}`;
    const page = await get('/site/index.html', { host });
    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toContain('text/html');
    for (const url of [
      '/.env',
      '/.git/config',
      '/%2e%65nv',
      '/..%2fprivate.txt',
      '/out/private.txt',
      '/site/index.html:x',
      '/%',
      '/',
    ]) {
      expect((await get(url, { host })).status, url).toBe(404);
    }
  });

  it('finds what a page in a folder believes to be at the root', async () => {
    const host = `${previews.addresses(project).host}.localhost:${PORT}`;
    const referer = `http://${host}/site/index.html`;
    expect((await get('/style.css', { host, referer })).body).toBe('body{}');
    expect((await get('/style.css', { host })).status).toBe(404);
  });

  it('never gives access to Deskterity, even with its cookie', async () => {
    const { host, onlineHost } = previews.addresses(project);
    const cookie = guard.cookie.split(';')[0] ?? '';
    for (const label of [host, onlineHost]) {
      const answer = await get('/', { host: `${label}.localhost:${PORT}`, cookie });
      expect(answer.body).not.toBe('app');
    }
    const unknown = { host: `${'0'.repeat(32)}.localhost:${PORT}`, cookie };
    expect((await get('/', unknown)).status).toBe(403);
    // The application itself never shows the files of a project.
    const own = { host: `127.0.0.1:${PORT}`, cookie };
    expect((await get('/site/index.html', own)).status).toBe(404);
  });

  it('only opens the internet at the other address', async () => {
    const { host, onlineHost } = previews.addresses(project);
    const policy = async (label: string): Promise<string> => {
      const answer = await get('/site/index.html', { host: `${label}.localhost:${PORT}` });
      return String(answer.headers['content-security-policy']);
    };
    expect(await policy(host)).not.toContain('https:');
    expect(await policy(host)).toContain(`frame-ancestors http://127.0.0.1:${PORT}`);
    expect(await policy(onlineHost)).toContain('https:');
  });

  it('refuses a program that would stay in the browser', async () => {
    const host = `${previews.addresses(project).host}.localhost:${PORT}`;
    const answer = await get('/site/style.css', { host, 'service-worker': 'script' });
    expect(answer.status).toBe(405);
  });

  it('refuses names that are not plain files', async () => {
    expect(await fileOf(project, '/site')).toBe(path.join(project, 'site', 'index.html'));
    expect(await fileOf(project, String.raw`/site\index.html`)).toBeNull();
  });
});

describe('lookForPages', () => {
  it('waits for a change, then follows the page', async () => {
    const site = await mkdtemp(path.join(folder, 'look-'));
    const file = (name: string): string => path.join(site, name);
    const start = Date.now();
    await writeFile(file('notes.txt'), 'x');
    expect(await lookForPages(site, start)).toBeNull();
    // A page without its tools would only be white.
    await writeFile(file('dev.html'), '<script type="module" src="/src/main.tsx"></script>');
    expect(await lookForPages(site, start)).toBeNull();

    await writeFile(file('timer.html'), '<h1>Timer</h1>');
    const first = await lookForPages(site, start);
    expect(first).toMatchObject({ page: 'timer.html', pages: ['timer.html'], needsInternet: [] });
    await writeFile(file('index.html'), '<script src="https://cdn.example.com/a.js"></script>');
    const second = await lookForPages(site, start, first?.page);
    expect(second).toMatchObject({ page: 'timer.html', needsInternet: ['index.html'] });
    expect((await lookForPages(site, start))?.page).toBe('index.html');

    await writeFile(file('style.css'), 'a{}');
    const later = new Date(Date.now() + 5000);
    await utimes(file('style.css'), later, later);
    const third = await lookForPages(site, start, 'timer.html');
    expect(third?.version).not.toBe(second?.version);
    expect(await lookForPages(site, Date.now() + 60_000)).toBeNull();
  });

  it('does not take a link to a website for a need', async () => {
    const site = await mkdtemp(path.join(folder, 'link-'));
    await writeFile(path.join(site, 'a.html'), '<a href="https://example.com">x</a>');
    expect((await lookForPages(site, 0))?.needsInternet).toEqual([]);
  });
});

describe('what the workshop tells', () => {
  const agent = (activities: Partial<Activity>[]): Agent =>
    ({ activities: activities.map((one) => ({ lines: [], ...one })) }) as unknown as Agent;

  it('measures the progress from the steps only', () => {
    const steps = ['[x] a', '[>] b', '[ ] c', '[x] d'].map((text) => ({
      mark: ' ' as const,
      text,
    }));
    expect(progressOf(agent([{ kind: 'plan', lines: steps }]))).toBe(0.5);
    expect(progressOf(agent([{ kind: 'write', lines: steps }]))).toBeNull();
  });

  it('knows when each action began and ended', () => {
    const work = workOf(
      agent([
        { at: 1, endedAt: 4, state: 'ok' },
        { at: 5, state: 'running' },
        { at: 6, state: 'ok' },
      ]),
      9,
    );
    expect(work.map(({ from, to }) => [from, to])).toEqual([
      [1, 4],
      [5, 9],
      [6, 6],
    ]);
  });

  it('tells how rested an AI is', () => {
    const mood = (used: number): unknown =>
      moodOf({
        quota: { fiveHour: { used, resetsAt: null }, week: null },
      } as unknown as ProviderInfo);
    expect([mood(10), mood(70), mood(95)]).toEqual(['fit', 'tired', 'exhausted']);
    expect(moodOf({ quota: null } as unknown as ProviderInfo)).toBeNull();
  });
});
