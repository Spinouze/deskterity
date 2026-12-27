/**
 * What a command is for, in a few words that everybody understands. The names of commands say
 * nothing to most people, and "Allow?" is only a real question when they know what for.
 */

/** From what cannot be undone to what changes nothing. */
export const PURPOSES = [
  'delete',
  'discard',
  'send',
  'stop',
  'install',
  'download',
  'program',
  'move',
  'write',
  'branch',
  'save',
  'start',
  'build',
  'test',
  'history',
  'search',
  'look',
  'version',
] as const;
export type Purpose = (typeof PURPOSES)[number];

/** They would hide the rest: an unknown program beside them could do anything. */
const HARMLESS: ReadonlySet<Purpose> = new Set([
  'build',
  'test',
  'history',
  'search',
  'look',
  'version',
]);

const PROGRAMS: [RegExp, Purpose][] = [
  [/^(rm|del|erase|rmdir|rd|remove-\w+|ri|unlink|shred|clear-content)$/, 'delete'],
  [/^(scp|rsync|ftp|sftp|vercel|netlify|firebase|wrangler|surge)$/, 'send'],
  [/^(kill|pkill|killall|taskkill|stop-process|spps|stop-service|stop-computer)$/, 'stop'],
  [/^(winget|choco|scoop|brew|apt|apt-get|install-module|install-package|msiexec)$/, 'install'],
  [/^(curl|wget|invoke-webrequest|iwr|invoke-restmethod|irm|start-bitstransfer)$/, 'download'],
  [/^(mv|move|move-item|mi|ren|rename|rename-item|rni)$/, 'move'],
  [/^(mkdir|md|touch|cp|copy|copy-item|cpi|new-item|ni|set-content|add-content)$/, 'write'],
  [/^(out-file|tee|tee-object|ln|chmod|expand-archive|compress-archive|unzip|tar)$/, 'write'],
  [/^(vite|next|serve|http-server|nodemon|start-process|start|invoke-item|ii|open)$/, 'start'],
  [/^(vitest|jest|pytest|playwright|cypress|eslint|tsc|mocha|phpunit|ruff|mypy)$/, 'test'],
  [/^(webpack|rollup|esbuild|make|cmake|msbuild|gradle|mvn)$/, 'build'],
  [/^(grep|egrep|rg|ag|findstr|select-string|sls)$/, 'search'],
  [/^(ls|dir|cat|type|get-content|gc|get-childitem|gci|get-item|gi|head|tail|wc)$/, 'look'],
  [/^(tree|test-path|pwd|get-location|resolve-path|stat|file|less|more|du|df)$/, 'look'],
  [/^(get-filehash|get-itemproperty|find|awk|diff|cmp)$/, 'look'],
  [/^(node|python|python3|py|ruby|php|deno|bun|java|bash|sh|pwsh|powershell|cmd)$/, 'program'],
  [/^(which|get-command|gcm|ver|uname|whoami|hostname|get-computerinfo)$/, 'version'],
];

