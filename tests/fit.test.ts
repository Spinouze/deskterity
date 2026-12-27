import { describe, expect, it } from 'vitest';
import { DESK, fitDesks, fitRoom, SCREEN } from '../web/fit.ts';

const shapeOf = (count: number, width: number, height: number): string => {
  const { columns, rows } = fitDesks(count, width, height, DESK);
  return `${columns} x ${rows}`;
};

describe('the desks of a room', () => {
  it.each([
    // Below the messages, or above them.
    [2, 1400, 420, '2 x 1'],
    [3, 1400, 420, '3 x 1'],
    [4, 1400, 300, '4 x 1'],
    // The person gave more room to the desks: they use it.
    [4, 1400, 760, '2 x 2'],
    // Beside the messages.
    [2, 520, 900, '1 x 2'],
    [1, 900, 900, '1 x 1'],
  ])('%i in %i by %i: %s', (count, width, height, expected) => {
    expect(shapeOf(count, width, height)).toBe(expected);
  });

  it('grow with the height', () => {
    const small = fitDesks(2, 1400, 300, DESK).size;
    expect(fitDesks(2, 1400, 450, DESK).size).toBeGreaterThan(small * 1.4);
  });

  it('scroll rather than become too small to read', () => {
    expect(fitDesks(12, 700, 260, DESK)).toMatchObject({ columns: 4, rows: 3 });
  });

  it('have one line for each agent in a very narrow window', () => {
    expect(fitDesks(3, 140, 400, SCREEN).columns).toBe(1);
  });
});

describe('the place of a new task', () => {
  it('fills the hole of the last line', () => {
    expect(fitRoom(3, 1000, 900)).toMatchObject({ columns: 2, rows: 2, free: 'slot' });
  });
  it('is slim when there is no hole, and leaves in a narrow window', () => {
    expect(fitRoom(2, 1400, 420)).toMatchObject({ columns: 2, free: 'slim' });
    expect(fitRoom(2, 400, 420).free).toBeNull();
  });
});
