import type { Activity } from '../shared/protocol.ts';

export interface Place {
  /** From the project folder. */
  file: string;
  /** How many times the words were found there. */
  count: number;
}

const FILE = String.raw`(?:[a-z]:)?[^:*?"<>|\r\n]*[^:*?"<>|\r\n\s/\\]`;
/** "src/a.ts:12:the line", as most search programs write it. */
const FOUND = new RegExp(`^(${FILE}):\\d+:`, 'i');
/** "src/a.ts:3" when they only count. */
const COUNTED = new RegExp(`^(${FILE}):(\\d+)$`, 'i');
/** A name alone has a folder or an extension, unlike a sentence. */
const ALONE = /^(?:[a-z]:)?(?:[^:*?"<>|\s]+[/\\])*[^:*?"<>|\s/\\]+\.\w{1,8}$/i;
const NAMED = /^File: (.+)$/;

/** Where a search found something, from its answer. The most useful files come first. */
export function placesOf({ kind, lines }: Activity, folder: string): Place[] {
  if (kind !== 'search') return [];
  const root = `${folder.replaceAll('\\', '/').replace(/\/$/, '')}/`.toLowerCase();
  const counts = new Map<string, number>();
  const add = (name: string, count: number): void => {
    const plain = name.trim().replaceAll('\\', '/');
    const inside = plain.toLowerCase().startsWith(root) ? plain.slice(root.length) : plain;
    const file = inside.replace(/^\.\//, '');
    counts.set(file, (counts.get(file) ?? 0) + count);
  };
  for (const { text } of lines) {
    const found = FOUND.exec(text);
    const counted = COUNTED.exec(text);
    const named = NAMED.exec(text);
    if (named?.[1]) add(named[1], 1);
    else if (found?.[1]) add(found[1], 1);
    else if (counted?.[1]) add(counted[1], Number(counted[2]));
    else if (ALONE.test(text.trim())) add(text, 1);
  }
  return [...counts]
    .map(([file, count]) => ({ file, count }))
    .toSorted((a, b) => b.count - a.count);
}
