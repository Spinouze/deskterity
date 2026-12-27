import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { App } from '../server/app.ts';
import { Guard } from '../server/guard.ts';
import { MediaStore } from '../server/media.ts';
import { SettingsFile, writeConfig } from '../server/settings.ts';
import { readTools } from '../server/tool-text.ts';
import { ToolHub } from '../server/tools.ts';
import { Vault } from '../server/vault.ts';
import { Previews } from '../server/preview.ts';
import { createWebServer } from '../server/web.ts';
import { suggestConfig, type Tool } from '../shared/config.ts';

const PORT = 43918;
const BASE = `http://127.0.0.1:${PORT}`;
const SHOP: Tool = {
  command: process.execPath,
  args: [path.join(import.meta.dirname, 'fixtures', 'shop-tool.ts')],
};
let folder: string;
let vault: Vault;
let hub: ToolHub;
let server: Server;
let service: Server;
let serviceUrl: string;

const statusOf = (name: string): string | undefined =>
  hub.infos.find((tool) => tool.name === name)?.status;
const until = (name: string, status: string): Promise<void> =>
  vi.waitFor(() => expect(statusOf(name)).toBe(status), { timeout: 8000, interval: 30 });

async function use(name: string): Promise<Client> {
  const endpoint = hub.endpointsFor('c').find((one) => one.name === name);
  if (!endpoint) throw new Error('Not ready');
  const client = new Client({ name: 'ai', version: '1' });
  const { url, headers } = endpoint;
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }) as Transport,
  );
  return client;
}

/** An online service that asks to sign in, reduced to what a login needs. */
function createService(): Server {
  return createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', serviceUrl);
    const json = (status: number, body: object, headers = {}): void => {
      response.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      response.end(JSON.stringify(body));
    };
    if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) {
      return json(200, { resource: `${serviceUrl}/mcp`, authorization_servers: [serviceUrl] });
    }
    if (url.pathname.startsWith('/.well-known/')) {
      return json(200, {
        issuer: serviceUrl,
        authorization_endpoint: `${serviceUrl}/login`,
        token_endpoint: `${serviceUrl}/token`,
        registration_endpoint: `${serviceUrl}/register`,
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
      });
    }
    if (url.pathname === '/register') {
      return json(201, { client_id: 'me', redirect_uris: [`${BASE}/oauth/callback`] });
    }
    if (url.pathname === '/token') {
      let body = '';
      for await (const part of request) body += String(part);
      const isRight = body.includes('code=right') && body.includes('code_verifier=');
      return isRight
        ? json(200, { access_token: 'pass', token_type: 'Bearer' })
        : json(400, { error: 'invalid_grant' });
    }
    if (request.headers.authorization !== 'Bearer pass') {
      const metadata = `${serviceUrl}/.well-known/oauth-protected-resource/mcp`;
      return json(401, {}, { 'WWW-Authenticate': `Bearer resource_metadata="${metadata}"` });
    }
    const mcp = new McpServer({ name: 'online', version: '1' });
    mcp.registerTool('draw', {}, () => ({ content: [{ type: 'text', text: 'drawn' }] }));
    const transport = new StreamableHTTPServerTransport({});
    await mcp.connect(transport as Transport);
    await transport.handleRequest(request, response);
  });
}

beforeAll(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'deskterity-'));
  service = createService();
  await new Promise<void>((resolve) => service.listen(0, '127.0.0.1', resolve));
  serviceUrl = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
  vault = new Vault(path.join(folder, 'accounts.json'));
  const media = new MediaStore(path.join(folder, 'media'));
  hub = new ToolHub(vault, media, PORT);
  server = createWebServer({} as App, new Guard(PORT), hub, media, folder, new Previews('test'));
  await new Promise<void>((resolve) => server.listen(PORT, '127.0.0.1', resolve));
});
afterAll(async () => {
  await hub.close();
  for (const one of [server, service]) {
    one.closeAllConnections();
    one.close();
  }
  await rm(folder, { recursive: true, force: true });
});

describe('text of a tool', () => {
  it('understands addresses, commands and blocks of settings', () => {
    expect(readTools('https://mcp.notes.com/mcp', '')).toEqual({
      notes: { url: 'https://mcp.notes.com/mcp' },
    });
    expect(readTools('npx -y @acme/mcp-server-notes@latest "C:\\My files"', '')).toEqual({
      notes: { command: 'npx', args: ['-y', '@acme/mcp-server-notes@latest', 'C:\\My files'] },
    });
    const block = '{ "mcpServers": { "My Notes": { "command": "uvx", "args": ["notes"] } } }';
    expect(readTools(block, '')).toEqual({ 'my-notes': { command: 'uvx', args: ['notes'] } });
    expect(readTools(block, 'Other name')).toHaveProperty('other-name');
    expect(readTools('notes:\n  serverUrl: https://a.com/mcp', '')).toEqual({
      notes: { url: 'https://a.com/mcp' },
    });
  });

  it.each(['', 'http://a.com/mcp', '{ "mcpServers": {} }', 'hello\nyou', '{"a": {"b": 1}}'])(
    'refuses what is not a tool: %s',
    (text) => {
      expect(() => readTools(text, '')).toThrow();
    },
  );
});

