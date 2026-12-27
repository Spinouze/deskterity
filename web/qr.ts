/**
 * Draws a text as a QR code, for the camera of a phone. Only what an address needs: bytes, the
 * correction level M and the six smallest sizes, which hold up to 106 bytes.
 */

/** For each size: the codewords, those that correct in each block, and the blocks. */
const SIZES = [
  { total: 26, fix: 10, blocks: 1 },
  { total: 44, fix: 16, blocks: 1 },
  { total: 70, fix: 26, blocks: 1 },
  { total: 100, fix: 18, blocks: 2 },
  { total: 134, fix: 24, blocks: 2 },
  { total: 172, fix: 16, blocks: 4 },
] as const;

/** Whether each small square is dark, row by row. */
export type QrCode = boolean[][];
type Cell = (row: number, column: number) => boolean;

/** Multiplies in the field of 256 numbers that the correction uses. */
function times(a: number, b: number): number {
  let product = 0;
  for (let bit = 7; bit >= 0; bit -= 1) {
    product = (product << 1) ^ ((product >> 7) * 0x11d);
    if ((b >> bit) & 1) product ^= a;
  }
  return product;
}

/** What lets the camera read a code that is dirty or badly lit. */
function correctionOf(data: number[], length: number): number[] {
  let divisor = [1];
  let root = 1;
  for (let index = 0; index < length; index += 1) {
    const next = [...divisor, 0];
    divisor.forEach((value, at) => (next[at + 1]! ^= times(value, root)));
    divisor = next;
    root = times(root, 2);
  }
  const rest = [...data, ...Array<number>(length).fill(0)];
  for (let index = 0; index < data.length; index += 1) {
    const factor = rest[index]!;
    divisor.forEach((value, at) => (rest[index + at]! ^= times(value, factor)));
  }
  return rest.slice(data.length);
}

function codewordsOf(bytes: Uint8Array, { total, fix, blocks }: (typeof SIZES)[number]): number[] {
  const room = total - fix * blocks;
  // 4 for bytes, then their number, the bytes themselves and an end.
  const digits = [4, bytes.length >> 4, bytes.length & 15];
  for (const byte of bytes) digits.push(byte >> 4, byte & 15);
  digits.push(0);
  const data = Array.from({ length: room }, (_, index) => {
    const isUsed = index * 2 < digits.length;
    if (isUsed) return (digits[index * 2]! << 4) | digits[index * 2 + 1]!;
    return (index - digits.length / 2) % 2 === 0 ? 0xec : 0x11;
  });
  const each = room / blocks;
  const parts = Array.from({ length: blocks }, (_, block) =>
    data.slice(block * each, (block + 1) * each),
  );
  const fixes = parts.map((part) => correctionOf(part, fix));
  // One of each block in turn: a stain then harms each of them a little.
  const mix = (all: number[][]): number[] =>
    all[0]!.flatMap((_, index) => all.map((one) => one[index]!));
  return [...mix(parts), ...mix(fixes)];
}

const MASKS: Cell[] = [
  (row, column) => (row + column) % 2 === 0,
  (row) => row % 2 === 0,
  (_, column) => column % 3 === 0,
  (row, column) => (row + column) % 3 === 0,
  (row, column) => (Math.floor(row / 2) + Math.floor(column / 3)) % 2 === 0,
  (row, column) => ((row * column) % 2) + ((row * column) % 3) === 0,
  (row, column) => (((row * column) % 2) + ((row * column) % 3)) % 2 === 0,
  (row, column) => (((row + column) % 2) + ((row * column) % 3)) % 2 === 0,
];

/** The level M and the mask, with their own correction. */
function formatOf(mask: number): number {
  let rest = mask << 10;
  for (let bit = 14; bit >= 10; bit -= 1) if ((rest >> bit) & 1) rest ^= 0x537 << (bit - 10);
  return ((mask << 10) | rest) ^ 0x5412;
}

