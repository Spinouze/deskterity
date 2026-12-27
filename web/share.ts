/**
 * The server sends a whole conversation at each change. What is the same as before keeps its
 * place in memory, so that the page only draws again what really changed.
 */
export function share<T>(before: unknown, after: T): T {
  if (Object.is(before, after)) return after;
  if (typeof before !== 'object' || typeof after !== 'object' || !before || !after) return after;
  if (Array.isArray(before) !== Array.isArray(after)) return after;
  const old = before as Record<string, unknown>;
  const next = after as Record<string, unknown>;
  const keys = Object.keys(next);
  let isSame = keys.length === Object.keys(old).length;
  for (const key of keys) {
    next[key] = share(old[key], next[key]);
    if (!Object.is(next[key], old[key])) isSame = false;
  }
  return isSame ? (before as T) : after;
}
