/** How the desks share a room, whatever its size: as large as they can, without a hole. */

/** Under this, a desk cannot be read any more: the room scrolls instead. */
export const LEAST = { width: 150, height: 150 } as const;
/** The place of a new task, beside the others. */
export const SLIM = 118;
/** In a narrow window, the message below already asks for the next task. */
const NARROW = 640;
const GAP = 2;

export interface Shape {
  /** Width by height. */
  ratio: number;
  /** What is written under the picture, by the width of the desk. */
  words: (width: number) => number;
}
/** The name, the role and the action: on one line, then two, then three on the smallest desks. */
const captionOf = (width: number): number => (width > 330 ? 44 : width > 260 ? 68 : 96);
export const DESK: Shape = { ratio: 260 / 190, words: captionOf };
export const SCREEN: Shape = { ratio: 1200 / 760, words: () => 78 };

interface Fit {
  columns: number;
  rows: number;
  /** The width of the picture. */
  size: number;
  /** The places without anybody in the last line. */
  holes: number;
}

export function fitDesks(count: number, width: number, height: number, shape: Shape): Fit {
  let best: (Fit & { isWhole: boolean }) | null = null;
  // From the widest row: at the same size, one line is easier to look at.
  for (let columns = Math.max(1, count); columns >= 1; columns -= 1) {
    const one = (width - GAP * (columns - 1)) / columns;
    if (one < LEAST.width && columns > 1) continue;
    const rows = Math.ceil(count / columns);
    const line = (height - GAP * (rows - 1)) / rows;
    const isWhole = line >= LEAST.height || rows === 1;
    // A single line shrinks with the room: nothing of it is cut.
    const picture = (rows === 1 ? line : Math.max(line, LEAST.height)) - shape.words(one);
    const size = Math.min(one, picture * shape.ratio);
    const holes = columns * rows - count;
    const isBetter =
      best === null ||
      (isWhole !== best.isWhole
        ? isWhole
        : // When the room scrolls anyway, the widest line shows the most of them.
          isWhole && (size > best.size + 1 || (size > best.size - 1 && holes < best.holes)));
    if (isBetter) best = { columns, rows, size, holes, isWhole };
  }
  const { columns, rows, size, holes } = best ?? { columns: 1, rows: 1, size: width, holes: 0 };
  return { columns, rows, size, holes };
}

/** Where the place of a new task goes. */
export type Free = 'slot' | 'slim' | null;

/** The same, with a place for a new task: in the hole of the last line, or a slim one beside. */
export function fitRoom(count: number, width: number, height: number): Fit & { free: Free } {
  const whole = fitDesks(count, width, height, DESK);
  if (count === 0) return { ...whole, free: 'slot' };
  if (width < NARROW) return { ...whole, free: null };
  if (whole.holes > 0) return { ...whole, free: 'slot' };
  return { ...fitDesks(count, width - SLIM, height, DESK), free: 'slim' };
}
