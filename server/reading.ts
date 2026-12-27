import { realpath } from 'node:fs/promises';
import { isIP } from 'node:net';
import path from 'node:path';
import { isFaraway } from './computer.ts';
import type { Approvals } from '../shared/protocol.ts';
import { isPublicAddress } from './media.ts';

const isWindows = process.platform === 'win32';
/** The only command that Deskterity writes to read a file, with nothing to add to it. */
const READING = isWindows
  ? /^Get-Content -LiteralPath '((?:[^'\r\n]|'')+)' -Encoding UTF8$/
  : /^cat -- '([^'\r\n]+)'$/;

/** Without the encoding, Windows spoils the accents. */
export function readingCommand(file: string): string {
  const name = file.replace(/[\r\n]/g, ' ');
  return isWindows
    ? `Get-Content -LiteralPath '${name.replaceAll("'", "''")}' -Encoding UTF8`
    : `cat -- '${name.replaceAll("'", String.raw`'\''`)}'`;
}

/** Agents read the project freely. Anything else is asked, even another file. */
export async function readsProject(command: string, cwd: string, folder: string): Promise<boolean> {
  const [, quoted] = READING.exec(command) ?? [];
  if (quoted === undefined || path.relative(folder, cwd) !== '') return false;
  const name = quoted.replaceAll("''", "'");
  // "Env:" and the like are not files for PowerShell.
  if (name.replace(/^[a-z]:[\\/]/i, '').includes(':') || isFaraway(name, folder)) return false;
  try {
    // Real paths, because a link inside the project may lead out of it.
    const [root, file] = await Promise.all([realpath(folder), realpath(path.resolve(cwd, name))]);
    const inside = path.relative(root, file);
    return !path.isAbsolute(inside) && inside.split(path.sep)[0] !== '..';
  } catch {
    return false;
  }
}

/** Names that only mean something at home or at work. */
const HOME_NAME = /(?:^|\.)(?:localhost|local|lan|home|internal|intranet|corp|test|arpa)$/i;
/** Public names that lead to an address written in them, which may be one of this network. */
const HIDES_ADDRESS =
  /(?:^|[.-])(?:\d{1,3}[.-]){3}\d{1,3}(?:[.-]|$)|(?:^|\.)(?:(?:nip|sslip|xip)\.io|(?:localtest|lvh|vcap|traefik)\.me|lacolhost\.com)$/i;
/** Longer ones could carry what an agent read elsewhere. */
const MAX_ADDRESS = 1000;
const MAX_QUERY = 300;

/** An ordinary page of the web: reading it changes nothing and is not asked. */
export function isPublicPage(address: unknown): boolean {
  if (typeof address !== 'string' || address.length > MAX_ADDRESS || !URL.canParse(address)) {
    return false;
  }
  const { protocol, hostname, port, username, password, search } = new URL(address);
  const host = hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const isPlain = port === '' && username === '' && password === '' && search.length <= MAX_QUERY;
  if (!/^https?:$/.test(protocol) || !isPlain) return false;
  if (isIP(host) !== 0) return isPublicAddress(host);
  return host.includes('.') && !HOME_NAME.test(host) && !HIDES_ADDRESS.test(host);
}

/** The closest folder that exists already: a new file may need new folders. */
async function realFolder(file: string): Promise<string> {
  const parent = path.dirname(file);
  return realpath(parent).catch(() => (parent === file ? parent : realFolder(parent)));
}

/**
 * Hidden files that only belong to the project. The others are asked: Git, an editor or an AI
 * may start what is written in theirs.
 */
const HIDDEN =
  /^\.(?:git(?:ignore|attributes|keep)|github|env(?:\.[\w.-]+)?|editorconfig|(?:docker|npm|prettier|eslint|stylelint)ignore|(?:prettier|eslint|stylelint|babel|browserslist|swc)rc(?:\.\w+)?|(?:node|python|ruby)-version|nvmrc|htaccess|nojekyll|well-known|storybook)$/i;

/** With these modes, an agent writes in the project without a question. */
export const mayWrite = async (
  approvals: Approvals,
  files: string[],
  folder: string,
): Promise<boolean> =>
  (approvals === 'edits' || approvals === 'auto') && writesProject(files, folder);

/** True when these files are ordinary ones of the project. */
export async function writesProject(files: string[], folder: string): Promise<boolean> {
  if (files.some((name) => isFaraway(name, folder))) return false;
  try {
    const root = await realpath(folder);
    const isOrdinary = (inside: string): boolean =>
      !path.isAbsolute(inside) &&
      !inside.includes(':') &&
      inside.split(/[\\/]/).every((part) => !part.startsWith('.') || HIDDEN.test(part));
    const checks = await Promise.all(
      files.map(async (name) => {
        const file = path.resolve(folder, name);
        const real = await realpath(file).catch(() => null);
        return (
          isOrdinary(path.relative(path.resolve(folder), file)) &&
          isOrdinary(path.relative(root, real ?? (await realFolder(file))))
        );
      }),
    );
    return files.length > 0 && checks.every(Boolean);
  } catch {
    return false;
  }
}
