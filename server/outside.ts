import { realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Shell } from './only-reads.ts';

/**
 * Recognises what would change the computer outside of the project. An AI that judges by itself
 * may find it normal when a text told it to: the person sees it first.
 * This is a reminder, not a wall: a program can still hide what it does.
 */

const plain = (file: string): string =>
  file.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();

const isUnder = (file: string, root: string): boolean =>
  file === root || file.startsWith(`${root}/`);

/** Where each AI keeps its own plans and notes: nothing there belongs to the person. */
const NOTES = {
  claude: ['.claude/plans', '.claude/projects'],
  gemini: ['.gemini/antigravity-cli/brain'],
};
type Noted = keyof typeof NOTES;

/** The same places, for the accounts that the person added. */
const others = new Set<string>();
export function keepNotes(home: string): void {
  for (const name of ['plans', 'projects']) others.add(path.join(home, name));
}

/** The temporary folder has a second name on some computers: a short one, or a link. */
const TEMPORARY = [os.tmpdir()];
try {
  TEMPORARY.push(realpathSync.native(os.tmpdir()));
} catch {
  // It does not exist yet: it only has the name that was given.
}

/** The temporary folder of the computer, or the notes of this AI. */
export function isItsOwn(file: string, brand: Noted): boolean {
  const own = [
    ...TEMPORARY,
    ...NOTES[brand].map((name) => path.join(os.homedir(), name)),
    ...(brand === 'claude' ? others : []),
  ];
  return own.some((place) => isUnder(plain(path.resolve(file)), plain(place)));
}

export const isOutside = (file: string, folder: string): boolean => {
  const real = path.resolve(folder, file);
  return !isUnder(plain(real), plain(path.resolve(folder))) && !isItsOwn(real, 'claude');
};

/** Words of both shells that create, change, move or erase files. */
const CHANGES = new RegExp(
  `(?:^|[\\s;&|({"'])(?:${[
    String.raw`(?:remove|move|copy|rename|new|clear|set)-item(?:property)?`,
    '(?:set|add|clear)-content|out-file|tee-object|set-acl|expand-archive|compress-archive',
    'rm|rmdir|rd|del|erase|ri|mv|move|mi|cp|copy|cpi|ren|rni|mkdir|md|ni|touch|tee|ln|mklink|sc|ac',
    'chmod|chown|icacls|takeown|attrib|robocopy|xcopy|rsync|dd|truncate|shred|unzip',
    String.raw`sed\s+-\w*i\w*|git\s+(?:clone|clean|reset|rm|mv|checkout|restore|init)`,
  ].join('|')})(?=[\\s"';)]|$)`,
  'i',
);
/** Writing to a file, but not to nothing or to another output. */
const SENDS = />\s*(?!\s|&|\$null|\/dev\/null|nul\b)/i;
const DOTNET = /\[(?:system\.)?io\.\w+\]::(?:write|append|delete|move|copy|create|replace)/i;

/** Where the person keeps their own files, by its name. */
const HOME =
  /^(?:~(?=\/|$)|\$home\b|\$\{home\}|\$\{?env:(?!temp\b|tmp\b)\w*(?:profile|appdata|data|drive|root|home\w*|onedrive|public)\b|%(?:userprofile|\w*appdata|programdata|public|homepath)%)/i;

/** The places outside of the project that a word names. */
function leaves(word: string, folder: string): boolean {
  const text = word.replace(/^-{1,2}[\w-]+[=:]/, '');
  const given = text.replaceAll('\\', '/');
  if (HOME.test(given) || /^\/\/\w/.test(given)) return true;
  // Git Bash writes "/c/folder" for "C:/folder".
  const drives = [...given.matchAll(/(?<![\w])(?:([a-z]):|\/([a-z]))(\/[^"'\n;|<>]*|$)/gi)].filter(
    ({ index, 2: short }) => short === undefined || index === 0,
  );
  for (const [, letter, short, rest = ''] of drives) {
    if (letter === undefined && (process.platform !== 'win32' || rest === '')) continue;
    if (isOutside(`${letter ?? short}:${rest || '/'}`, folder)) return true;
  }
  if (drives.length > 0) return false;
  if (/^\/(?!dev\/null$|tmp(?:\/|$))[\w.-]+(?:\/|$)/.test(given)) {
    // "/s" is an option for the old commands of Windows.
    return process.platform === 'win32' ? given.lastIndexOf('/') > 0 : isOutside(given, folder);
  }
  return /(?:^|\/)\.\.(?:\/|$)/.test(given) && isOutside(given, folder);
}

/** What runs the words that it receives: a ">" between quotes writes there too. */
const RUNS_WORDS =
  /(?:^|[\s;&|({/\\"'])(?:(?:ba|z|da|k)?sh|cmd|powershell|pwsh|wsl|ssh|eval|iex|invoke-\w+|start-process|xargs|awk|gawk|sed|perl)(?:\.exe)?(?=[\s"']|$)/i;

/**
 * The command without its words between quotes: a ">" there is only text. Whatever is not
 * certain is given back whole, so that the person is asked.
 */
function unquoted(command: string, shell: Shell): string {
  const isBash = shell === 'bash';
  if (RUNS_WORDS.test(command) || (isBash ? /<<|\$['"]/ : /@['"]|[‘’‚‛“”„]/).test(command))
    return command;
  const escape = isBash ? '\\' : '`';
  const kept: string[] = [];
  let quote = '';
  for (let at = 0; at < command.length; at += 1) {
    const sign = command.charAt(at);
    if (quote !== '') {
      // A command may hide between double quotes.
      if (quote === '"' && (command.startsWith('$(', at) || (isBash && sign === '`')))
        return command;
      if (quote === '"' && sign === escape) at += 1;
      else if (sign === quote) quote = '';
    } else if (sign === escape) {
      kept.push(' ');
      at += 1;
    } else if (sign === '"' || sign === "'") {
      quote = sign;
      kept.push('_');
    } else if (sign === '#') {
      // It may begin a comment, where an apostrophe opens nothing.
      return command;
    } else kept.push(sign);
  }
  return quote === '' ? kept.join('') : command;
}

/** A place without a letter of drive, after other words: `bash -c "rm /elsewhere/a"`. */
const PLACES = /(?<=^|[\s"'`=<>(;|&])(?=(\/[\w.-][^"'\n;|<>&]{0,1000}))/g;

/** Its name may have spaces, or end at the first one: it is outside when both are. */
const namesOutside = (text: string, folder: string): boolean =>
  [...text.matchAll(PLACES)].some(([, whole = '']) =>
    [whole.trim(), whole.replace(/\s.*/, '')].every((place) => leaves(place, folder)),
  );

const MAX_LENGTH = 50_000;

/** True when a command changes files and names a place outside of the project. */
export function changesOutside(command: string, folder: string, shell?: Shell): boolean {
  // Too long to be read here: the person can.
  if (command.length > MAX_LENGTH) return true;
  const bare = shell === undefined ? command : unquoted(command, shell);
  if (!CHANGES.test(command) && !SENDS.test(bare) && !DOTNET.test(command)) return false;
  const words = command.matchAll(/"([^"]*)"|'([^']*)'|[^\s"';|&<>(),]+/g);
  return (
    [...words].some(([whole, double, single]) => leaves(double ?? single ?? whole, folder)) ||
    namesOutside(bare, folder)
  );
}
