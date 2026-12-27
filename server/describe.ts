import { OWN_TOOL } from '../shared/config.ts';
import path from 'node:path';
import type { ActivityKind, Line, Role } from '../shared/protocol.ts';
import { onlyReads, type Shell } from './only-reads.ts';
import { usualOf, type Usual } from './usual.ts';

interface Limits {
  lines: number;
  width: number;
}
/** For a screen: the rest is in the files. */
const SHORT: Limits = { lines: 120, width: 300 };
/** For a request: the person must be able to read all that they allow. */
export const FULL: Limits = { lines: 5000, width: 5000 };

export interface Description {
  kind: ActivityKind;
  title: string;
  note?: string;
  lines: Line[];
  /** What it costs with a key, in US dollars. */
  price?: number;
  /** It starts an app, to show it to the person. */
  isApp?: true;
  /** Deskterity checked it: the command only looks at the project. */
  isReading?: true;
  /** Ordinary work on the project: hardly a question while the agents may work freely. */
  usual?: Usual;
  /** The file is already there: it will be lost. */
  replaces?: true;
}

export type Look = Pick<Description, 'isReading' | 'usual'>;

type Input = Record<string, unknown>;

const text = (input: Input, key: string): string => {
  const value = input[key];
  return typeof value === 'string' ? value : '';
};

/** Cuts a long text, and always says how many lines are missing. */
function cut(lines: Line[], { lines: most, width }: Limits): Line[] {
  const kept = lines.slice(0, most).map(({ mark, text }) => ({ mark, text: clip(text, width) }));
  if (lines.length <= most) return kept;
  return [...kept, { mark: ' ', text: `… +${lines.length - most}` }];
}

const clip = (text: string, width: number): string =>
  text.length > width ? `${text.slice(0, width)}…` : text;

/** The line break that ends a text does not start another line. */
const split = (value: string, mark: Line['mark']): Line[] =>
  value === ''
    ? []
    : value
        .replace(/\r?\n$/, '')
        .split(/\r?\n/)
        .map((text) => ({ mark, text }));

export const toLines = (value: string, mark: Line['mark'] = ' ', limits = SHORT): Line[] =>
  cut(split(value, mark), limits);

/** Reads a unified diff, without its headers. */
export function diffLines(diff: string, limits = SHORT): Line[] {
  const all = diff.split(/\r?\n/);
  const start = all.findIndex((line) => line.startsWith('@@'));
  const lines = all.slice(Math.max(start, 0)).filter((line) => line && !/^(@@|\\ )/.test(line));
  return cut(
    lines.map((line) => ({
      mark: line.startsWith('+') ? '+' : line.startsWith('-') ? '-' : ' ',
      text: line.slice(1),
    })),
    limits,
  );
}

/** Shows the part that changes between two versions of a file. */
export function diffTexts(before: string, after: string, limits = SHORT): Line[] {
  const old = split(before, '-');
  const next = split(after, '+');
  let start = 0;
  while (start < old.length && start < next.length && old[start]?.text === next[start]?.text) {
    start += 1;
  }
  let end = 0;
  while (
    end < old.length - start &&
    end < next.length - start &&
    old.at(-1 - end)?.text === next.at(-1 - end)?.text
  ) {
    end += 1;
  }
  const changed = [...old.slice(start, old.length - end), ...next.slice(start, next.length - end)];
  return cut(changed, limits);
}

/** Shows a path from the project folder when the file is inside it. */
export function shortPath(given: string, folder: string): string {
  if (!given) return '';
  // Some programs write "/C:/folder" for "C:/folder".
  const file = given.replace(/^\/(?=[a-z]:[\\/])/i, '');
  const relative = path.relative(folder, path.resolve(folder, file));
  const inside = relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
  return (inside ? relative : file).replaceAll('\\', '/');
}

function todoLines(input: Input): Line[] {
  if (!Array.isArray(input.todos)) return [];
  return input.todos.slice(0, SHORT.lines).flatMap((todo: unknown) => {
    if (typeof todo !== 'object' || todo === null) return [];
    const { content, status } = todo as Input;
    if (typeof content !== 'string') return [];
    const box = status === 'completed' ? '[x]' : status === 'in_progress' ? '[>]' : '[ ]';
    return [{ mark: ' ' as const, text: `${box} ${content}` }];
  });
}

/** Marks a command that only looks at the project, or that is ordinary work on it. */
export function lookOf(command: string, shell: Shell, folder: string): Look {
  const usual = usualOf(command);
  return {
    ...(onlyReads(command, shell, folder) ? { isReading: true } : {}),
    ...(usual === null ? {} : { usual }),
  };
}

