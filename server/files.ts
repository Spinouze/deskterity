import { spawn } from 'node:child_process';
import { lstat, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { Editor } from '../shared/protocol.ts';
import { flatten } from '../shared/words.ts';
import { openInBrowser } from './computer.ts';

/** Made again by the tools of the project, and often huge. */
export const SKIPPED =
  /^(?:\.git|\.hg|\.svn|node_modules|bower_components|\.venv|venv|__pycache__|\.next|\.nuxt|\.svelte-kit|\.cache|\.parcel-cache|\.turbo|\.vite|\.godot|\.gradle|\.dart_tool|\.pytest_cache|\.mypy_cache|target|DerivedData)$/;
const MAX_FILES = 20_000;
const MAX_SHOWN = 8;
/** The person types letter after letter: the folder is not read again each time. */
const FRESH_MS = 8000;

async function namesIn(root: string): Promise<string[]> {
  const names: string[] = [];
  const folders = [''];
  // The files near the top come first: they are looked for the most.
  for (let inside = folders.shift(); inside !== undefined; inside = folders.shift()) {
    const entries = await readdir(path.join(root, inside), { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const name = inside === '' ? entry.name : `${inside}/${entry.name}`;
      if (entry.isDirectory() && !SKIPPED.test(entry.name)) folders.push(name);
      else if (entry.isFile()) names.push(name);
    }
    if (names.length >= MAX_FILES) break;
  }
  return names;
}

/** How well a file answers to some letters. The least is the best, null when it does not. */
function rank(name: string, wanted: string): number | null {
  const flat = flatten(name);
  const own = flat.slice(flat.lastIndexOf('/') + 1);
  const depth = name.split('/').length / 100;
  if (own.startsWith(wanted)) return depth;
  if (own.includes(wanted)) return 1 + depth;
  if (flat.includes(wanted)) return 2 + depth;
  // Some letters in the right order are enough: "apts" finds "app.ts".
  let from = 0;
  for (const letter of wanted) {
    from = flat.indexOf(letter, from) + 1;
    if (from === 0) return null;
  }
  return 3 + depth;
}

export const matching = (names: string[], text: string): string[] => {
  const wanted = flatten(text);
  return names
    .flatMap((name) => {
      const place = rank(name, wanted);
      return place === null ? [] : [{ name, place }];
    })
    .toSorted((a, b) => a.place - b.place || a.name.localeCompare(b.name))
    .slice(0, MAX_SHOWN)
    .map(({ name }) => name);
};

/** Finds the files of the projects by some letters of their name. */
export class FileNames {
  private readonly known = new Map<string, { at: number; names: Promise<string[]> }>();

  async find(folder: string, text: string): Promise<string[]> {
    const now = Date.now();
    for (const [key, { at }] of this.known) if (now - at > FRESH_MS) this.known.delete(key);
    const known = this.known.get(folder) ?? { at: now, names: namesIn(folder) };
    this.known.set(folder, known);
    return matching(await known.names, text);
  }
}

/** The complete path of a file of a project. Null when it is not a file, or lies elsewhere. */
export async function fileIn(folder: string, name: string): Promise<string | null> {
  try {
    const root = await realpath(folder);
    const file = await realpath(path.join(root, name));
    const isHere = file.startsWith(root + path.sep) && (await lstat(file)).isFile();
    return isHere ? file : null;
  } catch {
    return null;
  }
}

/** These programs open a file from such an address. */
const SCHEMES: Record<Exclude<Editor, 'folder'>, string> = {
  vscode: 'vscode',
  cursor: 'cursor',
  windsurf: 'windsurf',
  zed: 'zed',
};

export const editorAddress = (file: string, editor: Exclude<Editor, 'folder'>): string =>
  `${SCHEMES[editor]}://file/${file
    .replaceAll('\\', '/')
    .replace(/^\//, '')
    .split('/')
    .map(encodeURIComponent)
    .join('/')
    .replace(/^([a-z])%3A/i, '$1:')}`;

/**
 * Shows a file in the editor of the person, or in its folder. It is never opened by its own
 * program: a script written by an AI would run.
 */
export function openFile(file: string, editor: Editor): void {
  if (editor !== 'folder') return openInBrowser(editorAddress(file, editor));
  const isWindows = process.platform === 'win32';
  const [command, args]: [string, string[]] = isWindows
    ? ['explorer.exe', [`/select,"${file}"`]]
    : process.platform === 'darwin'
      ? ['open', ['-R', file]]
      : ['xdg-open', [path.dirname(file)]];
  spawn(command, args, { stdio: 'ignore', detached: true, windowsVerbatimArguments: isWindows })
    .on('error', (error) => console.error('Deskterity:', error))
    .unref();
}
