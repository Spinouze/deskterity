/** A page may run its own programs, but cannot leave its frame or open windows. */
export const SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-pointer-lock';

/**
 * The page alone in a tab. It stays in a frame there too: by itself, it could go to another
 * address with what it read in the project.
 */
export const framed = (address: string): string => `/page.html#${encodeURIComponent(address)}`;

/** Only a page of a project, never another site. */
export function addressIn(hash: string): string | null {
  try {
    const { href, protocol, hostname } = new URL(decodeURIComponent(hash.slice(1)));
    return protocol === 'http:' && hostname.endsWith('.localhost') ? href : null;
  } catch {
    return null;
  }
}
