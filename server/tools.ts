import {
  UnauthorizedError,
  type OAuthClientProvider,
} from '@modelcontextprotocol/sdk/client/auth.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import {
  getDefaultEnvironment,
  StdioClientTransport,
} from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import {
  CallToolRequestSchema,
  CallToolResultSchema,
  ListToolsRequestSchema,
  ToolListChangedNotificationSchema,
  type CallToolRequest,
  type CallToolResult,
  type ServerNotification,
  type Tool as McpTool,
} from '@modelcontextprotocol/sdk/types.js';
import { createHmac, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { setTimeout } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { OWN_TOOL, type Tool } from '../shared/config.ts';
import type { ToolInfo, ToolStatus } from '../shared/protocol.ts';
import { CLIENT } from './client.ts';
import type { Endpoint } from './driver.ts';
import type { MediaStore } from './media.ts';
import { isSameSecret } from './guard.ts';
import type { Vault } from './vault.ts';

/** The first start may download the tool. */
const START_MS = 120_000;
/** Making a video takes minutes. */
export const CALL_MS = 15 * 60_000;

/** No memory between requests: the tools themselves keep it. */
async function serveOnce(
  server: Pick<Server, 'connect' | 'close'>,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const transport = new StreamableHTTPServerTransport({});
  response.on('close', () => void server.close());
  await server.connect(transport as Transport);
  await transport.handleRequest(request, response);
}

type LoginTransport = StreamableHTTPClientTransport | SSEClientTransport;

/** One tool, connected once for all the AIs. */
class Connection {
  readonly name: string;
  readonly tool: Tool;
  readonly state = randomBytes(32).toString('base64url');
  status: ToolStatus = 'off';
  tools: McpTool[] = [];
  private client: Client | null = null;
  private waitingForLogin: LoginTransport | null = null;
  private problem: string | null = null;
  private loginUrl: string | null = null;
  private complaint = '';
  private readonly vault: Vault;
  private readonly media: MediaStore;
  private readonly callback: string;
  private readonly onChange: () => void;

  constructor(
    name: string,
    tool: Tool,
    vault: Vault,
    media: MediaStore,
    callback: string,
    onChange: () => void,
  ) {
    this.name = name;
    this.tool = tool;
    this.vault = vault;
    this.media = media;
    this.callback = callback;
    this.onChange = onChange;
  }

  get info(): ToolInfo {
    const { command, args = [], url } = this.tool;
    return {
      name: this.name,
      target: url ?? [command, ...args].join(' '),
      status: this.status,
      tools: this.tools.map(({ name, title }) => title ?? name),
      problem: this.problem,
      loginUrl: this.loginUrl,
    };
  }

  async open(): Promise<void> {
    await this.close();
    this.become('connecting');
    const client = new Client(CLIENT);
    this.client = client;
    this.complaint = '';
    let transport: Transport | undefined;
    try {
      transport = this.createTransport();
      client.onclose = () => {
        if (this.client === client && this.status === 'ready') {
          this.fail(this.complaint || 'The tool stopped.');
        }
      };
      client.setNotificationHandler(ToolListChangedNotificationSchema, () =>
        this.listTools(client),
      );
      await client.connect(transport, { timeout: START_MS });
      await this.listTools(client);
    } catch (error) {
      if (this.client !== client) return;
      if (error instanceof UnauthorizedError && this.loginUrl !== null) {
        this.waitingForLogin = transport as LoginTransport;
        this.become('login');
        return;
      }
      await client.close().catch(() => undefined);
      const { message, cause } = error instanceof Error ? error : new Error(String(error));
      const reason = cause instanceof Error ? `${message}: ${cause.message}` : message;
      this.fail([reason, this.complaint].filter(Boolean).join('\n'));
    }
  }

  /** The person signed in on the website of the tool, which sent this code. */
  async finishLogin(code: string): Promise<void> {
    if (!this.waitingForLogin) throw new Error('No login is expected.');
    await this.waitingForLogin.finishAuth(code);
    await this.open();
  }

  async close(): Promise<void> {
    const { client } = this;
    this.client = null;
    this.waitingForLogin = null;
    this.loginUrl = null;
    this.problem = null;
    this.tools = [];
    this.status = 'off';
    await client?.close().catch(() => undefined);
  }

  /** Lends the tool to an AI, for one request. */
  async lend(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const { client } = this;
    if (!client || this.status !== 'ready') {
      response.writeHead(503).end();
      return;
    }
    const instructions = client.getInstructions();
    const server = new Server(
      { name: this.name, version: client.getServerVersion()?.version ?? '0' },
      { capabilities: { tools: {} }, ...(instructions === undefined ? {} : { instructions }) },
    );
    server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: this.tools }));
    server.setRequestHandler(CallToolRequestSchema, ({ params }, { signal, sendNotification }) =>
      this.call(client, params, signal, sendNotification),
    );
    await serveOnce(server, request, response);
  }

  private async call(
    client: Client,
    { name, arguments: args, _meta }: CallToolRequest['params'],
    signal: AbortSignal,
    notify: (notification: ServerNotification) => Promise<void>,
  ): Promise<CallToolResult> {
    const progressToken = _meta?.progressToken;
    try {
      const result = await client.request(
        { method: 'tools/call', params: { name, arguments: args } },
        CallToolResultSchema,
        {
          signal,
          timeout: CALL_MS,
          onprogress: (progress) => {
            if (progressToken === undefined) return;
            const params = { ...progress, progressToken };
            notify({ method: 'notifications/progress', params }).catch(() => undefined);
          },
        },
      );
      return result.isError ? result : await this.media.keepResult(result);
    } catch (error) {
      if (error instanceof UnauthorizedError) void this.open();
      const text = error instanceof Error ? error.message : String(error);
      return { isError: true, content: [{ type: 'text', text }] };
    }
  }

  private createTransport(): Transport {
    const { command, args = [], env, url, headers } = this.tool;
    if (url !== undefined) {
      const options = {
        authProvider: this.createLogin(url),
        requestInit: { headers: this.vault.reveal(headers) },
      };
      // The older form of the protocol, still used by some services.
      const isOld = new URL(url).pathname.endsWith('/sse');
      const Kind = isOld ? SSEClientTransport : StreamableHTTPClientTransport;
      return new Kind(new URL(url), options) as Transport;
    }
    const transport = new StdioClientTransport({
      command: command ?? '',
      args,
      env: { ...getDefaultEnvironment(), ...this.vault.reveal(env) },
      stderr: 'pipe',
    });
    transport.stderr?.on('data', (data) => {
      this.complaint = `${this.complaint}${String(data)}`.slice(-600).trim();
    });
    return transport;
  }

  private createLogin(url: string): OAuthClientProvider {
    const { vault, callback, state } = this;
    let verifier = '';
    return {
      redirectUrl: callback,
      clientMetadata: {
        client_name: CLIENT.title,
        redirect_uris: [callback],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      },
      state: () => state,
      clientInformation: () => vault.login(url).client,
      saveClientInformation: (client) => vault.changeLogin(url, { client }),
      tokens: () => vault.login(url).tokens,
      saveTokens: (tokens) => vault.changeLogin(url, { tokens }),
      // The page shows a link: no window opens by itself.
      redirectToAuthorization: ({ protocol, href }) => {
        if (protocol !== 'https:' && protocol !== 'http:') throw new Error('Unsafe login address.');
        this.loginUrl = href;
      },
      saveCodeVerifier: (value) => {
        verifier = value;
      },
      codeVerifier: () => verifier,
      invalidateCredentials: (scope) => {
        if (scope === 'all' || scope === 'client') vault.forgetLogin(url);
        else if (scope === 'tokens') vault.changeLogin(url, { tokens: undefined });
      },
    };
  }

  private async listTools(client: Client): Promise<void> {
    const tools: McpTool[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools(cursor === undefined ? {} : { cursor });
      tools.push(...page.tools);
      cursor = page.nextCursor;
    } while (cursor !== undefined);
    if (this.client !== client) return;
    this.tools = tools;
    this.become('ready');
  }

  private fail(problem: string): void {
    this.problem = problem.slice(0, 1000);
    this.become('failed');
  }

  private become(status: ToolStatus): void {
    this.status = status;
    this.onChange();
  }
}

