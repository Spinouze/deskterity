import type { ServerMessage } from '../shared/protocol.ts';

type Output = Extract<ServerMessage, { type: 'terminal-output' }>;

/** What the consoles write does not go through the state of the page: it comes far too often. */
const readers = new Map<string, (output: Output) => void>();

export function onOutput(terminalId: string, read: (output: Output) => void): () => void {
  readers.set(terminalId, read);
  return () => {
    // The next one may already be there.
    if (readers.get(terminalId) === read) readers.delete(terminalId);
  };
}

export const tell = (output: Output): void => readers.get(output.terminalId)?.(output);

/** A text to paste. Nothing runs before the person presses Enter. */
export function pasted(raw: string): { text: string; count: number } {
  const text = raw.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  return { text, count: text.split('\n').length };
}

/** The part of xterm that is read here. */
interface Lines {
  length: number;
  getLine: (
    index: number,
  ) => { isWrapped: boolean; translateToString: (isTrimmed: boolean) => string } | undefined;
}
const LAST_LINES = 60;

/** The last lines of a console. A line that was too long for it is given in one piece. */
export function linesOf(buffer: Lines): string {
  const lines: string[] = [];
  let end = '';
  for (let index = buffer.length - 1; index >= 0 && lines.length < LAST_LINES; index -= 1) {
    const line = buffer.getLine(index);
    if (!line) continue;
    const text = line.translateToString(end === '') + end;
    end = line.isWrapped ? text : '';
    if (!line.isWrapped && (text !== '' || lines.length > 0)) lines.unshift(text);
  }
  return lines.join('\n');
}

/** The page where a program asks to sign in: the last address that it wrote. */
export const linkIn = (text: string): string | null =>
  [...text.matchAll(/https:\/\/[^\s"'<>]+/g)].at(-1)?.[0] ?? null;

export const cleaned = (text: string): string =>
  text
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/^\n+|\n+$/g, '');
