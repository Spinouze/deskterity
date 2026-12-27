import { effortFor, levelsOf, type ModelInfo } from '../shared/protocol.ts';
import type { PermissionUpdate } from '@anthropic-ai/claude-agent-sdk';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request, type Server } from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { App } from '../server/app.ts';
import { findProgram, listFolder } from '../server/computer.ts';
import { Guard } from '../server/guard.ts';
import { parseAntigravityQuota, parseClaudeQuota, parseCodexQuota } from '../server/quota.ts';
import { rememberable } from '../server/drivers/claude.ts';
import {
  antigravityArgs,
  findProviders,
  parseAntigravityModels,
  parseClaudeModels,
  parseCodexModels,
} from '../server/providers.ts';
import { SettingsFile } from '../server/settings.ts';
import { Store } from '../server/store.ts';
import { newConversation } from '../server/worklog.ts';
import { MediaStore } from '../server/media.ts';
import { Previews } from '../server/preview.ts';
import { Projects } from '../server/projects.ts';
import { ToolHub } from '../server/tools.ts';
import { Vault } from '../server/vault.ts';
import { createWebServer } from '../server/web.ts';
import type { ServerMessage } from '../shared/protocol.ts';

const PORT = 43917;
const HOST = `127.0.0.1:${PORT}`;
const ID = '3f0c5c0e-8f0f-4a53-9a43-0a6b1b2c3d4e';
let folder: string;
let server: Server;
let guard: Guard;
let app: App;
let tools: ToolHub;
let cookie: string;

const get = (url: string, headers: Record<string, string> = {}): Promise<number> =>
  new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port: PORT, path: url, headers }, (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    })
      .on('error', reject)
      .end();
  });

/** Asks for a live connection without any right, then cuts it at once. */
const cut = (): Promise<void> =>
  new Promise((resolve) => {
    const socket = net.connect(PORT, '127.0.0.1', () => {
      socket.write(
        `GET / HTTP/1.1\r\nHost: ${HOST}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`,
      );
      setTimeout(() => {
        socket.resetAndDestroy();
        resolve();
      }, 20);
    });
    socket.on('error', () => undefined);
  });

const connect = (headers: Record<string, string>): Promise<ServerMessage | null> =>
  new Promise((resolve) => {
    const socket = new WebSocket(`ws://${HOST}`, { headers });
    socket.on('message', (data) => {
      resolve(JSON.parse(String(data)) as ServerMessage);
      socket.close();
    });
    socket.on('error', () => resolve(null));
  });

it('survives a refused connection that is cut at the wrong moment', async () => {
  for (let tries = 0; tries < 20; tries += 1) await cut();
  expect(await get('/', { host: HOST })).toBe(403);
});

beforeAll(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'deskterity-'));
  await mkdir(path.join(folder, 'dist'));
  await writeFile(path.join(folder, 'dist', 'index.html'), 'page');
  await writeFile(path.join(folder, 'secret.txt'), 'secret');
  const vault = new Vault(path.join(folder, 'accounts.json'));
  const media = new MediaStore(path.join(folder, 'media'));
  tools = new ToolHub(vault, media, PORT);
  app = new App({
    previews: new Previews('test'),
    vault,
    tools,
    media,
    projects: new Projects(path.join(folder, 'projects.json'), path.join(folder, 'made')),
    store: new Store(path.join(folder, 'saved')),
    providers: findProviders(folder),
    settings: new SettingsFile(path.join(folder, 'config.yaml')),
  });
  guard = new Guard(PORT);
  cookie = guard.cookie.split(';', 1)[0] ?? '';
  server = createWebServer(
    app,
    guard,
    tools,
    media,
    path.join(folder, 'dist'),
    new Previews('test'),
  );
  await new Promise<void>((resolve) => server.listen(PORT, '127.0.0.1', resolve));
});
afterAll(async () => {
  server.closeAllConnections();
  server.close();
  await rm(folder, { recursive: true, force: true });
});

