import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { createHash, randomUUID } from 'node:crypto';
import { lookup } from 'node:dns';
import { createReadStream, createWriteStream } from 'node:fs';
import {
  copyFile,
  mkdir,
  open,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { get } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import path from 'node:path';
import { isFaraway } from './computer.ts';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { kindOf, MEDIA_EXTENSION, MEDIA_TYPES } from '../shared/media.ts';
import type { Activity, Media } from '../shared/protocol.ts';

const MAX_BYTES = 300_000_000;
const MAX_MEDIA = 8;
const MAX_REDIRECTS = 4;
const DOWNLOAD_MS = 90_000;
/** A file that was just made may not be on a screen yet. */
const GRACE_MS = 60 * 60_000;
export const MEDIA_NAME = new RegExp(`^[0-9a-f]{32}${MEDIA_EXTENSION}$`);

const MODEL_FILE = /\.(?:glb|stl|obj)$/i;
const MAX_ENTRIES = 3000;
const MAX_DEPTH = 4;
const MEDIA_FILE = new RegExp(`${MEDIA_EXTENSION}$`, 'i');
const MEDIA_LINK = new RegExp(
  `https://[^\\s"'<>\\\\)\\]]+?${MEDIA_EXTENSION}(?:\\?[^\\s"'<>\\\\)\\]]*)?(?=[.,;]*(?:$|[\\s"'<>\\\\)\\]]))`,
  'gi',
);

const isPrivate = new BlockList();
for (const [address, size] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const) {
  isPrivate.addSubnet(address, size, 'ipv4');
}

/** Only public addresses: a link must not reach the devices of the home. */
export function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) return !isPrivate.check(address, 'ipv4');
  // Public IPv6 addresses all start with 2 or 3. 6to4 ones can hide a private IPv4.
  return isIP(address) === 6 && /^[23]/.test(address) && !/^2002:/i.test(address);
}

const publicLookup: LookupFunction = (host, options, done) => {
  lookup(host, { ...options, all: true }, (error, addresses) => {
    if (error) return done(error, '');
    const [first] = addresses;
    if (!first || !addresses.every(({ address }) => isPublicAddress(address))) {
      return done(new Error('This address is not public.'), '');
    }
    if (options.all === true) return done(null, addresses);
    return done(null, first.address, first.family);
  });
};

function request(link: string, signal: AbortSignal, redirects = 0): Promise<IncomingMessage> {
  const url = new URL(link);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (url.protocol !== 'https:' || (isIP(host) !== 0 && !isPublicAddress(host))) {
    return Promise.reject(new Error('This address is not allowed.'));
  }
  return new Promise((resolve, reject) => {
    get(url, { signal, lookup: publicLookup }, (response) => {
      const { statusCode = 0, headers } = response;
      if (statusCode >= 300 && statusCode < 400 && headers.location && redirects < MAX_REDIRECTS) {
        response.resume();
        const next = new URL(headers.location, url).href;
        request(next, signal, redirects + 1).then(resolve, reject);
      } else if (statusCode === 200) {
        resolve(response);
      } else {
        response.resume();
        reject(new Error(`HTTP ${statusCode}`));
      }
    }).on('error', reject);
  });
}

function extensionFor(type: string | undefined): string | undefined {
  const wanted = type?.split(';', 1)[0]?.trim().toLowerCase();
  return Object.keys(MEDIA_TYPES).find((extension) => MEDIA_TYPES[extension] === wanted);
}

/** The links to images, videos and sounds in the answer of a tool. */
export function findLinks(text: string): string[] {
  // Some tools answer with JSON, where these characters may be escaped.
  const plain = text.replaceAll('\\/', '/').replaceAll('\\u0026', '&');
  // The sentence around a link may end right after it.
  return [...new Set((plain.match(MEDIA_LINK) ?? []).map((link) => link.replace(/[.,;]+$/, '')))];
}

const isInside = (file: string, folder: string): boolean => {
  const relative = path.relative(folder, file);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
};

