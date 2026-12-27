const flatLetter = (letter: string): string => {
  const flat = letter.normalize('NFD').charAt(0).toLowerCase();
  // The place of each letter must stay the same.
  return flat.length === letter.length ? flat : letter;
};

/**
 * Without capitals nor accents, to compare what people type. It has the same length as the text:
 * what is found at a place in it is at the same place in the text.
 */
export function flatten(text: string): string {
  const flat = text.toLowerCase();
  return flat.length === text.length
    ? flat.replace(/[^\x00-\x7f]/g, flatLetter)
    : text.replace(/[A-Z]|[^\x00-\x7f]/g, flatLetter);
}

export const wordsOf = (text: string): string[] => [
  ...new Set(flatten(text).split(/\s+/).filter(Boolean)),
];

/** Where the words are in a text, from the first to the last, without any overlap. */
export function placesOf(text: string, words: string[]): [number, number][] {
  const flat = flatten(text);
  const places: [number, number][] = [];
  for (const word of words) {
    for (let at = flat.indexOf(word); at !== -1; at = flat.indexOf(word, at + word.length))
      places.push([at, at + word.length]);
  }
  places.sort(([a], [b]) => a - b);
  const apart: [number, number][] = [];
  for (const [start, end] of places) {
    const last = apart.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else apart.push([start, end]);
  }
  return apart;
}
