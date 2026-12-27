import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { readingCommand } from './reading.ts';

type Json = Record<string, unknown>;
const isJson = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const listOf = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isJson) : []);

/** What only leads open models astray, and images that few of them can see. */
const UNUSED = [
  'message_user',
  'view_image',
  'list_mcp_resources',
  'list_mcp_resource_templates',
  'read_mcp_resource',
];

/** The result of a tool as plain text, which every server accepts. */
const toText = (output: unknown): unknown =>
  Array.isArray(output)
    ? listOf(output)
        .map(({ text }) => (typeof text === 'string' ? text : '[an image that you cannot see]'))
        .join('\n')
    : output;

const text = { type: 'string' };
const path = { type: 'string', description: 'Path of the file, relative to the project folder.' };
const fileTool = (name: string, description: string, properties: Json): Json => ({
  type: 'function',
  name,
  description,
  strict: false,
  parameters: { type: 'object', properties, required: Object.keys(properties) },
});
/** Open models know such tools well. The patches of Codex, much less. */
const FILE_TOOLS = [
  fileTool('read_file', 'Reads a file.', { path }),
  fileTool('write_file', 'Creates a file, or replaces all of its content.', {
    path,
    content: text,
  }),
  fileTool(
    'edit_file',
    'Replaces some lines of a file. Read the file first. Lines missing from new_lines are deleted.',
    {
      path,
      old_lines: { ...text, description: 'The complete lines to replace, exactly as in the file.' },
      new_lines: { ...text, description: 'The complete lines to put there. Empty to delete.' },
    },
  ),
];

const marked = (mark: string, value: unknown): string[] =>
  value === ''
    ? []
    : String(value)
        .replace(/\r?\n$/, '')
        .split(/\r?\n/)
        .map((line) => mark + line);

/** The same change as a patch, that Codex shows to the person before it applies it. */
function toPatch(name: string, { path: file, content, old_lines, new_lines }: Json): string {
  const target = String(file).replace(/[\r\n]/g, ' ');
  const change =
    name === 'write_file'
      ? [`*** Add File: ${target}`, ...marked('+', content ?? '')]
      : [
          `*** Update File: ${target}`,
          '@@',
          ...marked('-', old_lines ?? ''),
          ...marked('+', new_lines ?? ''),
        ];
  return ["apply_patch <<'EOF'", '*** Begin Patch', ...change, '*** End Patch', 'EOF'].join('\n');
}