/** They only print, count or arrange what another one gives. */
const NEUTRAL = [
  /^(cd|chdir|set-location|sl|pushd|popd|push-location|pop-location|echo|printf|write-output)$/,
  /^(write-host|select-object|select|where-object|where|\?|foreach-object|%|sort-object|sort)$/,
  /^(measure-object|measure|format-\w+|ft|fl|group-object|group|out-string|out-null|out-host)$/,
  /^(convertto-\w+|convertfrom-\w+|join-path|split-path|get-date|date|uniq|cut|tr|jq)$/,
  /^(sleep|start-sleep|set|export|exit|return|true|false|clear|cls|if|else|elseif|foreach)$/,
  /^(for|while|do|then|fi|done|try|catch|finally|param|in|break|continue|\[|test|wait)$/,
];

const GIT: [RegExp, Purpose][] = [
  [/^push$/, 'send'],
  [/^(clean|rm)$/, 'delete'],
  [/^(clone|pull|fetch|submodule)$/, 'download'],
  [/^(add|commit|tag|stash|init)$/, 'save'],
  [/^restore$/, 'discard'],
  [/^(checkout|switch|merge|rebase|revert|reset|cherry-pick|worktree)$/, 'branch'],
  [/^(log|show|diff|status|blame|branch|remote|rev-parse|describe|shortlog)$/, 'history'],
  [/^(ls-files|grep|cat-file|ls-tree)$/, 'look'],
];

/** Words of Git that throw away what was not saved, or a step that was. */
function losesWork(action: string, rest: string[], words: string[]): boolean {
  const has = (...wanted: string[]): boolean => wanted.some((one) => words.includes(one));
  const force = has('-f', '--force', '--discard-changes', '--force-with-lease', '--mirror');
  switch (action) {
    case 'reset':
      return has('--hard', '--merge', '--keep');
    case 'stash':
      return rest[0] === 'drop' || rest[0] === 'clear';
    case 'restore':
      // Only taking a file out of the next step changes no file.
      return !has('--staged', '-S') || has('--worktree', '-W');
    case 'checkout':
      return force || has('--') || rest.some((word) => /^\.|[\\/]$|\.\w+$|\*/.test(word));
    case 'switch':
    case 'push':
      return force || has('--delete', '-d') || rest.some((word) => /^[+:]/.test(word));
    case 'branch':
    case 'tag':
      return words.some((word) => /^(-d|-f|--delete|--force)$/i.test(word));
    case 'worktree':
      return rest[0] === 'remove' || rest[0] === 'prune';
    case 'reflog':
      return rest[0] === 'expire' || rest[0] === 'delete';
    case 'gc':
    case 'filter-branch':
    case 'update-ref':
      return true;
    default:
      return false;
  }
}

/** A setting of Git can name a program: only the name of the person is known to be harmless. */
const OWN_NAME = /^user\.(name|email)\b/;

function ofGitConfig(rest: string[], words: string[]): Purpose | null {
  const changes = words.some((word) => /^(-e|--(unset\S*|edit|add|replace-all|re\S+))$/.test(word));
  if (rest.length <= 1 && !changes) return 'history';
  return OWN_NAME.test(rest[0] ?? '') ? 'save' : null;
}

function ofGit(words: string[]): Purpose | null {
  if (words.includes('--version')) return 'version';
  const start = words.findIndex(
    (word, at) => /^\w/.test(word) && !/^-[Cc]$/.test(words[at - 1] ?? ''),
  );
  const before = words.slice(0, start === -1 ? words.length : start);
  const isOdd = before.some(
    (word, at) =>
      /^--(config-env|exec-path)/.test(word) || (before[at - 1] === '-c' && !OWN_NAME.test(word)),
  );
  if (isOdd) return null;
  const [action = '', ...rest] = words.filter(
    (word, index) => !word.startsWith('-') && !/^-[Cc]$/.test(words[index - 1] ?? ''),
  );
  if (action === 'config') return ofGitConfig(rest, words);
  if (losesWork(action, rest, words)) return 'discard';
  if (action === 'restore') return 'save';
  if (action === 'branch' && rest.length > 0) return 'branch';
  return GIT.find(([name]) => name.test(action))?.[1] ?? null;
}

const PACKAGES = /^(npm|pnpm|yarn|pip|pip3|uv|cargo|dotnet|go|composer|gem|bundle|poetry)$/;

/** npm, pip or cargo name what they do with their next word. */
function ofPackages(program: string, words: string[]): Purpose | null {
  const [action = '', script = ''] = words.filter((word) => !word.startsWith('-'));
  if (/^(publish|login|deploy)$/.test(action)) return 'send';
  if (/^(uninstall|remove|rm|prune)$/.test(action)) return 'delete';
  if (/^(i|install|ci|add|update|upgrade|sync|get|restore|fetch|create|init)$/.test(action))
    return 'install';
  if (action === '') return program === 'yarn' ? 'install' : null;
  const name = action === 'run' || action === 'exec' ? script : action;
  if (/^(ls|list|view|outdated|audit|show|freeze|config|root|prefix|why|info)$/.test(name))
    return 'version';
  if (/deploy|publish|release/.test(name)) return 'send';
  if (/test|lint|check|clippy|vet|types/.test(name)) return 'test';
  if (/build|compile|bundle/.test(name)) return 'build';
  if (/^(start|dev|serve|preview|watch|run)/.test(name)) return 'start';
  return 'program';
}

/** The programs whose next words change everything. */
function ofOptions(program: string, words: string[]): Purpose | null {
  const all = words.join(' ');
  if (/^(python3?|py)$/.test(program)) {
    if (/^-m http\.server/.test(all)) return 'start';
    if (/^-m (pytest|unittest)/.test(all)) return 'test';
    if (/^-m pip /.test(all)) return 'install';
  }
  if (program === 'node' && /^--(test|check)\b/.test(all)) return 'test';
  if (program === 'find' && /-(delete|exec|ok|fprint|fls)/.test(all)) return 'delete';
  if (program === 'find' && /-i?name/.test(all)) return 'search';
  if (program === 'sed' || program === 'prettier')
    return /(^| )(-i|-w|--write|--in-place)/.test(all) ? 'write' : 'look';
  if ((program === 'vite' || program === 'next') && words[0] === 'build') return 'build';
  if (program === 'curl' && /(^| )(-X ?(POST|PUT|DELETE)|-d|--data\S*|-T|-F|--form)( |$)/.test(all))
    return 'send';
  if (/^(irm|iwr|invoke-\w+)$/.test(program) && /-method (post|put|delete)/i.test(all))
    return 'send';
  return null;
}

function ofWords([first = '', ...words]: string[]): Purpose | 'nothing' | null {
  const last = first.split(/[\\/]/).at(-1) ?? '';
  const program = last.toLowerCase().replace(/\.(exe|cmd|bat)$/, '');
  if (/^(sudo|env|time|nohup|\.|npx|bunx|call)$/.test(program)) {
    const rest = words.filter((word) => !/^(-y|--yes|--no-install|--)$/.test(word));
    const known = ofWords(rest);
    // It may download the program that it starts.
    return known === null ? 'program' : known;
  }
  if (program === 'xargs') {
    const from = words.findIndex((word) => !/^(-.*|\d+|\{\}|%)$/.test(word));
    return from === -1 ? 'nothing' : ofWords(words.slice(from));
  }
  if (/^(-v|--version|-version)$/i.test(words[0] ?? '') && words.length === 1) return 'version';
  if (program === '' || /^([$[(@\d-]|\.\w)/.test(first) || NEUTRAL.some((one) => one.test(program)))
    return 'nothing';
  if (program === 'git') return ofGit(words);
  if (program === 'gh')
    return /^(view|list|status|diff|checks)$/.test(words[1] ?? '') ? 'history' : 'send';
  if (PACKAGES.test(program)) return ofPackages(program, words);
  return ofOptions(program, words) ?? PROGRAMS.find(([name]) => name.test(program))?.[1] ?? null;
}

const PROGRAM_PATH = /^["'][^"']*\.(exe|cmd|bat)["']$/i;

/** A shell starts what is written in `$(…)` or between backquotes, even inside double quotes. */
function commandsIn(text: string): string[] {
  if (!text.startsWith('"')) return [];
  // In PowerShell, "`n" is only a line break.
  const found = text.matchAll(/\$\(([^)]*)\)?|`(?![0abefnrtv]\w*`)(\w[^`]+)`/g);
  return [...found].map(([, inner, old]) => inner ?? old ?? '');
}

/** The words between quotes are not commands. */
const mask = (command: string): string =>
  command
    .replace(/@'[\s\S]*?\n'@|@"[\s\S]*?\n"@/g, 'text')
    .replace(/<<-?\s*'?"?(\w+)'?"?[\s\S]*?\n\s*\1/g, '')
    .replace(/'[^'\n]*'|"(?:[^"\\`\n]|[\\`].)*"/g, (text) =>
      // A program with spaces in its path is still a program.
      PROGRAM_PATH.test(text)
        ? text.slice(1, -1).replaceAll(' ', '')
        : ['text', ...commandsIn(text)].join(';'),
    )
    .replace(/`(\w[^`\n]+)`/g, ';$1;')
    .replace(/(^|\s)#.*$/gm, '$1');

/** Puts what it says in a file. What is thrown away is not a file. */
const WRITES = /(^|[^0-9&>=-])>{1,2}\s*(?!\/dev\/null|\$null|nul\b)[\w.$/\\~]/i;

export interface Explanation {
  /** What the command does, from the riskiest. Empty when nothing is known for sure. */
  purposes: Purpose[];
  /** Every part of it is known. */
  isClear: boolean;
}

const MAX_KNOWN = 500;
/** The same commands are shown again at each change of the page. */
const known = new Map<string, Explanation>();

export function explain(command: string): Explanation {
  const before = known.get(command);
  if (before) return before;
  if (known.size >= MAX_KNOWN) known.clear();
  const found = read(command);
  known.set(command, found);
  return found;
}

function read(command: string): Explanation {
  const text = mask(command);
  const found = new Set<Purpose>();
  let isClear = true;
  for (const part of text.split(/[\n;|{}()]|&&|(?<!>)&(?!\d)/)) {
    const words = part
      .trim()
      .replace(/^\$[\w:.]+\s*(=|in\b)\s*/, '')
      .split(/\s+/);
    // `NAME=value program`, in a Unix shell.
    while (/^[A-Z_]\w*=/.test(words[0] ?? '')) words.shift();
    const purpose = ofWords(words);
    if (purpose === null || purpose === 'program') isClear = false;
    if (purpose !== null && purpose !== 'nothing') found.add(purpose);
  }
  if (WRITES.test(text)) found.add('write');
  // The script of "awk" is between quotes, and may start programs or write.
  if (/\bawk\b/.test(text) && /system\s*\(|getline|\|\s*\\?"|>\s*\\?"/.test(command))
    isClear = false;
  const purposes = PURPOSES.filter((one) => found.has(one));
  const [first] = purposes;
  // "Looks at the files" must not hide a program that nobody knows.
  if (!isClear && first !== undefined && HARMLESS.has(first)) return { purposes: [], isClear };
  return { purposes, isClear: isClear && first !== undefined };
}

const HOMES = /(^|[\s"'=])(~[\\/]|\$HOME\b|\$env:(USERPROFILE|APPDATA|LOCALAPPDATA|TEMP)\b|%\w+%)/i;

/** It names a place of the computer that is not in the project. */
export function leavesProject(command: string, folder: string): boolean {
  if (HOMES.test(command)) return true;
  const plain = (place: string): string => place.replaceAll('/', '\\').toLowerCase();
  const home = plain(folder);
  const places = command.match(/(?<!\w)[a-z]:[\\/][^\s"'`;|<>)]*/gi) ?? [];
  return places.some((place) => {
    const one = plain(place);
    // A name with a space is cut: what is read is still the start of the project.
    return !one.startsWith(home) && !home.startsWith(one) && !isProgram(command, place);
  });
}

/** The program itself may be anywhere: only what it works on counts. */
function isProgram(command: string, place: string): boolean {
  const start = command.indexOf(place);
  const end = command.slice(start).search(/["'\n;|]/);
  return /\.(exe|cmd|bat)$/i.test(command.slice(start, end === -1 ? undefined : start + end));
}
