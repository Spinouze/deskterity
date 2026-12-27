import { parse } from 'yaml';
import { z } from 'zod';
import { toolSchema, type Tool } from '../shared/config.ts';

const settings = z.looseObject({
  command: z.string().optional(),
  args: z.array(z.coerce.string()).optional(),
  env: z.record(z.string(), z.coerce.string()).optional(),
  url: z.string().optional(),
  serverUrl: z.string().optional(),
  httpUrl: z.string().optional(),
  headers: z.record(z.string(), z.string()).optional(),
});
const block = z.looseObject({
  mcpServers: z.record(z.string(), settings).optional(),
  servers: z.record(z.string(), settings).optional(),
});

const COMMON_WORDS = /^(mcp|www|api|server|latest|stdio|http)$/;

export const toToolName = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);

/** "@acme/mcp-server-notes@latest" and "https://mcp.notes.com/mcp" are both "notes". */
function guessName(text: string): string {
  const words = toToolName(text)
    .split('-')
    .filter((word) => word && !COMMON_WORDS.test(word));
  return words.join('-') || 'tool';
}

function nameFromUrl(url: string): string {
  const { hostname } = new URL(url);
  const labels = hostname.split('.');
  return guessName(labels.length > 1 ? labels.slice(0, -1).join('-') : hostname);
}

function nameFromCommand([command = '', ...args]: string[]): string {
  const program = args.find((arg) => !arg.startsWith('-')) ?? command;
  const file = program.split(/[\\/]/).at(-1) ?? program;
  return guessName(file.replace(/(?<=.)@.*$/, '').replace(/\.\w+$/, ''));
}

/** Splits a command as a terminal does. Backslashes stay: they are Windows paths. */
const splitCommand = (text: string): string[] =>
  [...text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map(([, a, b, c]) => a ?? b ?? c ?? '');

function toTool({
  command,
  args,
  env,
  url,
  serverUrl,
  httpUrl,
  headers,
}: z.infer<typeof settings>) {
  const address = url ?? serverUrl ?? httpUrl;
  return toolSchema.parse(
    address === undefined ? { command, args, env } : { url: address, headers },
  );
}

/**
 * Understands what the pages of the tools give to copy: an address, a command,
 * or a block of settings in JSON or YAML. Throws when it is none of them.
 */
export function readTools(text: string, givenName: string): Record<string, Tool> {
  const trimmed = text.trim();
  const named = (guess: () => string, tool: Tool): Record<string, Tool> => ({
    [toToolName(givenName) || guess()]: tool,
  });
  if (/^https?:\/\/\S+$/i.test(trimmed)) {
    return named(() => nameFromUrl(trimmed), toTool({ url: trimmed }));
  }

  let value: unknown = null;
  try {
    value = parse(trimmed);
  } catch {
    // Not a block of settings: a command, then.
  }
  if (typeof value !== 'object' || value === null) {
    if (!trimmed || trimmed.includes('\n')) throw new Error('This is not a tool.');
    const [command, ...args] = splitCommand(trimmed);
    return named(() => nameFromCommand([command ?? '', ...args]), toTool({ command, args }));
  }

  const one = settings.safeParse(value).data;
  if (one && (one.command ?? one.url ?? one.serverUrl ?? one.httpUrl) !== undefined) {
    const guess = (): string =>
      one.command ? nameFromCommand([one.command, ...(one.args ?? [])]) : 'tool';
    return named(guess, toTool(one));
  }
  const { mcpServers, servers } = block.parse(value);
  const all = Object.entries(mcpServers ?? servers ?? z.record(z.string(), settings).parse(value));
  if (all.length === 0) throw new Error('This is not a tool.');
  return Object.fromEntries(
    all.map(([name, tool]) => [
      (all.length === 1 && toToolName(givenName)) || toToolName(name) || 'tool',
      toTool(tool),
    ]),
  );
}