/** The files that a text may be naming, from the most to the least precise. */
function namesIn(text: string): string[] {
  const line = text.trim();
  const pieces = [
    line,
    ...[...line.matchAll(/["'`]([^"'`]+)["'`]/g)].map((match) => match[1] ?? ''),
    ...line.split(/[\s"'`()<>[\]=,;]+/),
    ...[...line.matchAll(/(?:[a-z]:[\\/]|\/).+$/gi)].map(([rest]) => rest),
  ];
  return pieces.map((piece) => piece.replace(/[.:]$/, '')).filter((one) => MEDIA_FILE.test(one));
}

/** Programs written in C also make files called ".obj", that are not objects to look at. */
async function isProgram(file: string): Promise<boolean> {
  if (!/\.obj$/i.test(file)) return false;
  const handle = await open(file);
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(512), 0, 512, 0);
    return buffer.subarray(0, bytesRead).includes(0);
  } finally {
    await handle.close();
  }
}

/** The 3D objects that a command made: a script rarely says where they are. */
async function newModels(project: string, since: number): Promise<string[]> {
  const found: string[] = [];
  let entries = 0;
  const walk = async (folder: string, depth: number): Promise<void> => {
    for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
      entries += 1;
      if (entries > MAX_ENTRIES) return;
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        if (depth < MAX_DEPTH) await walk(file, depth + 1);
      } else if (entry.isFile() && MODEL_FILE.test(entry.name)) {
        const info = await stat(file).catch(() => null);
        if (info && Math.max(info.mtimeMs, info.ctimeMs) >= since - 1000) found.push(file);
      }
    }
  };
  await walk(project, 0);
  return found;
}

/** Keeps a copy of what the agents make, so that their screens can show it. */
export class MediaStore {
  readonly folder: string;
  /** Folders where the AIs put what they make by themselves. */
  private readonly sources: string[];
  private readonly downloads = new Map<string, Promise<string>>();

  constructor(folder: string, sources: string[] = []) {
    this.folder = path.resolve(folder);
    this.sources = [this.folder, ...sources];
  }

  /** One more account of an AI puts what it makes there. */
  lookIn(source: string): void {
    if (!this.sources.includes(source)) this.sources.push(source);
  }

  /**
   * Keeps the media of a tool, and tells the AI where they are. That line also
   * comes back with the answer of the AI, which links each media to its agent.
   */
  async keepResult(result: CallToolResult): Promise<CallToolResult> {
    const { content, structuredContent } = result;
    const texts = content.map((block) => {
      if (block.type === 'text') return block.text;
      if (block.type === 'resource' && 'text' in block.resource) return block.resource.text;
      return block.type === 'resource_link' ? block.uri : '';
    });
    if (structuredContent) texts.push(JSON.stringify(structuredContent));
    const saves = [
      ...content.map((block) => {
        if (block.type === 'image' || block.type === 'audio') {
          return this.keepData(block.data, block.mimeType);
        }
        return block.type === 'resource' && 'blob' in block.resource
          ? this.keepData(block.resource.blob, block.resource.mimeType)
          : null;
      }),
      ...findLinks(texts.join('\n')).map((link) => this.keepLink(link)),
    ].filter((save) => save !== null);

    const kept = await Promise.allSettled(saves.slice(0, MAX_MEDIA));
    for (const one of kept) {
      if (one.status === 'rejected') console.error('Deskterity: a media was not kept:', one.reason);
    }
    const files = new Set(
      kept.flatMap((one) => (one.status === 'fulfilled' && one.value ? [one.value] : [])),
    );
    if (files.size === 0) return result;
    const text = [
      'Shown to the user on your screen. Copy these files if the project needs them:',
      ...[...files].map((file) => path.join(this.folder, file)),
    ].join('\n');
    return { ...result, content: [{ type: 'text', text }, ...content] };
  }

  /** The media that an action made or read, among the files it names. */
  async collect(activity: Activity, project: string): Promise<Media[]> {
    const { kind, title, lines, at, state } = activity;
    if (state === 'error' || !['write', 'edit', 'read', 'run', 'tool'].includes(kind)) return [];
    const isFile = kind === 'write' || kind === 'edit' || kind === 'read';
    const texts = isFile ? title.split('\n') : [title, ...lines.map(({ text }) => text)];
    const found = new Map<string, Media>();
    const names = texts.flatMap(namesIn);
    if (kind === 'run') names.push(...(await newModels(project, at)));
    for (const name of new Set(names)) {
      if (found.size === MAX_MEDIA) break;
      const file = await this.keepFile(name, project, kind === 'run' ? at : 0).catch(() => null);
      const type = file === null ? null : kindOf(file);
      if (file !== null && type !== null) found.set(file, { file, kind: type });
    }
    return [...found.values()];
  }

