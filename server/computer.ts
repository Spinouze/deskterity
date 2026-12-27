import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, readdir, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { FolderListing, PlaceKind } from '../shared/protocol.ts';

const isWindows = process.platform === 'win32';

/**
 * npm does not put a program in the path of Windows, only a small script that starts it. Such a
 * script needs a shell, so this finds what it starts.
 */
export function programBehind(script: string, name: string): string | null {
  const folder = path.dirname(script);
  const [, inside] = /%~?dp0%?\\(node_modules\\[^"]+)/i.exec(readFileSync(script, 'utf8')) ?? [];
  if (inside === undefined) return null;
  const target = path.join(folder, inside);
  if (/\.exe$/i.test(target)) return existsSync(target) ? target : null;
  // The package holds the real program, for each kind of computer.
  const [first = '', second = ''] = inside.split('\\').slice(1);
  const home = path.join(
    folder,
    'node_modules',
    first.startsWith('@') ? path.join(first, second) : first,
  );
  const found = readdirSync(home, { recursive: true, encoding: 'utf8' }).filter(
    (file) => path.basename(file).toLowerCase() === `${name}.exe`,
  );
  const wanted = process.arch === 'arm64' ? /aarch64|arm64/i : /x86_64|x64/i;
  const best = found.find((file) => wanted.test(file)) ?? found[0];
  return best === undefined ? null : path.join(home, best);
}

function findScript(name: string, folders: string[]): string | null {
  for (const folder of folders) {
    const script = path.join(folder, `${name}.cmd`);
    if (!existsSync(script)) continue;
    try {
      const program = programBehind(script, name);
      if (program !== null) return program;
    } catch {
      // Another one may work.
    }
  }
  return null;
}

/** Finds a program installed by the person, or the one they chose. */
export function findProgram(name: string, chosen?: string): string | null {
  const file = isWindows ? `${name}.exe` : name;
  const { LOCALAPPDATA } = process.env;
  // Where the official installers put them: a new one is not in the PATH of a running program.
  const folders = [
    path.join(os.homedir(), '.local', 'bin'),
    ...(LOCALAPPDATA ? [path.join(LOCALAPPDATA, name, 'bin')] : []),
    ...(process.env.PATH ?? '').split(path.delimiter).filter(Boolean),
    ...(LOCALAPPDATA && name === 'codex'
      ? [path.join(LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex', 'bin')]
      : []),
  ];
  const candidates = [...(chosen ? [chosen] : []), ...folders.map((f) => path.join(f, file))];
  const found = candidates.find((candidate) => existsSync(candidate));
  return found ?? (isWindows ? findScript(name, folders) : null);
}

/**
 * On another computer of the network. Only asking Windows whether it is there would already greet
 * that computer, with the name and a proof of the password of the person.
 */
export function isFaraway(file: string, home: string): boolean {
  const rootOf = (one: string): string => path.parse(one).root.toLowerCase();
  const root = rootOf(path.resolve(home, file));
  return /^[\\/]{2}/.test(root) && root !== rootOf(path.resolve(home));
}

export async function isFolder(folder: string): Promise<boolean> {
  if (!path.isAbsolute(folder)) return false;
  return stat(folder).then(
    (info) => info.isDirectory(),
    () => false,
  );
}

/** True for the folder itself too. */
export const isInside = (folder: string, file: string): boolean => {
  const relative = path.relative(folder, file);
  return !relative.startsWith('..') && !path.isAbsolute(relative);
};

type UserFolder = Exclude<PlaceKind, 'drive'>;
const SHELL_FOLDERS = String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders`;
const SHELL_NAMES: Record<UserFolder, string> = {
  desktop: 'Desktop',
  documents: 'Personal',
  downloads: '{374DE290-123F-4565-9164-39C4925E467B}',
};
const HOME_NAMES: Record<UserFolder, string> = {
  desktop: 'Desktop',
  documents: 'Documents',
  downloads: 'Downloads',
};

/** Reads where Windows really keeps the folders of the person, often in OneDrive. */
export function readShellFolder(output: string, kind: UserFolder): string | null {
  const line = output.split(/\r?\n/).find((one) => one.trim().startsWith(SHELL_NAMES[kind] + ' '));
  const value = line?.split(/\s+REG_(?:EXPAND_)?SZ\s+/)[1]?.trim();
  return value?.replace(/%(\w+)%/g, (all, name: string) => process.env[name] ?? all) ?? null;
}

let shellFolders: string | undefined;
export function userFolder(kind: UserFolder): string {
  if (isWindows && shellFolders === undefined) {
    const { stdout } = spawnSync('reg', ['query', SHELL_FOLDERS], { windowsHide: true });
    // Windows writes accents in the code page of the console: they are not trusted.
    shellFolders = String(stdout ?? '');
  }
  const found = readShellFolder(shellFolders ?? '', kind);
  return found !== null && existsSync(found) ? found : path.join(os.homedir(), HOME_NAMES[kind]);
}

/** Where the new projects go: a place that people know. */
export function projectsHome(): string {
  const documents = userFolder('documents');
  return path.join(existsSync(documents) ? documents : os.homedir(), 'Deskterity');
}

function places(): FolderListing['places'] {
  const known: { kind: PlaceKind; path: string }[] = [
    { kind: 'desktop', path: userFolder('desktop') },
    { kind: 'documents', path: userFolder('documents') },
    { kind: 'downloads', path: userFolder('downloads') },
  ];
  const letters = isWindows ? [...'CDEFGHIJKLMNOPQRSTUVWXYZ'] : [];
  const drives = letters.map((letter) => ({ kind: 'drive' as const, path: `${letter}:\\` }));
  return [...known, ...drives].filter((place) => existsSync(place.path));
}

/** Makes a folder from any name, without touching the ones that exist. */
export async function createFolder(parent: string, wanted: string): Promise<string> {
  const clean = wanted
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
    .replace(/^[. ]+|[. ]+$/g, '');
  // Windows keeps these names for itself.
  const isReserved = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean);
  const name = clean === '' || isReserved ? `Deskterity ${clean}`.trim() : clean;
  for (let count = 1; ; count += 1) {
    const folder = path.join(parent, count === 1 ? name : `${name} ${count}`);
    try {
      await mkdir(folder);
      return folder;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || count === 100) throw error;
    }
  }
}

export async function listFolder(folder: string): Promise<FolderListing | null> {
  if (!(await isFolder(folder))) return null;
  const current = path.resolve(folder);
  const parent = path.dirname(current);
  try {
    const entries = await readdir(current, { withFileTypes: true });
    return {
      path: current,
      parent: parent === current ? null : parent,
      places: places(),
      isTooWide: parent === current || isInside(current, os.homedir()),
      folders: entries
        .filter((entry) => entry.isDirectory() && !/^[.$]/.test(entry.name))
        .map((entry) => entry.name)
        .sort((a, b) => a.localeCompare(b)),
    };
  } catch {
    return null;
  }
}

/** Shows a folder to the person who asked to see it. */
export function openFolder(folder: string): void {
  const command = isWindows ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  spawn(command, [folder], { stdio: 'ignore', detached: true })
    .on('error', (error) => console.error('Deskterity:', error))
    .unref();
}

export function openInBrowser(url: string): void {
  const [command, args]: [string, string[]] = isWindows
    ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
    : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
  spawn(command, args, { stdio: 'ignore', detached: true })
    .on('error', () => console.log(url))
    .unref();
}