/** The marks that do not depend on the text. Null where the text goes. */
function marksOf(size: number, mask: number): (boolean | null)[][] {
  const marks = Array.from({ length: size }, () => Array<boolean | null>(size).fill(null));
  const put = (row: number, column: number, isDark: boolean): void => {
    if (row >= 0 && column >= 0 && row < size && column < size) marks[row]![column] = isDark;
  };
  // The three corners, with a light border.
  for (const [top, left] of [
    [0, 0],
    [0, size - 7],
    [size - 7, 0],
  ] as const) {
    for (let row = -1; row <= 7; row += 1) {
      for (let column = -1; column <= 7; column += 1) {
        const far = Math.max(Math.abs(row - 3), Math.abs(column - 3));
        put(top + row, left + column, far !== 2 && far !== 4);
      }
    }
  }
  if (size > 21) {
    for (let row = -2; row <= 2; row += 1) {
      for (let column = -2; column <= 2; column += 1) {
        const far = Math.max(Math.abs(row), Math.abs(column));
        put(size - 7 + row, size - 7 + column, far !== 1);
      }
    }
  }
  for (let index = 8; index < size - 8; index += 1) {
    put(6, index, index % 2 === 0);
    put(index, 6, index % 2 === 0);
  }
  const format = formatOf(mask);
  for (let bit = 0; bit < 15; bit += 1) {
    const isDark = ((format >> bit) & 1) === 1;
    // Twice, so that one of them can be read whatever happens.
    put(bit < 6 ? bit : bit < 8 ? bit + 1 : size - 15 + bit, 8, isDark);
    put(8, bit < 8 ? size - 1 - bit : bit === 8 ? 7 : 14 - bit, isDark);
  }
  put(size - 8, 8, true);
  return marks;
}

/** Puts the text around the marks: by pairs of columns, up then down, from the right. */
function fill(codewords: number[], size: number, mask: number): QrCode {
  const marks = marksOf(size, mask);
  const hides = MASKS[mask]!;
  let bit = 0;
  let isUp = true;
  for (let right = size - 1; right > 0; right -= 2) {
    // This column only holds a mark.
    if (right === 6) right -= 1;
    for (let step = 0; step < size; step += 1) {
      const row = isUp ? size - 1 - step : step;
      for (const column of [right, right - 1]) {
        if (marks[row]![column] !== null) continue;
        const isDark = (((codewords[bit >> 3] ?? 0) >> (7 - (bit & 7))) & 1) === 1;
        marks[row]![column] = isDark !== hides(row, column);
        bit += 1;
      }
    }
    isUp = !isUp;
  }
  return marks.map((row) => row.map(Boolean));
}

/** How hard it is for a camera: long lines, large blocks, false corners, too dark or too light. */
function troubleOf(code: QrCode): number {
  const size = code.length;
  const columns = code.map((_, column) => code.map((row) => row[column]!));
  let trouble = 0;
  for (const line of [...code, ...columns]) {
    const text = line.map((isDark) => (isDark ? '1' : '0')).join('');
    for (const [same] of text.matchAll(/0{5,}|1{5,}/g)) trouble += same.length - 2;
    for (const _ of text.matchAll(/(?=10111010000|00001011101)/g)) trouble += 40;
  }
  for (let row = 1; row < size; row += 1) {
    for (let column = 1; column < size; column += 1) {
      const one = code[row]![column];
      const isBlock =
        one === code[row - 1]![column] &&
        one === code[row]![column - 1] &&
        one === code[row - 1]![column - 1];
      if (isBlock) trouble += 3;
    }
  }
  const dark = code.flat().filter(Boolean).length / size ** 2;
  return trouble + Math.floor(Math.abs(dark - 0.5) * 20) * 10;
}

/** Null when the text is too long. */
export function qrOf(text: string, wantedMask?: number): QrCode | null {
  const bytes = new TextEncoder().encode(text);
  const version = SIZES.findIndex(
    ({ total, fix, blocks }) => bytes.length <= total - fix * blocks - 2,
  );
  const chosen = SIZES[version];
  if (!chosen) return null;
  const size = version * 4 + 21;
  const codewords = codewordsOf(bytes, chosen);
  if (wantedMask !== undefined) return fill(codewords, size, wantedMask);
  const all = MASKS.map((_, mask) => fill(codewords, size, mask));
  const troubles = all.map(troubleOf);
  return all[troubles.indexOf(Math.min(...troubles))]!;
}

/** The dark squares as one shape, for an SVG image. */
export const pathOf = (code: QrCode): string =>
  code.flatMap((row, y) => row.map((isDark, x) => (isDark ? `M${x} ${y}h1v1h-1z` : ''))).join('');
