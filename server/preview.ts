import { createHmac, randomBytes } from 'node:crypto';
import { readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Preview } from '../shared/protocol.ts';

const MAX_ENTRIES = 3000;
const MAX_DEPTH = 5;
const MAX_PAGES = 20;
/** What changes the look or the behaviour of a page. */
const WEB_FILE = /\.(?:html?|css|m?js|json|svg|png|jpe?g|webp|gif|avif|woff2?|glb|gltf)$/i;
const PAGE = /\.html?$/i;
/** A page that only works once a program has prepared it. */
const UNBUILT = /<script[^>]+src=["'][^"']+\.(?:tsx?|jsx|vue|svelte)["']/i;
const NEEDS_INTERNET =
  /<(?:script|link|img|video|audio|source|iframe)\b[^>]*["'=](?:https?:)?\/\/|(?:@import\s+(?:url\()?|url\(|from\s+|import\s*\(?\s*|fetch\()["'`]?https?:\/\//i;
const LABEL = /^([0-9a-f]{32})\.localhost:\d+$/;

export interface Site {
  folder: string;
  hasInternet: boolean;
}

/** An app that runs: the conversation that owns it. */
export interface AppSite {
  owner: string;
}

export type Look = Pick<Preview, 'page' | 'pages' | 'version' | 'needsInternet'>;

/**
 * The pages that agents make. Each project has a secret local address of its own,
 * so that a page can reach neither Deskterity nor another project.
 */
export class Previews {
  private readonly secret: string;
  private readonly sites = new Map<string, Site | AppSite>();

  constructor(secret: string) {
    this.secret = secret;
  }

  /** The same address from one launch to the next: pages keep what they saved. */
  static async load(file: string): Promise<Previews> {
    const known = await readFile(file, 'utf8').catch(() => '');
    if (known.length >= 32) return new Previews(known);
    const secret = randomBytes(32).toString('base64url');
    await writeFile(file, secret, { encoding: 'utf8', mode: 0o600 });
    return new Previews(secret);
  }

  addresses(folder: string): Pick<Preview, 'host' | 'onlineHost'> {
    return { host: this.open(folder, false), onlineHost: this.open(folder, true) };
  }

  /** The app of a conversation has an address apart from its pages. */
  openApp(owner: string): string {
    return this.keep(`app\n${owner}`, { owner });
  }

  siteOf(host: string | undefined): Site | AppSite | null | undefined {
    const [, label] = LABEL.exec(host ?? '') ?? [];
    return label === undefined ? undefined : (this.sites.get(label) ?? null);
  }

  private open(folder: string, hasInternet: boolean): string {
    const name = `${hasInternet ? 'online' : 'offline'}\n${path.resolve(folder)}`;
    return this.keep(name, { folder, hasInternet });
  }

  private keep(name: string, site: Site | AppSite): string {
    const label = createHmac('sha256', this.secret).update(name).digest('hex').slice(0, 32);
    this.sites.set(label, site);
    return label;
  }
}

/** The pages of a project, when something changed since then. */
export async function lookForPages(
  folder: string,
  since: number,
  current?: string,
): Promise<Look | null> {
  const found: { name: string; time: number }[] = [];
  let entries = 0;
  const walk = async (inside: string, depth: number): Promise<void> => {
    const list = await readdir(path.join(folder, inside), { withFileTypes: true }).catch(() => []);
    for (const entry of list) {
      entries += 1;
      if (entries > MAX_ENTRIES) return;
      const name = path.join(inside, entry.name);
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      if (entry.isDirectory()) {
        if (depth < MAX_DEPTH) await walk(name, depth + 1);
      } else if (entry.isFile() && WEB_FILE.test(entry.name)) {
        const info = await stat(path.join(folder, name)).catch(() => null);
        if (info) found.push({ name, time: Math.max(info.mtimeMs, info.ctimeMs) });
      }
    }
  };
  await walk('', 0);
  const newest = Math.max(0, ...found.map(({ time }) => time));
  // One second less: some disks round the time.
  if (newest < since - 1000) return null;

  const pages: { name: string; time: number; needsInternet: boolean }[] = [];
  for (const { name, time } of found.filter((one) => PAGE.test(one.name)).slice(0, 100)) {
    if (pages.length === MAX_PAGES) break;
    const text = await readFile(path.join(folder, name), 'utf8').catch(() => null);
    if (text === null || UNBUILT.test(text)) continue;
    const needsInternet = NEEDS_INTERNET.test(text);
    pages.push({ name: name.split(path.sep).join('/'), time, needsInternet });
  }
  const isNew = ({ time }: { time: number }): boolean => time >= since - 1000;
  const isIndex = ({ name }: { name: string }): boolean => /(?:^|\/)index\.html?$/i.test(name);
  const chosen =
    pages.find(({ name }) => name === current) ??
    pages.filter(isNew).find(isIndex) ??
    pages.filter(isNew).toSorted((a, b) => b.time - a.time)[0] ??
    pages.find(isIndex) ??
    pages[0];
  if (!chosen) return null;
  return {
    page: chosen.name,
    pages: pages.map(({ name }) => name),
    needsInternet: pages.filter((one) => one.needsInternet).map(({ name }) => name),
    version: `${Math.round(newest).toString(36)}-${found.length}`,
  };
}

/** The file for an address, or null. Hidden files, and what leaves the project, are refused. */
export async function fileOf(folder: string, address: string): Promise<string | null> {
  let name: string;
  try {
    name = decodeURIComponent(address);
  } catch {
    return null;
  }
  if (/[:\\\0]/.test(name) || /(?:^|\/)\./.test(name)) return null;
  try {
    const root = await realpath(folder);
    let file = await realpath(path.join(root, name));
    if ((await stat(file)).isDirectory()) file = await realpath(path.join(file, 'index.html'));
    const inside = path.relative(root, file);
    // The real name may be a hidden one, behind a link.
    if (path.isAbsolute(inside) || /(?:^|[\\/])\./.test(inside)) return null;
    return (await stat(file)).isFile() ? file : null;
  } catch {
    return null;
  }
}

const shownIn = (port: number): string =>
  `frame-ancestors http://127.0.0.1:${port} http://localhost:${port}`;

/**
 * What the page of an app may do. Its program already runs on this computer with the
 * internet, so the page keeps both: many talk to a second program beside them.
 */
export function policyForApp(host: string, port: number): string {
  const near = 'https: http://localhost:* http://127.0.0.1:*';
  return [
    `default-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval' ${near}`,
    `connect-src 'self' data: blob: ${near} ws://${host} wss: ws://localhost:* ws://127.0.0.1:*`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self' https:",
    shownIn(port),
  ].join('; ');
}

/** What a page may do. Without internet, it cannot send what it reads in the project. */
export function policyFor({ hasInternet }: Site, port: number): string {
  const online = hasInternet ? ' https:' : '';
  return [
    `default-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval'${online}`,
    `connect-src 'self' data: blob:${online}${hasInternet ? ' wss:' : ''}`,
    `frame-src 'self' blob:${online}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    shownIn(port),
  ].join('; ');
}