/** The lead calls a teammate: shows for whom, and the words. */
export function describeTeamwork(server: string, tool: string, input: unknown): Description | null {
  if (server !== OWN_TOOL) return null;
  const [, made] = /^make_(image|video|sound)$/.exec(tool) ?? [];
  if (made !== undefined || tool === 'wait_media') {
    const { prompt } = (input ?? {}) as Input;
    const lines = toLines(typeof prompt === 'string' ? prompt : '');
    return { kind: 'agent', title: made ?? '', lines };
  }
  if (tool === 'start_app')
    return { kind: 'run', title: text((input ?? {}) as Input, 'command'), lines: [] };
  if (!/^(?:ask|wait)_teammate$/.test(tool)) return null;
  const { who, request } = (input ?? {}) as Input;
  return {
    kind: 'agent',
    title: typeof who === 'string' ? who : '',
    lines: toLines(typeof request === 'string' ? request : ''),
  };
}

/** Turns a tool call of Claude Code into something a person can read. */
export function describeTool(
  name: string,
  input: Input,
  folder: string,
  limits = SHORT,
): Description {
  switch (name) {
    case 'Write':
      return {
        kind: 'write',
        title: shortPath(text(input, 'file_path'), folder),
        lines: toLines(text(input, 'content'), '+', limits),
      };
    case 'Edit':
      return {
        kind: 'edit',
        title: shortPath(text(input, 'file_path'), folder),
        lines: cut(
          [...split(text(input, 'old_string'), '-'), ...split(text(input, 'new_string'), '+')],
          limits,
        ),
      };
    case 'NotebookEdit':
      return {
        kind: 'edit',
        title: shortPath(text(input, 'notebook_path'), folder),
        lines: toLines(text(input, 'new_source'), '+', limits),
      };
    case 'Bash':
    case 'PowerShell':
      return {
        kind: 'run',
        title: text(input, 'command'),
        ...(text(input, 'description') ? { note: text(input, 'description') } : {}),
        ...lookOf(text(input, 'command'), name === 'Bash' ? 'bash' : 'powershell', folder),
        lines: [],
      };
    case 'Read':
      return { kind: 'read', title: shortPath(text(input, 'file_path'), folder), lines: [] };
    case 'Grep':
    case 'Glob':
      return { kind: 'search', title: text(input, 'pattern'), lines: [] };
    case 'WebSearch':
      return { kind: 'web', title: text(input, 'query'), lines: [] };
    case 'WebFetch':
      return { kind: 'web', title: text(input, 'url'), lines: [] };
    case 'Agent':
    case 'Task':
      return {
        kind: 'agent',
        title: text(input, 'description'),
        lines: toLines(text(input, 'prompt')),
      };
    case 'TodoWrite':
      return { kind: 'plan', title: '', lines: todoLines(input) };
    case 'TaskCreate':
      return { kind: 'plan', title: text(input, 'subject'), lines: [] };
    default: {
      const [server = '', tool = ''] = name.replace(/^mcp__/, '').split('__');
      return (
        describeTeamwork(server, tool, input) ?? {
          kind: 'tool',
          title: name.replace(/^mcp__/, '').replaceAll('__', ': '),
          lines: toLines(JSON.stringify(input, null, 2), ' ', limits),
        }
      );
    }
  }
}

const DESIGN_FILE = /\.(css|scss|less|svg|html?)$/i;
const TEST_COMMAND =
  /\b(test|tests|vitest|jest|pytest|playwright|lint|eslint|tsc|typecheck|check)\b/i;

export function roleFor({ kind, title }: Pick<Description, 'kind' | 'title'>): Role {
  switch (kind) {
    case 'write':
    case 'edit':
      return DESIGN_FILE.test(title) ? 'design' : 'code';
    case 'run':
      return TEST_COMMAND.test(title) ? 'test' : 'code';
    case 'read':
    case 'search':
    case 'web':
      return 'search';
    case 'tool':
    case 'setup':
      return 'tool';
    case 'plan':
    case 'agent':
    case 'load':
    case 'compact':
    case 'think':
    case 'text':
      return 'plan';
  }
}

/** Reads the text of a tool result, whatever its shape. */
export function resultText(content: unknown): string {
  if (typeof content === 'string') return reportOf(content);
  if (!Array.isArray(content)) return '';
  const texts = content
    .map((block: unknown) => {
      const { type, text: value } = (block ?? {}) as Input;
      return type === 'text' && typeof value === 'string' ? value : '';
    })
    .filter(Boolean);
  return reportOf(texts.join('\n'));
}

/** The tools of Deskterity answer the AIs with a state and a report: the person reads the report. */
function reportOf(answer: string): string {
  if (!answer.startsWith('{"status":')) return answer;
  try {
    const { report } = JSON.parse(answer) as Input;
    return typeof report === 'string' ? report : answer;
  } catch {
    return answer;
  }
}
