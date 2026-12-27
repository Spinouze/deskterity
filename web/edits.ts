/** The order of the keys does not matter, nor what is undefined. */
export function isSame(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const one = a as Record<string, unknown>;
  const two = b as Record<string, unknown>;
  return [...new Set([...Object.keys(one), ...Object.keys(two)])].every((key) =>
    isSame(one[key], two[key]),
  );
}

/** What the person changed and did not save yet stays, when the rest changes elsewhere. */
export function rebase<T extends object>(base: T, draft: T, next: T): T {
  const edited = Object.entries(draft).filter(
    ([key, value]) => !isSame(value, base[key as keyof T]),
  );
  return edited.length === 0 ? next : { ...next, ...Object.fromEntries(edited) };
}