describe('local server', () => {
  it('only opens with the key of this launch', async () => {
    expect(await get('/')).toBe(403);
    expect(await get('/?key=wrong')).toBe(403);
    expect(await get(`/?key=${guard.key}`)).toBe(303);
    expect(await get('/', { cookie })).toBe(200);
  });

  it('refuses a foreign host name and files outside the page', async () => {
    expect(await get('/', { cookie, host: `evil.example:${PORT}` })).toBe(403);
    for (const url of [
      '/../secret.txt',
      '/..%2fsecret.txt',
      '/..%5csecret.txt',
      '/%2e%2e/secret.txt',
    ]) {
      expect(await get(url, { cookie }), url).toBe(404);
    }
  });

  it('refuses a connection from another website', async () => {
    expect(await connect({ cookie, origin: 'https://evil.example' })).toBeNull();
    expect(await connect({ cookie })).toBeNull();
    expect(await connect({ origin: `http://${HOST}` })).toBeNull();
    expect(await connect({ cookie, origin: `http://${HOST}` })).toMatchObject({ type: 'hello' });
  });

  it('answers malformed requests with an error instead of stopping', async () => {
    const answers: ServerMessage[] = [];
    const send = (message: ServerMessage): void => void answers.push(message);
    const bad = ['', '{', 'null', '[]', '{"type":"create"}', '{"type":"shell","command":"dir"}'];
    for (const raw of bad) await app.receive(raw, send);
    expect(answers).toEqual(bad.map(() => ({ type: 'error', code: 'invalid-request' })));
    await app.receive(JSON.stringify({ type: 'browse', path: 'relative' }), send);
    expect(answers.at(-1)).toEqual({ type: 'error', code: 'folder-not-found' });
  });

  it('refuses another team for a conversation that does not exist', async () => {
    const answers: ServerMessage[] = [];
    const staff = { type: 'staff', conversationId: ID, model: 'default', effort: 'auto' };
    await app.receive(JSON.stringify({ ...staff, team: [], makers: {} }), (message) =>
      answers.push(message),
    );
    expect(answers).toMatchObject([{ type: 'error' }]);
  });
});

describe('saved conversations', () => {
  it('are read again, and a damaged file is skipped', async () => {
    const store = new Store(path.join(folder, 'store'));
    await store.load();
    const init = {
      id: ID,
      provider: 'codex' as const,
      approvals: 'ask' as const,
      effort: 'auto' as const,
      folder,
      model: 'opus',
      text: 'Bonjour',
      now: 1,
    };
    await store.save(newConversation(init));
    await writeFile(path.join(folder, 'store', 'broken.json'), '{"id":');
    expect((await store.load()).map(({ title }) => title)).toEqual(['Bonjour']);
    await store.remove(ID);
    expect(await store.load()).toEqual([]);
  });

  it('cannot reach a file outside their folder', async () => {
    await writeFile(path.join(folder, 'outside.json'), '{}');
    await new Store(path.join(folder, 'store')).remove('../outside');
    await expect(access(path.join(folder, 'outside.json'))).resolves.toBeUndefined();
  });
});

describe('computer', () => {
  it('lists the folders of a folder, not its files', async () => {
    expect((await listFolder(folder))?.folders).toContain('dist');
    expect((await listFolder(folder))?.folders).not.toContain('secret.txt');
    expect(await listFolder(path.join(folder, 'missing'))).toBeNull();
  });

  it('uses the program chosen by the person when there is one', () => {
    const file = path.join(folder, 'secret.txt');
    expect(findProgram('claude', file)).toBe(file);
  });
});

