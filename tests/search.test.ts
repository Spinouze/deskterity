import { describe, expect, it } from 'vitest';
import type { Activity } from '../shared/protocol.ts';
import { placesOf } from '../web/search.ts';

const search = (...texts: string[]): Activity => ({
  id: 'a',
  at: 0,
  kind: 'search',
  title: 'damage',
  lines: texts.map((text) => ({ mark: ' ', text })),
  state: 'ok',
});
const placed = (...texts: string[]) =>
  placesOf(search(...texts), 'D:\\Game').map(({ file, count }) => [file, count]);

describe('placesOf', () => {
  it('counts the lines found in each file', () => {
    expect(
      placed('src/a.ts:12:  damage = 4', 'src/b.ts:1:damage', 'src/b.ts:9:x:3', 'src/b.ts-10-near'),
    ).toEqual([
      ['src/b.ts', 2],
      ['src/a.ts', 1],
    ]);
  });
  it('reads lists of files, counts and full Windows paths', () => {
    expect(placed('Found 2 files', 'src/a.ts', 'D:\\Game\\my file.gd:4:damage')).toEqual([
      ['src/a.ts', 1],
      ['my file.gd', 1],
    ]);
    expect(placed('src/a.ts:7')).toEqual([['src/a.ts', 7]]);
  });
  it('invents nothing', () => {
    expect(placed('No files found', '12:damage', '… +40', '')).toEqual([]);
    expect(placesOf({ ...search('src/a.ts'), kind: 'run' }, '')).toEqual([]);
  });
});
