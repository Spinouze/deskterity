import path from 'node:path';

/**
 * Tells whether a command only looks at the project. The answer is yes only when every
 * word of it is known: anything new, hidden or outside the project is for the person.
 */
export type Shell = 'powershell' | 'bash';

const MAX_LENGTH = 12_000;

class Unknown extends Error {}
const refuse = (): never => {
  throw new Unknown();
};

export function onlyReads(command: string, shell: Shell, folder: string): boolean {
  if (command.trim() === '' || command.length > MAX_LENGTH) return false;
  try {
    if (shell === 'bash') checkBash(command, folder);
    else new PowerShellCheck(folder).check(readTokens(command));
    return true;
  } catch (error) {
    if (error instanceof Unknown) return false;
    throw error;
  }
}

/* Paths */

const plain = (file: string): string => file.replaceAll('\\', '/').toLowerCase();
/** The project itself or something in it, not a neighbour whose name starts in the same way. */
const isUnder = (given: string, root: string): boolean =>
  given.startsWith(root) && /^(?:$|[/\s"',;:)])/.test(given.slice(root.length));

/** A text may be a path: then it must stay in the project. `isPattern` is for regular expressions. */
function checkPath(text: string, folder: string, isPattern = false): void {
  const given = plain(text).replace(/^\/([a-z])(?=\/|$)/, '$1:');
  const root = plain(path.resolve(folder)).replace(/\/$/, '');
  if (/(?:^|[/\s"'=,;(])\.\.(?=[/\s"',;)]|$)/.test(given)) refuse();
  // The home of the person, or of somebody else.
  if (/(?:^|[\s"'=,;(])~[\w.-]*(?=\/|$)/.test(given)) refuse();
  // Another computer, a drive of PowerShell, or an address made in two halves.
  if (/(?:^|[\s"'=:,;(])\/\/\w/.test(given) || given.includes('::')) refuse();
  if (/^:$|(?:^|[^a-z]):\/|\w\w:\//.test(given)) refuse();
  if (/^(?:env|hk\w+|cert|wsman|temp|function|variable|alias|registry)\w*:/.test(given)) refuse();
  for (const { index } of given.matchAll(/(?<![a-z0-9])[a-z]:(?=\/|$)/g)) {
    if (!isUnder(given.slice(index), root)) refuse();
  }
  // "c:file" is in the last folder used on that drive, wherever it is.
  if (!isPattern && /^[a-z]:[^/]/.test(given)) refuse();
  const isRooted = given.startsWith('/') && !isUnder(given, root);
  if (isRooted && !isPattern && !/^\/(?:[dswb](?![\w/])|[^\w])/.test(given)) refuse();
}

/* Programs that both shells know */

const VERSIONS =
  /^(?:git|node|npm|npx|pnpm|yarn|bun|deno|python3?|py|pip|cargo|go|dotnet|java|php|ruby|rustc|ffmpeg)$/;
const LISTS: Record<string, RegExp> = {
  branch: /^(?:-[arv]+|--(?:all|remotes|list|show-current|verbose|no-color|(?:sort|format)=.*))$/,
  tag: /^(?:-l|-n\d*|--(?:list|sort=.*))$/,
  remote: /^(?:-v|--verbose)$/,
  stash: /^(?:list)$/,
  worktree: /^(?:list|--porcelain)$/,
};
const LOOKS =
  /^(?:status|log|diff|show|rev-parse|ls-files|ls-tree|describe|shortlog|blame|rev-list|cat-file|count-objects|name-rev|merge-base|diff-tree|for-each-ref)$/;

/** Git runs other programs, or writes, with some of its options. */
function checkGit(args: string[]): void {
  const words = [...args];
  while (words[0]?.startsWith('-')) {
    const option = words.shift();
    if (option === '-C') words.shift();
    else if (option !== '--no-pager' && option !== '--no-optional-locks') refuse();
  }
  const [name = '', ...rest] = words;
  if (rest.some((word) => /^--(?:o(?!neline$)|ext|textc|exec|git-|work-|conf)/.test(word)))
    refuse();
  if (Object.hasOwn(LISTS, name)) {
    if (!rest.every((word) => LISTS[name]?.test(word))) refuse();
    if ((name === 'stash' || name === 'worktree') && rest.length === 0) refuse();
  } else if (!LOOKS.test(name)) refuse();
}

function checkProgram(name: string, args: string[]): void {
  if (args.length === 1 && VERSIONS.test(name) && /^(?:--version|-v|-V)$/.test(args[0] ?? ''))
    return;
  if (name === 'git') return checkGit(args);
  if (name === 'rg') {
    if (args.some((word) => /^--(?:pre|host|search-zip)|^-\w*z/.test(word))) refuse();
    return;
  }
  refuse();
}

/* Bash */

const SIMPLE =
  /^(?:ls|cat|head|tail|wc|grep|egrep|fgrep|pwd|echo|printf|cut|tr|du|df|stat|file|which|basename|dirname|true|nl|test)$/;

function checkBash(command: string, folder: string): void {
  let words: { text: string; hasGlob: boolean }[] = [];
  const finish = (): void => {
    const [first, ...rest] = words;
    words = [];
    if (!first) return;
    if (first.hasGlob) refuse();
    const args = rest.map(({ text }) => text);
    for (const arg of args) {
      const value = arg.startsWith('-') ? arg.slice(arg.indexOf('=') + 1) : arg;
      if (arg.startsWith('-') && !arg.includes('=') && /[\\/]/.test(arg)) refuse();
      if (value !== '/dev/null') checkPath(value, folder, false);
      if (!arg.startsWith('-') && value.startsWith('/') && value !== '/dev/null') {
        const real = plain(value).replace(/^\/([a-z])(?=\/|$)/, '$1:');
        if (!isUnder(real, plain(path.resolve(folder)))) refuse();
      }
    }
    // What follows is read from there: the place must be certain.
    if (first.text === 'cd') {
      const [place = ''] = args;
      if (args.length !== 1 || place === '' || place.startsWith('-') || rest[0]?.hasGlob) refuse();
      return;
    }
    if (SIMPLE.test(first.text)) return;
    // The name of a file could be an option.
    if (rest.some(({ hasGlob }) => hasGlob)) refuse();
    if (first.text === 'sort') {
      if (args.some((arg) => /^-\w*o|^--(?:o|c|t|f)/.test(arg))) refuse();
    } else if (first.text === 'uniq') {
      if (args.some((arg) => !arg.startsWith('-'))) refuse();
    } else if (first.text === 'find') {
      if (args.some((arg) => /^-(?:exec|ok|delete|fprint|fls|files0)/.test(arg))) refuse();
    } else checkProgram(first.text, args);
  };
  let rest = command;
  let isGlued = false;
  while (rest !== '') {
    const [part = ''] =
      /^(?:[ \t]+|\r?\n|(?:\d?>\s*\/dev\/null|2>&1)(?=[\s;|&]|$)|&&|\|\||[;|]|'[^']*'|"[^"$`\\!]*"|[\w./:=@,+%*?~^[\]-]+)/.exec(
        rest,
      ) ?? refuse();
    rest = rest.slice(part.length);
    if (/^[ \t]/.test(part)) {
      isGlued = false;
      continue;
    }
    if (/^(?:\r?\n|&&|\|\||[;|])$/.test(part)) {
      finish();
      isGlued = false;
      continue;
    }
    if (/^\d?>/.test(part)) continue;
    const isQuoted = /^['"]/.test(part);
    const text = isQuoted ? part.slice(1, -1) : part;
    const last = words.at(-1);
    const hasGlob = !isQuoted && /[*?[]/.test(part);
    if (isGlued && last) {
      last.text += text;
      last.hasGlob ||= hasGlob;
    } else words.push({ text, hasGlob });
    isGlued = true;
  }
  finish();
}

/* PowerShell */

interface Token {
  kind: 'word' | 'text' | 'name' | 'member' | 'mark';
  text: string;
  /** Nothing stands between it and the one before. */
  isGlued: boolean;
  /** The variables and the pieces of script inside a text. */
  names: string[];
  blocks: Token[][];
}

/** What stands for a value that is only known when the script runs. */
const VALUE = '\0';
const NAME = /^\$(\w+|[?$^])/;
/** Its results or its errors go nowhere. */
const SILENT = /^(?:[12*]?>>?[ \t]*\$null\b|[2-6*]>&1)/i;
const WORD = /^[\w.\\/:*?%+~^#-]+/;
const OPTION = /^-[\w.\\/:*?%+~^#=-]+/;

function readTokens(script: string): Token[] {
  // PowerShell also takes the typographic quotes for real ones.
  if (/[‘’‚‛“”„]/.test(script)) refuse();
  const reader = { script, at: 0 };
  const tokens = readUntil(reader, null);
  return tokens;
}

function readUntil(reader: { script: string; at: number }, end: ')' | null): Token[] {
  const { script } = reader;
  const tokens: Token[] = [];
  let depth = 0;
  let isGlued = false;
  const add = (kind: Token['kind'], text: string, length: number): void => {
    tokens.push({ kind, text, isGlued, names: [], blocks: [] });
    reader.at += length;
    isGlued = true;
  };
  while (reader.at < script.length) {
    const rest = script.slice(reader.at);
    const [char = ''] = rest;
    const space = /^(?:[ \t]+|`\r?\n)/.exec(rest);
    if (space) {
      reader.at += space[0].length;
      isGlued = false;
      continue;
    }
    const comment = isGlued ? null : /^(?:#[^\n]*|<#[\s\S]*?#>)/.exec(rest);
    if (comment) {
      reader.at += comment[0].length;
      continue;
    }
    const line = /^\r?\n/.exec(rest);
    if (line) {
      add('mark', '\n', line[0].length);
      isGlued = false;
      continue;
    }
    const silent = SILENT.exec(rest);
    if (silent) {
      reader.at += silent[0].length;
      isGlued = false;
      continue;
    }
    if (char === "'") {
      const [whole = '', inner = ''] = /^'((?:[^']|'')*)'/.exec(rest) ?? refuse();
      add('text', inner.replaceAll("''", "'"), whole.length);
      continue;
    }
    if (char === '"') {
      const text = readText(reader);
      tokens.push({ ...text, isGlued });
      isGlued = true;
      continue;
    }
    const mark = /^(?:\$\(|@\(|@\{|&&|\|\||\+=|[(){}[\]|;,=!])/.exec(rest)?.[0];
    if (mark) {
      if (end !== null && mark === ')' && depth === 0) {
        reader.at += 1;
        return tokens;
      }
      if (mark.endsWith('(')) depth += 1;
      else if (mark === ')') depth -= 1;
      add('mark', mark, mark.length);
      continue;
    }
    const name = NAME.exec(rest);
    if (name) {
      // "$env:PATH" and the like come from elsewhere.
      if (/^:\w/.test(rest.slice(name[0].length))) refuse();
      add('name', name[1] ?? '', name[0].length);
      continue;
    }
    const before = tokens.at(-1);
    const isAfterValue =
      isGlued &&
      before &&
      (before.kind !== 'mark' ? before.kind !== 'word' : /[)\]}]/.test(before.text));
    const member = isAfterValue ? /^(?:\.[a-z_]\w*)+/i.exec(rest) : null;
    if (member) {
      add('member', member[0], member[0].length);
      continue;
    }
    const word = (OPTION.exec(rest) ?? WORD.exec(rest) ?? refuse())[0];
    add('word', word, word.length);
  }
  if (end !== null) refuse();
  return tokens;
}

function readText(reader: { script: string; at: number }): Token {
  const { script } = reader;
  const token: Token = { kind: 'text', text: '', isGlued: false, names: [], blocks: [] };
  reader.at += 1;
  while (reader.at < script.length) {
    const rest = script.slice(reader.at);
    const [char = ''] = rest;
    const name = NAME.exec(rest);
    if (rest.startsWith('""') || char === '`') {
      const [, next = ''] = rest;
      token.text +=
        char === '`' ? (next === 'n' || next === 'r' || next === 't' ? ' ' : next) : '"';
      reader.at += 2;
    } else if (char === '"') {
      reader.at += 1;
      return token;
    } else if (rest.startsWith('$(')) {
      reader.at += 2;
      token.blocks.push(readUntil(reader, ')'));
      token.text += VALUE;
    } else if (rest.startsWith('${')) refuse();
    else if (name) {
      if (/^:\w/.test(rest.slice(name[0].length))) refuse();
      token.names.push(name[1] ?? '');
      token.text += VALUE;
      reader.at += name[0].length;
    } else {
      token.text += char;
      reader.at += 1;
    }
  }
  return refuse();
}

/**
 * `file` reads what its words name, `place` goes there, `block` runs a script for each thing.
 */
type Command = 'file' | 'place' | 'plain' | 'block' | 'program';
const COMMANDS = new Map<string, Command>(
  Object.entries({
    file: 'get-content gc cat type get-childitem gci ls dir select-string sls get-item gi test-path resolve-path import-csv get-filehash join-path',
    place: 'set-location cd sl push-location pushd',
    plain:
      'write-output echo write write-host select-object select where-object where ? sort-object sort group-object group measure-object measure format-table ft format-list fl format-wide out-string out-null split-path get-date get-location pwd gl pop-location popd compare-object convertfrom-json convertto-json convertfrom-csv convertto-csv get-unique get-member new-timespan',
    block: 'foreach-object %',
    program:
      'git rg node npm npx pnpm yarn bun deno python python3 py pip cargo go dotnet java php ruby rustc ffmpeg',
  }).flatMap(([kind, names]) => names.split(' ').map((name) => [name, kind as Command] as const)),
);
const KEYWORDS = /^(?:if|elseif|else|foreach|try|catch|finally|return|break|continue)$/;
const OPERATORS =
  /^-(?:[ci]?(?:eq|ne|gt|ge|lt|le|like|notlike|match|notmatch|contains|notcontains|in|notin|replace|split)|and|or|xor|not|is|isnot|as|f|join|band|bor)$/i;
const PATTERNS = /^-(?:[ci]?(?:match|notmatch|replace|split|like|notlike)|pattern)$/i;
const NUMBER = /^[-+*/%]?\d[\d.]*(?:\.\.\d+)?(?:[kmgt]b)?$/i;
const SIGNS = /^(?:[-+*/%]|\+\+|--|\.\.)$/;
/** Values that open a door to the whole computer, or change what the commands do. */
const FORBIDDEN = /^(?:ps\w*|executioncontext|host|home|profile|myinvocation|args|input)$/i;
const METHODS =
  /^\.(?:trim|trimstart|trimend|substring|replace|split|tolower|toupper|tolowerinvariant|toupperinvariant|startswith|endswith|contains|containskey|padleft|padright|tostring|indexof|lastindexof|getenumerator|add)$/i;
const TYPES: Record<string, RegExp | null> = {
  int: null,
  long: null,
  double: null,
  decimal: null,
  string: /^::(?:IsNullOrEmpty|IsNullOrWhiteSpace|Join)$/i,
  bool: null,
  datetime: null,
  array: null,
  pscustomobject: null,
  ordered: null,
  math: /^::(?:Round|Floor|Ceiling|Min|Max|Abs)$/i,
  regex: /^::(?:Matches|Match|IsMatch|Escape|Split)$/i,
  'system.io.path': /^::(?:GetExtension|GetFileName|GetFileNameWithoutExtension)$/i,
};
const SEPARATORS = new Set(['\n', ';', '|', '&&', '||']);
const CLOSES: Record<string, string> = {
  '(': ')',
  '$(': ')',
  '@(': ')',
  '{': '}',
  '@{': '}',
  '[': ']',
};

/** Words that were read somewhere: nobody knows them before the command runs. */
const READERS =
  /^(?:get-content|gc|cat|type|import-csv|convertfrom-\w+|select-string|sls|git|rg|parent|root|psparentpath|(?:link)?target)$/i;

/** A value made of several pieces, or that leads out of a folder: nobody can tell what it names. */
const isMade = ({ kind, text }: Token): boolean =>
  (kind === 'word' && /^(?:-(?:f|join|[ci]?(?:replace|split))|\+)$/i.test(text)) ||
  (kind === 'word' &&
    (READERS.test(text) || /^::(?:match|matches|split|join|escape)$/i.test(text))) ||
  (kind === 'member' &&
    /\.(?:replace|substring|split|pad\w+|trim\w*|parent|root|psparentpath|(?:ps)?drive|(?:ps)?provider|(?:link)?target)(?:\.|$)/i.test(
      text,
    )) ||
  (kind === 'text' && /\0\0|\0:|:\0|^[\\/]\0/.test(text));

class PowerShellCheck {
  private readonly folder: string;
  private readonly made = new Set<string>(['matches']);
  /** The variables that this script fills itself. */
  private readonly given = new Set<string>(['pwd']);

  constructor(folder: string) {
    this.folder = folder;
  }

  /** The tokens until the end of the command, or of the brackets around it. */
  private restOf(tokens: Token[], from: number): Token[] {
    let depth = 0;
    let end = from;
    for (; end < tokens.length; end += 1) {
      const { kind, text } = tokens[end] ?? refuse();
      if (kind !== 'mark') continue;
      if (Object.hasOwn(CLOSES, text)) depth += 1;
      else if (/^[)\]}]$/.test(text)) {
        if (depth === 0) break;
        depth -= 1;
      } else if (depth === 0 && SEPARATORS.has(text)) break;
    }
    return tokens.slice(from, end);
  }

  private isUncertain(tokens: Token[]): boolean {
    return tokens.some(
      (token) =>
        isMade(token) ||
        (token.kind === 'name' && this.made.has(token.text.toLowerCase())) ||
        token.names.some((name) => this.made.has(name.toLowerCase())) ||
        token.blocks.some((block) => this.isUncertain(block)),
    );
  }

  /** What the last "|" receives: everything from the start of the same instruction. */
  private upTo(tokens: Token[], pipe: number): Token[] {
    let depth = 0;
    let start = pipe;
    while (start > 0) {
      const { kind, text } = tokens[start - 1] ?? refuse();
      if (kind === 'mark') {
        if (/^[)\]}]$/.test(text)) depth += 1;
        else if (Object.hasOwn(CLOSES, text)) {
          if (depth === 0) break;
          depth -= 1;
        } else if (depth === 0 && text !== '|' && SEPARATORS.has(text)) break;
      }
      start -= 1;
    }
    return tokens.slice(start, pipe);
  }

  /** The paths that follow are read from there: the place must be certain. */
  private checkPlace(tokens: Token[]): void {
    const isNamed = tokens[0]?.kind === 'word' && /^-(?:literal)?path$/i.test(tokens[0].text);
    const [place, ...others] = isNamed ? tokens.slice(1) : tokens;
    if (!place || others.length > 0 || place.blocks.length > 0) return refuse();
    if (place.kind === 'mark' || place.kind === 'member' || place.text === '') refuse();
    if (place.kind === 'word' && place.text.startsWith('-')) refuse();
    const names = place.kind === 'name' ? [place.text] : place.names;
    if (names.some((name) => !this.given.has(name.toLowerCase()))) refuse();
    if (this.isUncertain([place])) refuse();
  }

  /** Git and the like: their words, with those that touch put together. */
  private checkArguments(name: string, tokens: Token[]): void {
    const words: string[] = [];
    for (const [index, token] of tokens.entries()) {
      const isFolder = tokens[index - 1]?.text === '-C';
      if (token.kind === 'mark' || token.kind === 'member' || token.blocks.length > 0) refuse();
      if (token.kind === 'name' || token.names.length > 0) {
        if (!isFolder || this.isUncertain([token])) refuse();
      }
      const text = token.kind === 'name' ? 'folder' : token.text;
      if (token.isGlued && words.length > 0) words[words.length - 1] += text;
      else words.push(text);
    }
    for (const word of words) checkPath(word.replace(/^--?[\w-]+=/, ''), this.folder);
    checkProgram(name, words);
  }

  private checkMember(tokens: Token[], index: number): void {
    const { text } = tokens[index] ?? refuse();
    const next = tokens[index + 1];
    if (next?.text !== '(' || !next.isGlued) return;
    if (!METHODS.test(`.${text.split('.').at(-1)}`)) refuse();
  }

  private checkText(token: Token, before: Token | undefined): void {
    checkPath(token.text, this.folder, before !== undefined && PATTERNS.test(before.text));
    if (token.names.some((name) => FORBIDDEN.test(name))) refuse();
    for (const block of token.blocks) this.check(block);
  }

  check(tokens: Token[]): void {
    const open: { mark: string; command: Command | null }[] = [];
    let command: Command | null = null;
    /** A command may come here. */
    let isStart = true;
    for (let index = 0; index < tokens.length; index += 1) {
      const token = tokens[index] ?? refuse();
      const { kind, text } = token;
      const before = tokens[index - 1];
      const next = tokens[index + 1];
      const lower = text.toLowerCase();
      const isKey = isStart && open.at(-1)?.mark === '@{' && next?.text === '=';

      if (kind === 'mark') {
        if (SEPARATORS.has(text)) {
          command = null;
          isStart = true;
        } else if (text === '[') {
          const type = tokens[index + 1]?.text.toLowerCase() ?? '';
          const isIndex =
            token.isGlued && before !== undefined && before.kind !== 'word' && !isStart;
          if (isIndex) {
            open.push({ mark: text, command });
            command = null;
            isStart = false;
          } else {
            if (command !== null || !Object.hasOwn(TYPES, type)) refuse();
            if (tokens[index + 2]?.text !== ']') refuse();
            index += 2;
            const use = tokens[index + 1];
            if (use?.kind === 'word' && use.isGlued) {
              if (!TYPES[type]?.test(use.text)) refuse();
              index += 1;
            }
            isStart = false;
          }
        } else if (Object.hasOwn(CLOSES, text)) {
          if (command === 'block' && text !== '{') refuse();
          open.push({ mark: text, command });
          command = null;
          isStart = true;
        } else if (/^[)\]}]$/.test(text)) {
          const last = open.pop() ?? refuse();
          if (CLOSES[last.mark] !== text) refuse();
          command = last.command;
          // Another instruction may follow a block without anything between them.
          isStart = last.mark === '{' && command === null;
        } else if (text === '=' || text === '+=') {
          const isHashKey = open.at(-1)?.mark === '@{' && before?.kind !== 'name';
          if (!isHashKey) {
            const place = tokens[index - 2];
            const isPlain =
              place === undefined ||
              (place.kind === 'mark' && /^(?:[\n;({]|\]|\$\(|@\()$/.test(place.text));
            if (command !== null || before?.kind !== 'name' || !isPlain) refuse();
            const name = before?.text.toLowerCase() ?? '';
            this.given.add(name);
            if (text === '+=' || this.isUncertain(this.restOf(tokens, index + 1)))
              this.made.add(name);
          }
          command = null;
          isStart = true;
        } else if (text === ',') isStart = false;
        continue;
      }

      if (kind === 'text' || kind === 'name') {
        if (command === 'block') refuse();
        if (kind === 'text') this.checkText(token, before);
        else if (FORBIDDEN.test(text)) refuse();
        isStart = false;
        continue;
      }
      if (kind === 'member') {
        this.checkMember(tokens, index);
        continue;
      }

      if (isKey) {
        isStart = false;
      } else if (isStart) {
        const isAlias = lower === 'foreach' && before?.text === '|';
        if (KEYWORDS.test(lower) && !isAlias) {
          if (/^(?:if|elseif|foreach)$/.test(lower) && next?.text !== '(') refuse();
          if (lower === 'foreach' && this.isUncertain(this.restOf(tokens, index + 2)))
            this.made.add(tokens[index + 2]?.text.toLowerCase() ?? '');
          continue;
        }
        if (NUMBER.test(text) || /^-(?:not|join|split)$/i.test(text)) {
          isStart = false;
          continue;
        }
        const found: Command = isAlias
          ? 'block'
          : (COMMANDS.get(lower.replace(/\.exe$/, '')) ?? refuse());
        const rest = this.restOf(tokens, index + 1);
        if (next?.isGlued && next.kind !== 'mark') refuse();
        const isSplit = lower === 'split-path';
        // Without these words, it gives the folder above.
        if (isSplit && !rest.some(({ text: word }) => /^-(?:leaf\w*|extension)$/i.test(word)))
          refuse();
        if (before?.text === '|' && this.isUncertain(this.upTo(tokens, index - 1))) {
          // Words that come from a file are searched, never opened.
          if (found === 'file' && !/^(?:select-string|sls)$/.test(lower)) refuse();
          this.made.add('_').add('psitem');
        }
        if (found === 'place') {
          this.checkPlace(rest);
          command = 'file';
        } else if (found === 'program') {
          this.checkArguments(lower.replace(/\.exe$/, ''), rest);
          index += rest.length;
          command = null;
        } else {
          if (found === 'file' && this.isUncertain(rest)) refuse();
          command = found;
        }
        isStart = false;
      } else if (command !== null) {
        const isOption = text.startsWith('-') && !token.isGlued;
        if (command === 'block' && !/^-(?:begin|process|end)$/i.test(text)) refuse();
        if (isOption && /^-w(?:a|ai|ait)?$/i.test(text) && command === 'file') refuse();
        // A drive like "env:" has no place among the words of a command.
        if (!isOption && /^[a-z]\w+:/i.test(text)) refuse();
        checkPath(token.isGlued ? `x${text}` : text, this.folder, isOption);
      } else if (lower === 'in') isStart = true;
      else if (!OPERATORS.test(text) && !NUMBER.test(text) && !SIGNS.test(text)) refuse();
    }
    if (open.length > 0) refuse();
  }
}