describe('permissions and quota', () => {
  it('never remembers a permission that turns the checks off', () => {
    const rule: PermissionUpdate = {
      type: 'addRules',
      behavior: 'allow',
      rules: [],
      destination: 'userSettings',
    };
    const kept = rememberable([
      { type: 'setMode', mode: 'bypassPermissions', destination: 'session' },
      { type: 'setMode', mode: 'acceptEdits', destination: 'projectSettings' },
      rule,
    ]);
    expect(kept).toEqual([
      { type: 'setMode', mode: 'acceptEdits', destination: 'session' },
      { ...rule, destination: 'session' },
    ]);
  });

  it('hides the quota when its format is unknown', () => {
    expect(parseClaudeQuota({ surprise: true })).toBeNull();
    expect(parseClaudeQuota({ rate_limits: null })).toBeNull();
    expect(
      parseClaudeQuota({
        rate_limits: {
          five_hour: { utilization: 30, resets_at: '2026-01-01T00:00:00Z' },
          seven_day: null,
        },
      }),
    ).toEqual({ fiveHour: { used: 30, resetsAt: Date.UTC(2026, 0, 1) }, week: null });
  });

  it('reads the limits of Codex by their length', () => {
    const limit = (minutes: number, used: number): object => ({
      usedPercent: used,
      windowDurationMins: minutes,
      resetsAt: 10,
    });
    const rateLimits = { limitId: 'codex', primary: limit(10_080, 65), secondary: limit(300, 5) };
    expect(parseCodexQuota({ rateLimits })).toEqual({
      fiveHour: { used: 5, resetsAt: 10_000 },
      week: { used: 65, resetsAt: 10_000 },
    });
    expect(parseCodexQuota({ rateLimits: { ...rateLimits, limitId: 'other' } })).toBeNull();
    expect(parseCodexQuota(null)).toBeNull();
  });

  it('reads the Gemini limits of Antigravity', () => {
    const buckets = [
      { id: 'gemini-weekly', remaining_fraction: 0.25, reset_time: '1970-01-01T00:00:10Z' },
      { id: '3p-5h', remaining_fraction: 1 },
    ];
    expect(parseAntigravityQuota({ command: { data: { groups: [{ buckets }] } } })).toEqual({
      fiveHour: null,
      week: { used: 75, resetsAt: 10_000 },
    });
    expect(parseAntigravityQuota({})).toBeNull();
  });

  it('makes Antigravity ask before it writes a file', () => {
    expect(antigravityArgs('ask').join(' ')).toContain('write_file(*)');
    expect(antigravityArgs('edits')).toEqual(['acp']);
  });

  it('keeps the levels of effort that each GPT model declares', () => {
    const model = { id: 'gpt-x', displayName: 'GPT-X', hidden: false };
    const efforts = ['low', 'max', 'persistent'].map((reasoningEffort) => ({ reasoningEffort }));
    expect(
      parseCodexModels({
        data: [
          { ...model, supportedReasoningEfforts: efforts },
          { ...model, id: 'old' },
          { ...model, hidden: true },
        ],
      }),
    ).toEqual([
      { id: 'gpt-x', name: 'GPT-X', efforts: ['low', 'max'] },
      { id: 'old', name: 'GPT-X' },
    ]);
  });

  it('gives each model the closest level of effort that it has', () => {
    const models: ModelInfo[] = [
      { id: 'a', name: 'A', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
      { id: 'b', name: 'B', efforts: ['medium', 'high'] },
      { id: 'c', name: 'C', efforts: [] },
      { id: 'd', name: 'D' },
    ];
    expect(effortFor('ultra', levelsOf(models, 'a'))).toBe('max');
    expect(effortFor('low', levelsOf(models, 'b'))).toBe('medium');
    expect(effortFor('high', levelsOf(models, 'c'))).toBe('auto');
    expect(effortFor('xhigh', levelsOf(models, 'd'))).toBe('high');
    expect(effortFor('auto', levelsOf(models, 'a'))).toBe('auto');
    expect(levelsOf(models, 'default')).toEqual(['medium', 'high']);
    expect(levelsOf([{ id: 'c', name: 'C', efforts: [] }], 'default')).toEqual([]);
  });

  it('lists each Gemini model once', () => {
    const output =
      'Fetching…\ngemini-4-neon-high\tGemini Neon (High)\ngemini-4-neon-xhigh\tGemini Neon (XHigh)\nclaude-x\tClaude';
    expect(parseAntigravityModels(output)).toEqual([
      { id: 'gemini-4-neon', name: 'Gemini Neon', efforts: ['high', 'xhigh'] },
    ]);
  });

  it('lists all those of Claude Code, and the usual names when it tells nothing', () => {
    const row = { description: '', supportedEffortLevels: ['low', 'high'] };
    const { models, usual } = parseClaudeModels([
      { ...row, value: 'default', resolvedModel: 'claude-opus-9', displayName: 'Default' },
      { ...row, value: 'opus', resolvedModel: 'claude-opus-9', displayName: 'Opus 9' },
      { value: 'claude-haiku-8', displayName: 'Haiku 8', description: '', overflow: true },
    ]);
    expect(usual).toBe('Opus 9');
    expect(models).toEqual([
      { id: 'opus', name: 'Opus 9', efforts: ['low', 'high'] },
      { id: 'claude-haiku-8', name: 'Haiku 8', efforts: [], isOlder: true },
    ]);
    // An old version does not limit the effort of the default model.
    expect(levelsOf(models, 'default')).toEqual(['low', 'high']);
    for (const nothing of [null, [], 'changed'])
      expect(parseClaudeModels(nothing).models.map(({ id }) => id)).toContain('sonnet');
  });
});