describe('keys', () => {
  it('stay out of the configuration', async () => {
    const tool = vault.hide('art', {
      url: 'https://a.com/mcp',
      headers: { Authorization: 'Bearer abc' },
      env: { ART_KEY: 'xyz', OTHER: '${HOME_MADE}' },
    });
    expect(tool.headers).toEqual({ Authorization: 'Bearer ${ART_AUTHORIZATION}' });
    expect(tool.env).toEqual({ ART_KEY: '${ART_KEY}', OTHER: '${HOME_MADE}' });
    expect(vault.reveal(tool.headers)).toEqual({ Authorization: 'Bearer abc' });
    expect(() => vault.reveal(tool.env)).toThrow('HOME_MADE');

    await vault.saved();
    const again = new Vault(path.join(folder, 'accounts.json'));
    await again.load();
    expect(again.reveal({ key: '${ART_KEY}' })).toEqual({ key: 'xyz' });
  });

  it('of two tools do not mix', () => {
    vault.hide('one', { command: 'a', env: { SAME: '1' } });
    const two = vault.hide('two', { command: 'b', env: { SAME: '2' } });
    expect(two.env).toEqual({ SAME: '${TWO_SAME}' });
    expect(vault.reveal(two.env)).toEqual({ SAME: '2' });
  });
});

describe('settings with tools', () => {
  it('leaves the tools of an imported text off, and keeps comments', async () => {
    const settings = new SettingsFile(path.join(folder, 'config.yaml'));
    const yaml = `${writeConfig({ ...suggestConfig([]), tools: { shop: SHOP } })}# mine\n`;
    const state = await settings.import(yaml);
    expect(state.config?.tools.shop?.enabled).toBe(false);
    expect(state.yaml).toContain('# mine');

    await settings.edit((document) => document.setIn(['tools', 'shop', 'enabled'], true));
    const same = await settings.import(yaml);
    expect(same.config?.tools.shop?.enabled).toBeUndefined();

    // The page of the settings cannot add a tool.
    const configured = await settings.configure({
      ...suggestConfig([]),
      tools: { bad: { command: 'x' } },
    });
    expect(Object.keys(configured.config?.tools ?? {})).toEqual(['shop']);
    expect((await settings.import(yaml.replace('command:', 'comand:'))).problem).not.toBeNull();
  });
});

describe('tools', () => {
  it('lends a program to the AIs, and to nobody else', async () => {
    hub.apply({ shop: { ...SHOP, env: { SHOP_KEY: 'k' } }, off: { ...SHOP, enabled: false } });
    await until('shop', 'ready');
    expect(statusOf('off')).toBe('off');
    expect(hub.endpointsFor('c').map(({ name }) => name)).toEqual(['deskterity', 'shop']);

    const client = await use('shop');
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name)).toEqual(['get_price', 'order', 'take_photo']);
    expect(tools[0]?.annotations?.readOnlyHint).toBe(true);
    const result = await client.callTool({ name: 'get_price', arguments: { product: 'Tea' } });
    expect(result.content).toEqual([{ type: 'text', text: 'Tea: 42 euros, member price' }]);
    await client.close();

    const { url, headers } = hub.endpointsFor('c')[1] ?? { url: '', headers: {} };
    const post = async (extra: Record<string, string>): Promise<number> =>
      (await fetch(url, { method: 'POST', body: '{}', headers: extra })).status;
    expect(await post({})).toBe(403);
    expect(await post({ Authorization: 'Bearer wrong' })).toBe(403);
    expect(await post({ ...headers, Origin: 'https://evil.example' })).toBe(403);
    // The key of a tool, or of another conversation, does not open the one of Deskterity.
    const own = hub.ownEndpoint('c');
    const keyOf = (one: Record<string, string> = {}): string => one.Authorization ?? '';
    const knock = async (key: string, owner: string): Promise<number> => {
      const wanted = { Authorization: key, 'deskterity-conversation': owner };
      return (await fetch(own.url, { method: 'POST', body: '{}', headers: wanted })).status;
    };
    expect(await knock(keyOf(own.headers), 'c')).not.toBe(403);
    expect(await knock(keyOf(own.headers), 'd')).toBe(403);
    expect(await knock(keyOf(headers), 'c')).toBe(403);
  });

  it('says why a tool does not start', async () => {
    hub.apply({ broken: { command: 'a-program-that-does-not-exist' } });
    await until('broken', 'failed');
    expect(hub.infos[0]?.problem).toContain('a-program-that-does-not-exist');
    expect(statusOf('shop')).toBeUndefined();
  });

  it('lets the person sign in to a service, once for all the AIs', async () => {
    const tool = { url: `${serviceUrl}/mcp` };
    hub.apply({ online: tool });
    await until('online', 'login');
    const login = new URL(hub.infos[0]?.loginUrl ?? '');
    expect(login.pathname).toBe('/login');
    const state = login.searchParams.get('state') ?? '';

    const comeBack = async (query: string): Promise<number> =>
      (await fetch(`${BASE}/oauth/callback?${query}`)).status;
    expect(await comeBack('state=guess&code=right')).toBe(400);
    expect(statusOf('online')).toBe('login');
    expect(await comeBack(`state=${state}&code=right`)).toBe(200);
    await until('online', 'ready');

    const client = await use('online');
    expect((await client.callTool({ name: 'draw' })).content).toMatchObject([{ text: 'drawn' }]);
    await client.close();

    // The login is kept for the next start.
    hub.apply({});
    hub.apply({ online: tool });
    await until('online', 'ready');
    await vault.saved();
    expect(await readFile(path.join(folder, 'accounts.json'), 'utf8')).toContain('pass');
  });
});
