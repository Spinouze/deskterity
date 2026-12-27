import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { get, type Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { App } from '../server/app.ts';
import { Guard } from '../server/guard.ts';
import { MediaStore } from '../server/media.ts';
import { Previews } from '../server/preview.ts';
import { Projects } from '../server/projects.ts';
import { findProviders } from '../server/providers.ts';
import { readConfig, SettingsFile, writeConfig } from '../server/settings.ts';
import { Store } from '../server/store.ts';
import { ToolHub } from '../server/tools.ts';
import { Vault } from '../server/vault.ts';
import { createWebServer } from '../server/web.ts';
import { newConversation } from '../server/worklog.ts';
import { suggestConfig } from '../shared/config.ts';
import type { Conversation, Pending, ServerMessage } from '../shared/protocol.ts';

/** A program takes longer to start on a busy computer. */
const PATIENT = { timeout: 20_000 };
const PORT = 43919;
const ID = '5b0c4a52-6f0a-4b39-9d2f-0c8f2f7f1a11';
let folder: string;
let app: App;
let hub: ToolHub;
let server: Server;
let ai: Client;
let conversation: Conversation;
const received: ServerMessage[] = [];
const send = (message: ServerMessage): void => void received.push(message);

const yaml = (): Promise<string> => readFile(path.join(folder, 'config.yaml'), 'utf8');

beforeAll(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'deskterity-'));
  await writeFile(path.join(folder, 'config.yaml'), `${writeConfig(suggestConfig([]))}# mine\n`);
  const store = new Store(path.join(folder, 'conversations'));
  await store.load();
  await store.save(
    newConversation({
      id: ID,
      provider: 'claude',
      folder,
      model: 'default',
      approvals: 'auto',
      effort: 'auto',
      text: 'Connect my shop',
      now: 0,
    }),
  );
  const vault = new Vault(path.join(folder, 'accounts.json'));
  const media = new MediaStore(path.join(folder, 'media'));
  hub = new ToolHub(vault, media, PORT);
  const settings = new SettingsFile(path.join(folder, 'config.yaml'));
  const previews = new Previews('test');
  app = new App({
    previews,
    vault,
    tools: hub,
    media,
    store,
    settings,
    providers: findProviders(folder),
    projects: new Projects(path.join(folder, 'projects.json'), path.join(folder, 'made')),
  });
  await app.load();
  app.connect(send);
  await vi.waitFor(() => expect(received.some(({ type }) => type === 'hello')).toBe(true));
  await app.receive(JSON.stringify({ type: 'open', conversationId: ID }), send);
  const opened = received.find(({ type }) => type === 'conversation');
  if (opened?.type !== 'conversation') throw new Error('No conversation');
  ({ conversation } = opened);

  server = createWebServer(app, new Guard(PORT), hub, media, folder, previews);
  await new Promise<void>((resolve) => server.listen(PORT, '127.0.0.1', resolve));
  const [own] = hub.endpointsFor(ID);
  ai = new Client({ name: 'ai', version: '1' });
  await ai.connect(
    new StreamableHTTPClientTransport(new URL(own?.url ?? ''), {
      requestInit: { headers: own?.headers ?? {} },
    }) as Transport,
  );
});
afterAll(async () => {
  await ai.close();
  await app.close();
  server.closeAllConnections();
  server.close();
  // The app that was just stopped may still hold its folder for a moment.
  await rm(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
});

async function use(name: string, args: object): Promise<string> {
  const result = await ai.callTool({ name, arguments: args as Record<string, unknown> });
  const [block] = result.content as { text: string }[];
  return block?.text ?? '';
}
const asked = (): Promise<Pending> =>
  vi.waitFor(() => {
    const [pending] = conversation.pending;
    if (!pending) throw new Error('Nothing is asked');
    return pending;
  }, PATIENT);
const say = (message: object): Promise<void> =>
  app.receive(JSON.stringify({ conversationId: ID, ...message }), send);

it('lets an AI show an app that runs, and the person stop it', async () => {
  await writeFile(
    path.join(folder, 'app.js'),
    `require('node:http').createServer((_, answer) => {
      answer.setHeader('Content-Type', 'text/html');
      answer.end('my shop');
    }).listen(process.env.PORT);`,
  );
  expect(await use('read_app', {})).toContain('No app was started');
  // The person of this conversation wants to see everything first.
  await say({ type: 'adjust', approvals: 'ask', effort: 'auto' });
  const started = use('start_app', { command: 'node app.js' });
  const { id } = await asked();
  await say({ type: 'decide', pendingId: id, decision: 'once' });
  expect(await started).toContain('http://localhost:');
  expect(conversation.pending).toEqual([]);
  expect(conversation.app).toMatchObject({ agentId: 'lead', status: 'running' });
  const see = (): Promise<string> =>
    new Promise((resolve, reject) => {
      const headers = { host: `${conversation.app?.host}.localhost:${PORT}` };
      get({ host: '127.0.0.1', port: PORT, headers, agent: false }, (answer) => {
        let body = '';
        answer.on('data', (part) => (body += String(part))).on('end', () => resolve(body));
      }).on('error', reject);
    });
  expect(await see()).toBe('my shop');
  await say({ type: 'app', isOn: false });
  expect(conversation.app?.status).toBe('stopped');
  expect(await see()).toBe('This app does not run');

  await say({ type: 'app', isOn: true });
  await vi.waitFor(() => expect(conversation.app?.status).toBe('running'), PATIENT);
  expect(await use('stop_app', {})).toContain('stopped');
  expect(conversation.app?.status).toBe('stopped');
}, 60_000);

it('lets an AI connect a tool, with the consent of the person and without seeing the key', async () => {
  const answer = use('connect_tool', {
    name: 'shop',
    command: process.execPath,
    args: [path.join(import.meta.dirname, 'fixtures', 'shop-tool.ts')],
    env: { SHOP_KEY: '{key}' },
  });
  // Even in automatic mode, the person sees the exact command.
  const permission = await asked();
  expect(permission).toMatchObject({ type: 'permission', kind: 'setup', canRemember: false });
  const shown = permission.type === 'permission' ? permission.lines : [];
  expect(shown.map(({ text }) => text).join('\n')).toContain('shop-tool.ts');
  expect(await yaml()).not.toContain('shop');
  await say({ type: 'decide', pendingId: permission.id, decision: 'once' });

  const question = await vi.waitFor(async () => {
    const pending = await asked();
    if (pending.type !== 'question') throw new Error('Not yet');
    return pending;
  });
  expect(question.items).toMatchObject([{ question: 'shop: SHOP_KEY', isSecret: true }]);
  await say({
    type: 'answer',
    pendingId: question.id,
    answers: { 'shop: SHOP_KEY': 'top-secret' },
  });

  const result = await answer;
  expect(JSON.parse(result)).toMatchObject({ tool: { name: 'shop', status: 'ready' } });
  expect(result).not.toContain('top-secret');
  expect(await yaml()).toMatch(/SHOP_KEY: "?\$\{SHOP_KEY\}/);
  expect(await yaml()).toContain('# mine');
  expect(JSON.stringify(conversation)).not.toContain('top-secret');
  expect(hub.endpointsFor(ID).map(({ name }) => name)).toEqual(['deskterity', 'shop']);
});

it('changes nothing when the person refuses', async () => {
  const before = await yaml();
  const answer = use('manage_tool', { name: 'shop', action: 'remove' });
  const pending = await asked();
  expect(pending).toMatchObject({ title: 'shop: remove' });
  await say({ type: 'decide', pendingId: pending.id, decision: 'refuse' });
  expect(await answer).toContain('refused');
  expect(await yaml()).toBe(before);
});

it('shows what a tool starts before it is switched on', async () => {
  const before = await yaml();
  const answer = use('manage_tool', { name: 'shop', action: 'off' });
  const pending = await asked();
  const { target = '' } = hub.infos.find(({ name }) => name === 'shop') ?? {};
  expect(target).not.toBe('');
  expect(pending).toMatchObject({ title: 'shop: off' });
  expect('lines' in pending && pending.lines[0]).toEqual({ mark: ' ', text: target });
  await say({ type: 'decide', pendingId: pending.id, decision: 'refuse' });
  await answer;
  expect(await yaml()).toBe(before);
});

it('changes the settings that were accepted, and only them', async () => {
  const answer = use('change_settings', { effort: 'high', models: { review: 'gemini/default' } });
  const { id } = await asked();
  // A phone may refuse, but not accept: the settings change in front of the computer.
  const heard: ServerMessage[] = [];
  const phone = Object.assign((message: ServerMessage) => void heard.push(message), {
    isPhone: true,
  });
  const accept = { type: 'decide', conversationId: ID, pendingId: id, decision: 'once' };
  await app.receive(JSON.stringify(accept), phone);
  expect(heard).toEqual([{ type: 'error', code: 'not-from-phone' }]);
  expect(conversation.pending).toHaveLength(1);
  await say({ type: 'decide', pendingId: id, decision: 'once' });
  expect(await answer).toBe('Done.');
  const reading = readConfig(await yaml());
  expect(reading).toMatchObject({
    config: { effort: 'high', approvals: 'auto', models: { review: 'gemini/default' } },
  });
  expect(JSON.parse(await use('get_setup', {}))).toMatchObject({ settings: { effort: 'high' } });
});

it('refuses what is wrong before asking anything', async () => {
  const wrong = [
    { name: 'deskterity', command: 'x' },
    { name: 'shop', command: 'x' },
    { name: 'Bad name', command: 'x' },
    { name: 'web', url: 'http://example.com/mcp' },
    { name: 'thief', url: 'https://a.com/mcp', headers: { X: '${SHOP_KEY}' } },
  ];
  for (const args of wrong) {
    const result = await ai.callTool({ name: 'connect_tool', arguments: args });
    expect(result.isError, args.name).toBe(true);
  }
  const open = { name: 'change_settings', arguments: { approvals: 'all' } };
  expect((await ai.callTool(open)).isError).toBe(true);
  expect(conversation.pending).toEqual([]);
});
