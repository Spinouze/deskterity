import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { createReadStream } from 'node:fs';
import { open, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { ClaudeReader } from './drivers/claude.ts';
import type { Replay } from './imports.ts';
import { ownWords } from './old-words.ts';

const NEW_LINE = 10;
/** Enough to know what a line is about. */
const HEAD = 4096;
/** A result with pictures: only its end matters, and reading it all would take minutes. */
const LONG = 200_000;
/** The end of a file, where the last hour is. */
const TAIL = 1 << 18;
/** What cannot be a message any more. */
const TOO_LONG = 60_000_000;

export const claudeHome = (): string =>
  path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude'), 'projects');

/** The file of a conversation. Its folder has the name of the project where it began. */
export async function findClaudeFile(id: string, root = claudeHome()): Promise<string | null> {
  if (!z.uuid().safeParse(id).success) return null;
  for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory()) continue;
    const place = path.join(root, entry.name);
    const names: string[] = await readdir(place).catch(() => []);
    if (names.includes(`${id}.jsonl`)) return path.join(place, `${id}.jsonl`);
  }
  return null;
}

/** Reads a file line by line. Some hold more than a gigabyte: they never fit in one text. */
async function* linesOf(file: string): AsyncGenerator<Buffer> {
  let parts: Buffer[] = [];
  let length = 0;
  for await (const chunk of createReadStream(file, { highWaterMark: 1 << 20 })) {
    const bytes = chunk as Buffer;
    let from = 0;
    for (let at = bytes.indexOf(NEW_LINE); at !== -1; at = bytes.indexOf(NEW_LINE, from)) {
      const end = bytes.subarray(from, at);
      if (length + end.length <= TOO_LONG)
        yield parts.length === 0 ? end : Buffer.concat([...parts, end]);
      parts = [];
      length = 0;
      from = at + 1;
    }
    const rest = bytes.subarray(from);
    length += rest.length;
    if (length <= TOO_LONG) parts.push(rest);
    else parts = [];
  }
  if (length > 0 && length <= TOO_LONG) yield Buffer.concat(parts);
}

const block = z.looseObject({ type: z.string() });
const row = z.looseObject({
  type: z.enum(['user', 'assistant', 'system', 'attachment']),
  uuid: z.string().optional(),
  subtype: z.string().optional(),
  timestamp: z.string().optional(),
  cwd: z.string().optional(),
  isSidechain: z.boolean().optional(),
  isMeta: z.boolean().optional(),
  isCompactSummary: z.boolean().optional(),
  isApiErrorMessage: z.boolean().optional(),
  origin: z.looseObject({ kind: z.string() }).nullish().catch(null),
  message: z
    .looseObject({
      model: z.string().optional(),
      content: z.union([z.string(), z.array(block)]),
    })
    .optional(),
  attachment: z
    .looseObject({
      type: z.string(),
      prompt: z.union([z.string(), z.array(block)]).optional(),
      commandMode: z.string().optional(),
      origin: z.looseObject({ kind: z.string() }).nullish().catch(null),
    })
    .optional(),
});
type Row = z.infer<typeof row>;
type Content = string | z.infer<typeof block>[];

const picture = z.object({
  type: z.literal('image'),
  source: z.object({ type: z.literal('base64'), media_type: z.string(), data: z.string() }),
});

const textIn = (content: Content): string =>
  typeof content === 'string'
    ? content
    : content.flatMap(({ type, text }) => (type === 'text' ? String(text) : [])).join('\n\n');

const isResult = (content: Content): boolean =>
  typeof content !== 'string' && content.some(({ type }) => type === 'tool_result');

/** The first words of a long line say that it is the result of an action, and of which one. */
function longResult(line: Buffer): { id: string; isError: boolean } | null {
  if (line.length < LONG) return null;
  const head = line.toString('utf8', 0, HEAD);
  if (!head.includes('"tool_result"')) return null;
  const id = /"tool_use_id":"([\w-]+)"/.exec(head)?.[1];
  const isError = /"is_error":true/.test(head);
  return id === undefined ? null : { id, isError };
}

