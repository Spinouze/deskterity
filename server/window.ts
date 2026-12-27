import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { openInBrowser } from './computer.ts';

/** The browsers that can show a page in a window of its own, without tabs. */
function candidates(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string[] {
  if (platform === 'win32') {
    const roots = [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA];
    return ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe']
      .flatMap((file) => roots.map((root) => root && path.win32.join(root, file)))
      .filter((file): file is string => Boolean(file));
  }
  if (platform === 'darwin') {
    return ['Google Chrome', 'Microsoft Edge'].map(
      (name) => `/Applications/${name}.app/Contents/MacOS/${name}`,
    );
  }
  const names = ['google-chrome', 'microsoft-edge', 'chromium', 'chromium-browser'];
  const folders = (env.PATH ?? '').split(':').filter(Boolean);
  return names.flatMap((name) => folders.map((folder) => path.posix.join(folder, name)));
}

export const findWindowBrowser = (
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  exists: (file: string) => boolean = existsSync,
): string | null => candidates(platform, env).find(exists) ?? null;

/** Without a suitable browser, a tab does the same work. */
export function openWindow(url: string): void {
  const browser = findWindowBrowser();
  if (browser === null) return openInBrowser(url);
  spawn(browser, [`--app=${url}`, '--no-first-run', '--no-default-browser-check'], {
    stdio: 'ignore',
    detached: true,
  })
    .on('error', () => openInBrowser(url))
    .unref();
}

/** A hidden program that fails would look like an icon that does nothing. */
export async function showFailure(folder: string, log: string): Promise<void> {
  const file = path.join(folder, 'problem.html');
  const page = `<!doctype html><meta charset="utf-8"><title>Deskterity</title>
<body style="font:18px/1.5 system-ui;max-width:34em;margin:3em auto;padding:0 1em">
<h1>Deskterity n’a pas pu démarrer</h1>
<p>Ferme cette fenêtre, redémarre ton ordinateur, puis réessaie. Le détail du problème est dans :</p>
<p>Deskterity could not start. Close this window, restart your computer, then try again. The details are in:</p>
<pre style="white-space:pre-wrap">${log.replace(/[&<]/g, (sign) => `&#${sign.charCodeAt(0)};`)}</pre>`;
  await writeFile(file, page, 'utf8');
  openWindow(pathToFileURL(file).href);
}

const CHECK_MS = 1000;
/** Enough to reload the page. */
export const ALONE_MS = 10_000;
/** The first window may be slow to come. */
export const START_MS = 120_000;

interface Watched {
  hasPages: () => boolean;
  isBusy: () => boolean;
}

/** Calls `quit` once the window is closed and the agents have finished. */
export function quitWhenAlone(watched: Watched, quit: () => void): void {
  let limit = START_MS;
  let alone = 0;
  const timer = setInterval(() => {
    const hasPages = watched.hasPages();
    if (hasPages) limit = ALONE_MS;
    alone = hasPages || watched.isBusy() ? 0 : alone + CHECK_MS;
    if (alone < limit) return;
    clearInterval(timer);
    quit();
  }, CHECK_MS);
}
