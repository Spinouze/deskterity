import type { DiffLine } from '../shared/protocol.ts';

/** Around each change, what helps to find the place. */
const CONTEXT = 3;
/** Beyond this, comparing would take too long: the whole part that changes is shown. */
const MAX_STEPS = 1000;
const MAX_SHOWN = 4000;
const MAX_WIDTH = 2000;

const linesOf = (text: string): string[] =>
  text === '' ? [] : text.replace(/^\ufeff|\r?\n$/g, '').split(/\r?\n/);

/** The shortest way from one list to the other (Myers), as the pairs of lines that stay. */
function pairsOf(before: string[], after: string[]): [number, number][] | null {
  const most = Math.min(before.length + after.length, MAX_STEPS);
  const reach = new Map<number, number>([[1, 0]]);
  const trace: Map<number, number>[] = [];
  for (let step = 0; step <= most; step += 1) {
    trace.push(new Map(reach));
    for (let line = -step; line <= step; line += 2) {
      const down = reach.get(line + 1) ?? -1;
      const right = reach.get(line - 1) ?? -1;
      let x = line === -step || (line !== step && right < down) ? down : right + 1;
      while (x < before.length && x - line < after.length && before[x] === after[x - line]) x += 1;
      reach.set(line, x);
      if (x >= before.length && x - line >= after.length) return walkBack(trace, before, after);
    }
  }
  return null;
}

function walkBack(
  trace: Map<number, number>[],
  before: string[],
  after: string[],
): [number, number][] {
  const pairs: [number, number][] = [];
  let x = before.length;
  let y = after.length;
  for (let step = trace.length - 1; step >= 0; step -= 1) {
    const reach = trace[step] ?? new Map<number, number>();
    const line = x - y;
    const down = reach.get(line + 1) ?? -1;
    const right = reach.get(line - 1) ?? -1;
    const from = line === -step || (line !== step && right < down) ? line + 1 : line - 1;
    const fromX = step === 0 ? 0 : (reach.get(from) ?? 0);
    const fromY = step === 0 ? 0 : fromX - from;
    while (x > fromX && y > fromY) {
      x -= 1;
      y -= 1;
      pairs.push([x, y]);
    }
    x = fromX;
    y = fromY;
  }
  return pairs.reverse();
}

export interface Difference {
  added: number;
  removed: number;
  /** The changes and what is around. A line without a mark nor numbers stands for what is cut. */
  lines: DiffLine[];
}

/** Compares two versions of a text, line by line. */
export function compare(former: string, next: string): Difference {
  const before = linesOf(former);
  const after = linesOf(next);
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start])
    start += 1;
  let end = 0;
  while (
    end < before.length - start &&
    end < after.length - start &&
    before.at(-1 - end) === after.at(-1 - end)
  )
    end += 1;
  const middle =
    pairsOf(before.slice(start, before.length - end), after.slice(start, after.length - end)) ?? [];
  const pairs: [number, number][] = [
    ...Array.from({ length: start }, (_, index): [number, number] => [index, index]),
    ...middle.map(([x, y]): [number, number] => [x + start, y + start]),
    ...Array.from({ length: end }, (_, index): [number, number] => [
      before.length - end + index,
      after.length - end + index,
    ]),
    [before.length, after.length],
  ];

  const all: DiffLine[] = [];
  let x = 0;
  let y = 0;
  for (const [toX, toY] of pairs) {
    for (; x < toX; x += 1) all.push({ mark: '-', text: before[x] ?? '', old: x + 1 });
    for (; y < toY; y += 1) all.push({ mark: '+', text: after[y] ?? '', new: y + 1 });
    if (toX === before.length && toY === after.length) break;
    all.push({ mark: ' ', text: before[toX] ?? '', old: toX + 1, new: toY + 1 });
    x = toX + 1;
    y = toY + 1;
  }
  const count = (mark: DiffLine['mark']): number => all.filter((one) => one.mark === mark).length;
  return { added: count('+'), removed: count('-'), lines: around(all) };
}

/** Keeps the changes and what is close to them. */
function around(all: DiffLine[]): DiffLine[] {
  const near = new Set<number>();
  for (const [index, { mark }] of all.entries()) {
    if (mark === ' ') continue;
    for (let one = index - CONTEXT; one <= index + CONTEXT; one += 1) near.add(one);
  }
  const lines: DiffLine[] = [];
  let isCut = false;
  for (const [index, line] of all.entries()) {
    if (!near.has(index)) {
      isCut = true;
      continue;
    }
    if (isCut) lines.push({ mark: ' ', text: '…' });
    isCut = false;
    const text = line.text.length > MAX_WIDTH ? `${line.text.slice(0, MAX_WIDTH)}…` : line.text;
    lines.push({ ...line, text });
    if (lines.length >= MAX_SHOWN) {
      lines.push({ mark: ' ', text: '…' });
      break;
    }
  }
  return lines;
}