  /** Forgets what no conversation shows any more. */
  async tidy(used: Set<string>): Promise<void> {
    await mkdir(this.folder, { recursive: true });
    this.downloads.clear();
    for (const name of await readdir(this.folder)) {
      const file = path.join(this.folder, name);
      if (used.has(name)) continue;
      const { mtimeMs, ctimeMs } = await stat(file);
      if (Date.now() - Math.max(mtimeMs, ctimeMs) > GRACE_MS) await rm(file, { force: true });
    }
  }

  private async keepData(data: string, type: string | undefined): Promise<string | null> {
    const extension = extensionFor(type);
    if (extension === undefined) return null;
    return this.keep(extension, (target) => writeFile(target, Buffer.from(data, 'base64')));
  }

  /** Links often expire, so the media is copied. Tools often repeat the same link. */
  private keepLink(link: string): Promise<string> {
    const known = this.downloads.get(link);
    if (known) return known;
    const download = this.download(link);
    this.downloads.set(link, download);
    download.catch(() => this.downloads.delete(link));
    return download;
  }

  private async download(link: string): Promise<string> {
    const signal = AbortSignal.timeout(DOWNLOAD_MS);
    const response = await request(link, signal);
    const type = response.headers['content-type'];
    const extension =
      extensionFor(type) ??
      (/octet-stream/.test(type ?? '') ? path.extname(new URL(link).pathname).toLowerCase() : '');
    if (!(extension in MEDIA_TYPES)) {
      response.destroy();
      throw new Error('This link does not lead to a media.');
    }
    let size = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _, done) {
        size += chunk.length;
        done(size > MAX_BYTES ? new Error('This file is too big.') : null, chunk);
      },
    });
    return this.keep(extension, (target) =>
      pipeline(response, limit, createWriteStream(target), { signal }),
    );
  }

  private async keepFile(name: string, project: string, since: number): Promise<string | null> {
    const wanted = path.resolve(project, name.replace(/^\/(?=[a-z]:)/i, ''));
    if (isFaraway(wanted, project)) return null;
    const file = await realpath(wanted);
    // Already kept: only the name matters.
    if (path.dirname(file) === (await realpath(this.folder).catch(() => this.folder))) {
      return MEDIA_NAME.test(path.basename(file)) ? path.basename(file) : null;
    }
    const roots = await Promise.all(
      [project, ...this.sources].map((root) => realpath(root).catch(() => root)),
    );
    if (!roots.some((root) => isInside(file, root))) return null;
    const info = await stat(file);
    // A copy keeps its former date on Windows, but not the one of its birth.
    // One second less: some disks round the time.
    const isOld = Math.max(info.mtimeMs, info.ctimeMs, info.birthtimeMs) < since - 1000;
    if (!info.isFile() || info.size === 0 || info.size > MAX_BYTES || isOld) return null;
    if (await isProgram(file)) return null;
    return this.keep(path.extname(file).toLowerCase(), (target) => copyFile(file, target));
  }

  /** The name comes from the content: the same media is only kept once. */
  private async keep(extension: string, write: (target: string) => Promise<void>): Promise<string> {
    await mkdir(this.folder, { recursive: true });
    const draft = path.join(this.folder, `${randomUUID()}.tmp`);
    try {
      await write(draft);
      const hash = createHash('sha256');
      await pipeline(createReadStream(draft), hash);
      const name = `${hash.digest('hex').slice(0, 32)}${extension}`;
      const target = path.join(this.folder, name);
      // It may be on a screen right now: Windows would refuse to replace it.
      if (!(await stat(target).catch(() => null))) await rename(draft, target);
      return name;
    } finally {
      await rm(draft, { force: true });
    }
  }
}
