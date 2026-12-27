import type { Media } from './protocol.ts';

/** What a browser can show, by extension. */
export const MEDIA_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.glb': 'model/gltf-binary',
  '.stl': 'model/stl',
  '.obj': 'model/obj',
};

/** An extension, as the pattern of a longer expression. */
export const MEDIA_EXTENSION = String.raw`\.(?:${Object.keys(MEDIA_TYPES)
  .map((extension) => extension.slice(1))
  .join('|')})`;

/** The images that every AI can look at, whatever its brand. */
export function imageType(file: string): string | null {
  const type = MEDIA_TYPES[/\.\w+$/.exec(file)?.[0].toLowerCase() ?? ''] ?? '';
  return /^image\/(?:png|jpeg|gif|webp)$/.test(type) ? type : null;
}

export function kindOf(file: string): Media['kind'] | null {
  const extension = /\.\w+$/.exec(file)?.[0].toLowerCase() ?? '';
  const kind = MEDIA_TYPES[extension]?.split('/')[0];
  return (kind as Media['kind'] | undefined) ?? null;
}