/** Says again in a conversation what a file of Claude Code holds. The file is only read. */
export async function replayClaude(file: string, replay: Replay): Promise<void> {
  const reader = new ClaudeReader(replay.log);
  const known = new Set<string>();

  const say = (content: Content): void => {
    const pictures =
      typeof content === 'string'
        ? []
        : content.flatMap((one) => {
            const { data } = picture.safeParse(one);
            return data ? [{ type: data.source.media_type, data: data.source.data }] : [];
          });
    replay.say(ownWords(textIn(content)), pictures);
  };

  const read = (one: Row): void => {
    const { type, message, attachment } = one;
    if (type === 'system') {
      if (one.subtype === 'compact_boundary') replay.log.summarized();
    } else if (type === 'attachment') {
      // Written while the agent worked.
      const isHuman = attachment?.commandMode === 'prompt' && !isOther(attachment.origin);
      if (attachment?.type === 'queued_command' && isHuman && attachment.prompt !== undefined)
        say(attachment.prompt);
    } else if (!message) {
      return;
    } else if (type === 'assistant') {
      if (message.model === '<synthetic>' && !one.isApiErrorMessage) return;
      reader.read({
        type: 'assistant',
        message,
        parent_tool_use_id: null,
        ...(one.isApiErrorMessage ? { error: 'unknown' } : {}),
      } as unknown as SDKMessage);
    } else if (isResult(message.content)) {
      reader.read({ type: 'user', message, parent_tool_use_id: null } as unknown as SDKMessage);
    } else if (!one.isMeta && !one.isCompactSummary && !isOther(one.origin)) {
      say(message.content);
    }
  };

  for await (const line of linesOf(file)) {
    // What the program keeps for itself is most of the file.
    const head = line.toString('utf8', 0, 60);
    if (!head.startsWith('{') || head.startsWith('{"type":"api-request')) continue;
    const result = longResult(line);
    if (result) {
      replay.log.finishActivity(result.id, result.isError);
      continue;
    }
    let value: unknown;
    try {
      value = JSON.parse(line.toString('utf8'));
    } catch {
      continue; // Cut in the middle, when the program stopped.
    }
    const { data } = row.safeParse(value);
    if (!data || data.isSidechain) continue;
    if (data.uuid !== undefined && known.has(data.uuid)) continue;
    if (data.uuid !== undefined) known.add(data.uuid);
    replay.at(Date.parse(data.timestamp ?? ''));
    read(data);
  }
}

/** A program, or another agent, wrote it. */
const isOther = (origin: { kind: string } | null | undefined): boolean =>
  origin != null && origin.kind !== 'human';

/** The hour of its last message, from the end of the file. */
export async function endOf(file: string): Promise<number | null> {
  const handle = await open(file);
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, TAIL);
    const { buffer } = await handle.read(Buffer.alloc(length), 0, length, size - length);
    const hours = [...buffer.toString('latin1').matchAll(/"timestamp":"([\d:.TZ-]+)"/g)];
    const last = Math.max(
      ...hours.map(([, hour = '']) => Date.parse(hour)).filter(Number.isFinite),
    );
    return Number.isFinite(last) ? last : null;
  } finally {
    await handle.close();
  }
}

interface Origin {
  folder: string | null;
  app: string;
  /** It was made by Deskterity, and deleted from it since. */
  isOwn: boolean;
}

/** Where it began, and with which app: the first lines say it. */
export async function originOf(file: string): Promise<Origin> {
  const origin: Origin = { folder: null, app: '', isOwn: false };
  let count = 0;
  for await (const line of linesOf(file)) {
    count += 1;
    const text = line.length > LONG ? '' : line.toString('utf8');
    const folder = /"cwd":("(?:[^"\\]|\\.)*")/.exec(text)?.[1];
    if (folder !== undefined && origin.folder === null) {
      origin.folder = JSON.parse(folder) as string;
      origin.app = /"entrypoint":"([\w-]+)"/.exec(text)?.[1] ?? '';
    }
    if (/"type":"user"/.test(text)) {
      // What Deskterity tells every AI with the first request.
      origin.isOwn = text.includes('<apps>\\n') && text.includes('</media>\\n');
      if (origin.folder !== null) break;
    }
    if (count > 200) break;
  }
  return origin;
}