/** Says in which conversation the AI works. */
const CONVERSATION = 'deskterity-conversation';
const WAIT_MS = 90_000;

/** Connects the tools of the configuration, and lends them to the AIs. */
export class ToolHub {
  /** Nobody outside knows it: each desk receives its own key, that opens nothing else. */
  private readonly secret = randomBytes(32);
  private readonly connections = new Map<string, Connection>();
  private readonly vault: Vault;
  private readonly media: MediaStore;
  private readonly base: string;
  /** The tool of Deskterity itself, for one conversation. */
  createSetup: (owner: string) => Pick<Server, 'connect' | 'close'> | null = () => null;
  onChange: () => void = () => undefined;

  constructor(vault: Vault, media: MediaStore, port: number) {
    this.vault = vault;
    this.media = media;
    this.base = `http://127.0.0.1:${port}`;
  }

  private headerFor(desk: string): string {
    return `Bearer ${createHmac('sha256', this.secret).update(desk).digest('base64url')}`;
  }

  get infos(): ToolInfo[] {
    return [...this.connections.values()].map(({ info }) => info);
  }

  /** The tool of Deskterity, for the lead ("id") or a teammate ("id/task"). */
  ownEndpoint(owner: string): Endpoint {
    return {
      name: OWN_TOOL,
      url: `${this.base}/mcp/${OWN_TOOL}`,
      headers: { Authorization: this.headerFor(`own/${owner}`), [CONVERSATION]: owner },
      asksItself: true,
      size: 1,
    };
  }

