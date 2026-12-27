import type { listSessions, query, SDKSessionInfo } from '@anthropic-ai/claude-agent-sdk';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { z } from 'zod';

/**
 * The library that talks with Claude Code belongs to Anthropic, under its own terms: the
 * installer does not hold a copy. It comes from npm, only for people who have Claude Code.
 */
const ROOT = path.join(import.meta.dirname, '..');
const PLACE = path.join('node_modules', '@anthropic-ai', 'claude-agent-sdk');
/** Written by the installer: the exact version, and the hash that proves it. */
export const COMPONENT_FILE = 'claude-component.json';
const component = z.object({
  url: z.string().startsWith('https://registry.npmjs.org/@anthropic-ai/'),
  integrity: z.string().startsWith('sha512-'),
});
const TIMEOUT_MS = 60_000;

type Query = typeof query;
let loaded: Query | null = null;
let lists: typeof listSessions | null = null;
let fetching: Promise<void> | null = null;

export const claudeQuery = (): Query | null => loaded;

/** The conversations that Claude Code keeps on this computer, from any app. */
export const listClaude = async (): Promise<SDKSessionInfo[]> => (await lists?.()) ?? [];

/** True when the library is on this computer. */
export async function loadClaudeSdk(root = ROOT): Promise<boolean> {
  const file = path.join(root, PLACE, 'sdk.mjs');
  if (loaded === null && existsSync(file)) {
    ({ query: loaded, listSessions: lists } = (await import(pathToFileURL(file).href)) as {
      query: Query;
      listSessions: typeof listSessions;
    });
  }
  return loaded !== null;
}

/** Refuses anything but the exact file that was expected. */
export async function fetchComponent(root: string, get: typeof fetch = fetch): Promise<void> {
  const { url, integrity } = component.parse(
    JSON.parse(await readFile(path.join(root, COMPONENT_FILE), 'utf8')),
  );
  const response = await get(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`npm answered ${response.status}.`);
  const archive = Buffer.from(await response.arrayBuffer());
  const hash = `sha512-${createHash('sha512').update(archive).digest('base64')}`;
  if (hash !== integrity) throw new Error('The Claude library is not the expected one.');

  const target = path.join(root, PLACE);
  await mkdir(path.dirname(target), { recursive: true });
  const work = await mkdtemp(path.join(path.dirname(target), '.new-'));
  try {
    await writeFile(path.join(work, 'sdk.tgz'), archive);
    const { SystemRoot } = process.env;
    // The one of Windows: another "tar" could read C: as the name of a computer.
    const tar = SystemRoot ? path.join(SystemRoot, 'System32', 'tar.exe') : 'tar';
    await promisify(execFile)(tar, ['-xzf', 'sdk.tgz'], { cwd: work, windowsHide: true });
    await rm(target, { recursive: true, force: true });
    await rename(path.join(work, 'package'), target);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export async function prepareClaudeSdk(): Promise<boolean> {
  if (await loadClaudeSdk()) return true;
  if (!existsSync(path.join(ROOT, COMPONENT_FILE))) return false;
  fetching ??= fetchComponent(ROOT).finally(() => {
    fetching = null;
  });
  await fetching;
  return loadClaudeSdk();
}
