import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readNotes, wishesGuide } from '../server/wishes.ts';
import { isSame, rebase } from '../web/edits.ts';
import { readPreferences } from '../web/preferences.tsx';
import { missingTools } from '../web/tools-known.ts';
import { readTools } from '../server/tool-text.ts';
import { KNOWN_TOOLS } from '../web/tools-known.ts';

let folder = '';
beforeAll(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'deskterity-'));
});
afterAll(() => rm(folder, { recursive: true, force: true }));

describe('the notes of a project', () => {
  it('are the first file that says something', async () => {
    expect(readNotes(folder)).toBeNull();
    await writeFile(path.join(folder, 'CLAUDE.md'), 'Use tabs.\n');
    expect(readNotes(folder)).toEqual({ name: 'CLAUDE.md', text: 'Use tabs.' });
    await writeFile(path.join(folder, 'AGENTS.md'), '  \n');
    expect(readNotes(folder)?.name).toBe('CLAUDE.md');
    await writeFile(path.join(folder, 'AGENTS.md'), 'x'.repeat(90_000));
    expect(readNotes(folder)?.text).toHaveLength(24_000);
  });

  it('are never a folder', async () => {
    const other = path.join(folder, 'other');
    await mkdir(path.join(other, 'AGENTS.md'), { recursive: true });
    expect(readNotes(other)).toBeNull();
    expect(readNotes(path.join(folder, 'missing'))).toBeNull();
  });

  it('come after the wishes of the person', () => {
    expect(wishesGuide({ everywhere: ' ', here: '', notes: null })).toBe('');
    const guide = wishesGuide({
      everywhere: 'Be kind.',
      here: 'It is a bakery.',
      notes: { name: 'AGENTS.md', text: 'Use tabs.' },
    });
    expect(guide).toMatch(/Be kind\.\n\nIt is a bakery\.[\s\S]*file="AGENTS\.md"[\s\S]*Use tabs\./);
  });
});

describe('what is not saved yet', () => {
  it('stays when another setting changes', () => {
    const base = { a: 1, b: { x: 1, y: 2 }, c: 3 };
    expect(rebase(base, base, { ...base, c: 4 })).toEqual({ ...base, c: 4 });
    expect(rebase(base, { ...base, a: 9 }, { ...base, c: 4 })).toEqual({ ...base, a: 9, c: 4 });
  });

  it('is only what really differs', () => {
    expect(isSame({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 })).toBe(true);
    expect(isSame({ a: 1, b: undefined }, { a: 1 })).toBe(true);
    expect(isSame({ a: [1] }, { a: [1, 2] })).toBe(false);
    expect(isSame({ a: [] }, { a: {} })).toBe(false);
    expect(isSame(null, {})).toBe(false);
  });
});

describe('the display', () => {
  it('only takes values that exist', () => {
    const read = (saved: object) => readPreferences(JSON.stringify(saved), 'fr');
    expect(read({ theme: 'system', textSize: 'large', isCalm: true, chimes: true })).toMatchObject({
      theme: 'system',
      textSize: 'large',
      isCalm: true,
      chimes: true,
    });
    expect(read({ theme: 'x', textSize: 'constructor', isCalm: 1, chimes: 'yes' })).toMatchObject({
      theme: 'graphite',
      textSize: 'normal',
      isCalm: false,
      chimes: false,
    });
  });
});

describe('the tools that are ready to connect', () => {
  it('can all be read, under their own name', () => {
    for (const { id, text } of KNOWN_TOOLS) expect(Object.keys(readTools(text, id))).toEqual([id]);
  });

  it('leave the list once they are connected', () => {
    const tool = { name: 'mine', target: 'https://mcp.notion.com/mcp' };
    const left = missingTools([tool] as Parameters<typeof missingTools>[0]);
    expect(left.map(({ id }) => id)).not.toContain('notion');
    expect(left).toHaveLength(KNOWN_TOOLS.length - 1);
  });
});