  /** The tools that are ready, and the one of Deskterity itself. */
  endpointsFor(conversationId: string): Endpoint[] {
    const headers = { Authorization: this.headerFor('tools') };
    const ready = [...this.connections.values()].filter(({ status }) => status === 'ready');
    return [
      this.ownEndpoint(conversationId),
      ...ready.map(({ name, tools }) => ({
        name,
        url: `${this.base}/mcp/${name}`,
        headers,
        size: tools.length,
      })),
    ];
  }

  /** The state of a tool once it is connected, or not. */
  async outcome(name: string): Promise<ToolInfo | null> {
    const end = Date.now() + WAIT_MS;
    const isStarting = (): boolean => {
      const connection = this.connections.get(name);
      if (!connection || connection.tool.enabled === false) return false;
      return connection.status === 'connecting' || connection.status === 'off';
    };
    while (isStarting() && Date.now() < end) {
      await setTimeout(200);
    }
    return this.connections.get(name)?.info ?? null;
  }

  /** Starts what is new, stops what is gone, and leaves the rest alone. */
  apply(tools: Record<string, Tool>): void {
    for (const [name, connection] of this.connections) {
      if (isDeepStrictEqual(connection.tool, tools[name])) continue;
      this.connections.delete(name);
      void connection.close();
    }
    for (const [name, tool] of Object.entries(tools)) {
      if (this.connections.has(name)) continue;
      const callback = `${this.base}/oauth/callback`;
      const connection = new Connection(name, tool, this.vault, this.media, callback, () =>
        this.onChange(),
      );
      this.connections.set(name, connection);
      if (tool.enabled !== false) void connection.open();
    }
    this.onChange();
  }

  retry(name: string): void {
    const connection = this.connections.get(name);
    if (connection && connection.tool.enabled !== false) void connection.open();
  }

  /** The state is a secret that only the login page of the tool received. */
  async finishLogin(state: string, code: string): Promise<void> {
    const connection = [...this.connections.values()].find((one) => isSameSecret(one.state, state));
    if (!connection) throw new Error('Unknown login.');
    await connection.finishLogin(code);
  }

  async handle(name: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
    const owner = String(request.headers[CONVERSATION] ?? '');
    const wanted = this.headerFor(name === OWN_TOOL ? `own/${owner}` : 'tools');
    // Web pages always send their origin, and AIs never do.
    const isAllowed =
      request.headers.origin === undefined &&
      isSameSecret(request.headers.authorization ?? '', wanted);
    if (!isAllowed) return void response.writeHead(403).end();
    if (request.method !== 'POST') return void response.writeHead(405).end();
    if (name === OWN_TOOL) {
      const setup = this.createSetup(owner);
      return setup ? serveOnce(setup, request, response) : void response.writeHead(404).end();
    }
    const connection = this.connections.get(name);
    if (!connection) return void response.writeHead(404).end();
    await connection.lend(request, response);
  }

  async close(): Promise<void> {
    await Promise.all([...this.connections.values()].map((connection) => connection.close()));
    await this.vault.saved();
  }
}