/** One command that only reads, without anything that could start another. */
const ONLY_READS =
  /^(?:Get-Content|Get-ChildItem|Select-String|cat|type|ls|dir|rg|git (?:status|log))\b[^;|&<>`$(){}\r\n]*$/i;

/** The calls that were changed for Codex, as the model wrote them. */
export type Originals = Map<string, { name: unknown; arguments: unknown }>;
const MAX_ORIGINALS = 2000;
const CHANGED = ['read_file', 'write_file', 'edit_file', 'exec_command'];
const READ_TOKENS = 12_000;

/**
 * Codex puts the tools in named groups, that the local servers do not know.
 * They get a plain list, where the name of the group comes first.
 */
export class ToolNames {
  private readonly groups = new Map<string, { namespace: string; name: string }>();

  private readonly originals: Originals;

  constructor(originals: Originals = new Map()) {
    this.originals = originals;
  }

  private toCodex(item: Json): Json {
    const { name } = item;
    if (!CHANGED.includes(String(name))) return item;
    let input: unknown;
    try {
      input = JSON.parse(String(item.arguments));
    } catch {
      return item; // Codex answers that the call is wrong, and the model tries again.
    }
    if (!isJson(input)) return item;
    if (name === 'exec_command') {
      // Kept in the sandbox, which can read: the person is not disturbed for nothing.
      if (!ONLY_READS.test(String(input.cmd).trim())) return item;
      const { sandbox_permissions: _, justification: _why, prefix_rule: _rule, ...rest } = input;
      return { ...item, arguments: JSON.stringify(rest) };
    }
    if (typeof input.path !== 'string') return item;
    this.originals.set(String(item.call_id), { name, arguments: item.arguments });
    const [oldest] = this.originals.keys();
    if (this.originals.size > MAX_ORIGINALS && oldest !== undefined) this.originals.delete(oldest);
    const command =
      name === 'read_file'
        ? { cmd: readingCommand(input.path), max_output_tokens: READ_TOKENS }
        : { cmd: toPatch(String(name), input) };
    return { ...item, name: 'exec_command', arguments: JSON.stringify(command) };
  }

  private join(namespace: string, name: string): string {
    const full = `${namespace}__${name}`;
    this.groups.set(full, { namespace, name });
    return full;
  }

  flatten(request: Json): Json {
    const tools = listOf(request.tools).flatMap((tool) => {
      if (UNUSED.includes(String(tool.name))) return [];
      if (tool.type !== 'namespace') return [tool];
      return listOf(tool.tools).map((one) => ({
        ...one,
        name: this.join(String(tool.name), String(one.name)),
      }));
    });
    const input = Array.isArray(request.input)
      ? request.input.map((item: unknown) => {
          if (!isJson(item)) return item;
          if (item.type === 'function_call_output') return { ...item, output: toText(item.output) };
          if (typeof item.namespace !== 'string') {
            // The model must find what it wrote, not a patch that it never saw.
            const original =
              item.type === 'function_call' && this.originals.get(String(item.call_id));
            return original ? { ...item, ...original } : item;
          }
          const { namespace, ...rest } = item;
          return { ...rest, name: this.join(namespace, String(item.name)) };
        })
      : request.input;
    return { ...request, tools: [...tools, ...FILE_TOOLS], input };
  }

  /** For a model without tools: servers refuse a request that offers some. */
  static withoutTools(request: Json): Json {
    const { tools: _, tool_choice: _choice, parallel_tool_calls: _parallel, ...rest } = request;
    const input = Array.isArray(rest.input)
      ? rest.input.filter((item) => !isJson(item) || !String(item.type).startsWith('function_call'))
      : rest.input;
    return { ...rest, input };
  }

  /** Puts the calls of the model back in their groups. */
  restore(event: unknown): unknown {
    if (!isJson(event)) return event;
    const call = (item: unknown): unknown => {
      if (!isJson(item) || item.type !== 'function_call') return item;
      return { ...this.toCodex(item), ...this.groups.get(String(item.name)) };
    };
    const { item, response } = event;
    return {
      ...event,
      ...(item === undefined ? {} : { item: call(item) }),
      ...(isJson(response) && Array.isArray(response.output)
        ? { response: { ...response, output: response.output.map(call) } }
        : {}),
    };
  }

  restoreLine(line: string): string {
    if (!line.startsWith('data:')) return line;
    try {
      return `data: ${JSON.stringify(this.restore(JSON.parse(line.slice(5))))}`;
    } catch {
      return line; // Some servers end with a word that is not JSON.
    }
  }
}

async function readBody(request: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part as Buffer);
  return Buffer.concat(parts).toString('utf8');
}

/** Stands between Codex and the servers of local AIs, on this computer only. */
export class Translator {
  private readonly targets: Partial<Record<string, string>>;
  /** Without it, any web page could use the local AI through this address. */
  private readonly key = randomBytes(24).toString('hex');
  private readonly originals: Originals = new Map();
  private server: Promise<Server> | null = null;

  constructor(targets: Partial<Record<string, string>>) {
    this.targets = targets;
  }

  async address(target: string, onlyTalks = false): Promise<string> {
    this.server ??= new Promise((resolve, reject) => {
      const server = createServer((request, response) => {
        this.answer(request, response).catch((error: unknown) => {
          if (response.headersSent) return void response.destroy();
          const message = error instanceof Error ? error.message : String(error);
          response.writeHead(502, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ error: { message } }));
        });
      });
      server.on('error', reject);
      // A closed app must not wait for it.
      server.listen(0, '127.0.0.1', () => resolve(server.unref()));
    });
    const { port } = (await this.server).address() as AddressInfo;
    return `http://127.0.0.1:${port}/${this.key}/${target}/${onlyTalks ? 'talk/' : ''}v1`;
  }

  async close(): Promise<void> {
    const server = await this.server;
    server?.closeAllConnections();
    server?.close();
  }

  private async answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const [, key, target = '', ...rest] = (request.url ?? '').split('/');
    const url = this.targets[target];
    const onlyTalks = rest[0] === 'talk';
    const page = rest.slice(onlyTalks ? 1 : 0).join('/');
    if (key !== this.key || url === undefined || page !== 'v1/responses') {
      response.writeHead(404).end();
      return;
    }
    const names = new ToolNames(this.originals);
    const body: unknown = JSON.parse(await readBody(request));
    const translate = onlyTalks ? ToolNames.withoutTools : (one: Json) => names.flatten(one);
    const stop = new AbortController();
    // Stopping the agent also stops the model, which would keep the card busy.
    response.on('close', () => stop.abort());
    const answer = await fetch(`${url}/v1/responses`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(isJson(body) ? translate(body) : body),
      signal: stop.signal,
    });
    response.writeHead(answer.status, {
      'content-type': answer.headers.get('content-type') ?? 'application/json',
    });
    if (!answer.ok || !answer.body) {
      response.end(await answer.text());
      return;
    }
    const decoder = new TextDecoder();
    let left = '';
    for await (const chunk of Readable.fromWeb(answer.body as never)) {
      const lines = (left + decoder.decode(chunk as Uint8Array, { stream: true })).split('\n');
      left = lines.pop() ?? '';
      if (lines.length > 0) response.write(lines.map((l) => `${names.restoreLine(l)}\n`).join(''));
    }
    response.end(names.restoreLine(left));
  }
}
