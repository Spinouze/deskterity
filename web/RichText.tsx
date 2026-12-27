import { Fragment, memo, type ReactNode } from 'react';
import { colour, languageOf } from './colour.ts';
import { CopyButton } from './Copy.tsx';

const LINK = /^\[([^\]\n]+)\]\(([^)\s]+)\)$/;
const PIECES =
  /(\*\*(?:[^*\n]|\*(?!\*))+\*\*|(?<![\w*])\*[^*\s](?:[^*\n]*[^*\s])?\*(?![\w*])|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\))/;

/** Web links open apart, and show where they lead. Links to files only keep their name. */
function Link({ label, url }: { label: string; url: string }) {
  if (!/^https?:\/\//.test(url)) return <code>{label}</code>;
  return (
    <a href={url} title={url} target="_blank" rel="noreferrer">
      {label}
    </a>
  );
}

/** Bold, italic, inline code and links. React escapes the rest: an answer can never add HTML. */
function inline(text: string): ReactNode[] {
  return text.split(PIECES).map((part, index) => {
    if (/^\*\*.+\*\*$/.test(part)) return <strong key={index}>{inline(part.slice(2, -2))}</strong>;
    if (/^`.+`$/.test(part)) return <code key={index}>{part.slice(1, -1)}</code>;
    if (index % 2 === 1 && /^\*.+\*$/.test(part)) return <em key={index}>{part.slice(1, -1)}</em>;
    const [, label, url] = LINK.exec(part) ?? [];
    if (label !== undefined && url !== undefined) {
      return <Link key={index} label={label} url={url} />;
    }
    return <Fragment key={index}>{part}</Fragment>;
  });
}

interface Item {
  depth: number;
  /** The number written by the AI, or null for a bullet. */
  number: number | null;
  lines: string[];
}

type Block =
  | { type: 'code'; lines: string[]; language: string }
  | { type: 'quote' | 'text'; lines: string[] }
  | { type: 'heading'; level: number; text: string }
  | { type: 'rule' }
  | { type: 'list'; items: Item[] }
  | { type: 'table'; rows: string[][] };

const ITEM = /^(\s*)(?:[-*+•]|(\d{1,3})[.)])\s+(.*)$/;
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*$/;
const FENCE = /^\s*```/;
const UNDER_HEAD = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

const cells = (line: string): string[] =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replaceAll('\\|', '|'));

/** Reads the simple formatting that all the AIs use, even while it is being written. */
function toBlocks(text: string): Block[] {
  const lines = text.trim().split(/\r?\n/);
  const blocks: Block[] = [];
  for (let row = 0; row < lines.length; row += 1) {
    const line = lines[row] ?? '';
    const last = blocks.at(-1);
    const heading = HEADING.exec(line);
    const item = ITEM.exec(line);
    if (FENCE.test(line)) {
      const end = lines.findIndex((one, index) => index > row && /^\s*```\s*$/.test(one));
      const stop = end === -1 ? lines.length : end;
      const language = languageOf(line);
      blocks.push({ type: 'code', lines: lines.slice(row + 1, stop), language });
      row = stop;
    } else if (line.trim() === '') {
      // An empty line ends a paragraph, but not a list that goes on.
      if (last?.type !== 'list') blocks.push({ type: 'text', lines: [] });
    } else if (heading) {
      blocks.push({ type: 'heading', level: heading[1]?.length ?? 1, text: heading[2] ?? '' });
    } else if (RULE.test(line)) {
      blocks.push({ type: 'rule' });
    } else if (
      line.includes('|') &&
      UNDER_HEAD.test(lines[row + 1] ?? '') &&
      cells(line).length > 1
    ) {
      const rows = [cells(line)];
      row += 2;
      while (lines[row]?.includes('|')) {
        rows.push(cells(lines[row] ?? ''));
        row += 1;
      }
      row -= 1;
      blocks.push({ type: 'table', rows });
    } else if (item) {
      const [, space = '', number, content = ''] = item;
      const next = {
        depth: Math.min(Math.floor(space.replaceAll('\t', '    ').length / 2), 4),
        number: number === undefined ? null : Number(number),
        lines: [content],
      };
      if (last?.type === 'list') last.items.push(next);
      else blocks.push({ type: 'list', items: [next] });
    } else if (last?.type === 'list' && (/^\s{2,}/.test(line) || lines[row - 1]?.trim() !== '')) {
      last.items.at(-1)?.lines.push(line.trim());
    } else if (/^\s*>/.test(line)) {
      const quoted = line.replace(/^\s*>\s?/, '');
      if (last?.type === 'quote') last.lines.push(quoted);
      else blocks.push({ type: 'quote', lines: [quoted] });
    } else if (last?.type === 'text') {
      last.lines.push(line);
    } else {
      blocks.push({ type: 'text', lines: [line] });
    }
  }
  return blocks.filter((block) => block.type !== 'text' || block.lines.length > 0);
}

const joined = (lines: string[]): ReactNode[] =>
  lines.flatMap((line, index) => [
    ...(index > 0 ? ['\n'] : []),
    <Fragment key={index}>{inline(line)}</Fragment>,
  ]);

function List({ items }: { items: Item[] }) {
  return (
    <ul>
      {items.map(({ depth, number, lines }, index) => (
        <li key={index} data-depth={depth} data-mark={number === null ? '•' : `${number}.`}>
          {joined(lines)}
        </li>
      ))}
    </ul>
  );
}

function Table({ rows: [head = [], ...rows] }: { rows: string[][] }) {
  return (
    <div className="table">
      <table>
        <thead>
          <tr>
            {head.map((cell, index) => (
              <th key={index}>{inline(cell)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {head.map((_, column) => (
                <td key={column}>{inline(row[column] ?? '')}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Code({ code, language }: { code: string; language: string }) {
  return (
    <div className="code">
      <pre>
        {colour(code, language).map(([text, ink], index) =>
          ink === null ? (
            <Fragment key={index}>{text}</Fragment>
          ) : (
            <span key={index} data-ink={ink}>
              {text}
            </span>
          ),
        )}
      </pre>
      <CopyButton text={code} isBare />
    </div>
  );
}

/** Shows every answer in the same way, whatever the brand of the AI. */
/** Reading the signs of a long answer takes time: once is enough. */
export const RichText = memo(function RichText({ text }: { text: string }) {
  return (
    <div className="rich">
      {toBlocks(text).map((block, index) => {
        switch (block.type) {
          case 'code':
            return <Code key={index} code={block.lines.join('\n')} language={block.language} />;
          case 'heading': {
            const Heading = block.level <= 2 ? 'h3' : 'h4';
            return <Heading key={index}>{inline(block.text)}</Heading>;
          }
          case 'rule':
            return <hr key={index} />;
          case 'list':
            return <List key={index} items={block.items} />;
          case 'table':
            return <Table key={index} rows={block.rows} />;
          case 'quote':
            return <blockquote key={index}>{joined(block.lines)}</blockquote>;
          case 'text':
            return <p key={index}>{joined(block.lines)}</p>;
        }
      })}
    </div>
  );
});
