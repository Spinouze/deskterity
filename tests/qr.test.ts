import { expect, it } from 'vitest';
import { pathOf, qrOf } from '../web/qr.ts';

const draw = (code: boolean[][] | null): string[] | undefined =>
  code?.map((row) => row.map((isDark) => (isDark ? '#' : '.')).join(''));

it('draws the same code as another known program', () => {
  expect(draw(qrOf('Deskterity', 3))).toEqual([
    '#######.#.#.#.#######',
    '#.....#.#..##.#.....#',
    '#.###.#..#..#.#.###.#',
    '#.###.#.##..#.#.###.#',
    '#.###.#.......#.###.#',
    '#.....#..##...#.....#',
    '#######.#.#.#.#######',
    '........#.#..........',
    '#.##.###......#..#.##',
    '##.#.#.##.#.#.#####.#',
    '.#.##.#.##..####...##',
    '....##.#....#....#.#.',
    '..##.##.##.#.###.#.#.',
    '........###..#####..#',
    '#######.###..#.####..',
    '#.....#.######...##.#',
    '#.###.#...##.#.#.##..',
    '#.###.#.#.#..##...##.',
    '#.###.#.####.#...#...',
    '#.....#....##.#.....#',
    '#######.##.###.####..',
  ]);
});

it('takes the size that the text needs', () => {
  const sizes = [1, 14, 15, 26, 42, 62, 84, 106].map((length) => qrOf('x'.repeat(length))?.length);
  expect(sizes).toEqual([21, 21, 25, 25, 29, 33, 37, 41]);
  expect(qrOf('x'.repeat(107))).toBeNull();
  // Accents take two bytes.
  expect(qrOf('é'.repeat(8))?.length).toBe(25);
});

it('is one shape for the page', () => {
  expect(pathOf([[true, false, true]])).toBe('M0 0h1v1h-1zM2 0h1v1h-1z');
});
