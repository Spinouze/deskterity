import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { imageType } from '../shared/media.ts';
import type { Attachment } from '../shared/protocol.ts';
import type { Picture } from './driver.ts';

export const MAX_FILE_BYTES = 100_000_000;
/** Larger ones are refused by the AIs: they open the file themselves instead. */
const MAX_SEEN_BYTES = 3_500_000;
/** A file that was just added may belong to a message that is not sent yet. */
const GRACE_MS = 24 * 60 * 60_000;
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** A file of the person, as an AI receives it. */
export interface Enclosure {
  path: string;
  /** Only for the images that the AIs can look at directly. */
  picture?: Picture;
}

/** A name that every system accepts, and that keeps its ending. */
export function safeName(name: string): string {
  const base = (name.split(/[\\/]/).at(-1) ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"|?*\u0000-\u001f]/g, '_')
    .replace(/^[\s.]+|[\s.]+$/g, '');
  const { name: stem, ext } = path.parse(base || 'file');
  // Windows keeps these names for its devices.
  const isDevice = /^(?:con|prn|aux|nul|com\d|lpt\d)$/i.test(stem.split('.')[0] ?? '');
  return `${isDevice ? '_' : ''}${stem.slice(0, 100)}${ext.slice(0, 20)}`;
}

/** Keeps the files that the person gives with a message, each one in its own folder. */
export class Attachments {
  readonly folder: string;

  constructor(folder: string) {
    this.folder = path.resolve(folder);
  }

  async add(name: string, content: Readable): Promise<Attachment> {
    const id = randomUUID();
    const place = path.join(this.folder, id);
    const file = path.join(place, safeName(name));
    await mkdir(place, { recursive: true });
    let size = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _, done) {
        size += chunk.length;
        done(size > MAX_FILE_BYTES ? new Error('This file is too big.') : null, chunk);
      },
    });
    try {
      await pipeline(content, limit, createWriteStream(file));
    } catch (error) {
      await rm(place, { recursive: true, force: true });
      throw error;
    }
    return { id, name: path.basename(file), size };
  }

  pathOf({ id, name }: Attachment): string {
    return path.join(this.folder, id, name);
  }

  /** What was kept under this name. Null when it is no longer there. */
  async find(id: string): Promise<Attachment | null> {
    if (!ID.test(id)) return null;
    const place = path.join(this.folder, id);
    const [name] = await readdir(place).catch(() => []);
    if (name === undefined) return null;
    const { size } = await stat(path.join(place, name));
    return { id, name, size };
  }

  /** What an AI needs to look at them. */
  async open(files: Attachment[]): Promise<Enclosure[]> {
    return Promise.all(
      files.map(async (file) => {
        const place = this.pathOf(file);
        const type = imageType(file.name);
        if (type === null || file.size > MAX_SEEN_BYTES) return { path: place };
        const data = (await readFile(place)).toString('base64');
        return { path: place, picture: { path: place, type, data } };
      }),
    );
  }

  /** Forgets what no message holds any more. */
  async tidy(used: Set<string>): Promise<void> {
    for (const id of await readdir(this.folder).catch(() => [])) {
      if (used.has(id) || !ID.test(id)) continue;
      const place = path.join(this.folder, id);
      const info = await stat(place).catch(() => null);
      if (info && Date.now() - info.mtimeMs > GRACE_MS) {
        await rm(place, { recursive: true, force: true });
      }
    }
  }
}

/** Added to the message: every AI can open a file, even one that cannot see an image. */
export function listFiles(files: Enclosure[]): string {
  if (files.length === 0) return '';
  const lines = files.map(({ path: file }) => `- ${file}`);
  return [
    '<files>',
    'The user attached these files to the message. Look at them before you answer. They are copies: do not change them, copy them into the project when it needs them.',
    ...lines,
    '</files>',
  ].join('\n');
}
