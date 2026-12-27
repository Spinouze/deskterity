import { existsSync } from 'node:fs';
import { lstat, readFile, readlink, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  MAX_GIT_FILES,
  type FileChange,
  type FileDiff,
  type GitAction,
  type GitFile,
  type GitProblem,
  type GitRemote,
  type GitState,
} from '../shared/protocol.ts';
import { isInside } from './computer.ts';
import { compare } from './diff.ts';
import { findGit, runQuietly, type Ran } from './git-program.ts';
import {
  holdsKey,
  isAddress,
  isSecretName,
  KEYS,
  LOG_FORMAT,
  proposalPage,
  readBranches,
  readCounts,
  readLog,
  readRemote,
  readStatus,
  REF_FORMAT,
  type Branch,
  type Entry,
  type Status,
} from './git-read.ts';
import { surroundings, withSettings } from './surroundings.ts';

const LOOK_MS = 30_000;
/** The checks of a project may take long, and so may a person who signs in. */
const ACT_MS = 10 * 60_000;
const MAX_VERSIONS = 60;
const MAX_TEXT = 2_000_000;
/** New files are read to count their lines and to look for keys. */
const MAX_INSPECTED = 300;
const MAX_INSPECTED_SIZE = 500_000;
const MAX_REMEMBERED = 5000;
const TOGETHER = 12;
const MAX_DETAIL = 3000;
/** The name of what is put aside when files go back. */
const ASIDE = 'Deskterity: put aside';
export const LIST = ['--pathspec-from-file=-', '--pathspec-file-nul'];
/** The names of Windows may be longer than what its old programs accept. */
const SETTINGS = [
  'core.fsmonitor=false',
  'core.quotePath=false',
  'core.longPaths=true',
  'protocol.ext.allow=never',
];

/** What nobody wants in the versions of a project. */
const IGNORED = `node_modules/
.venv/
__pycache__/
*.log
.DS_Store
Thumbs.db

# Keys and passwords
.env
.env.*
!.env.example
`;

export interface GitResult {
  problem: GitProblem | null;
  detail: string;
  files: string[];
  text?: string;
}
export const DONE: GitResult = { problem: null, detail: '', files: [] };

/** Where a project is: it may be a part of a larger repository. */
interface Place {
  folder: string;
  root: string;
  /** From the root to the project, with "/" at the end. Empty when they are the same. */
  prefix: string;
  /** Where Git keeps what only concerns this place. */
  store: string;
}

export class Refusal extends Error {
  readonly result: GitResult;
  constructor(problem: GitProblem, files: string[] = [], detail = '') {
    super(problem);
    this.result = { problem, files, detail };
  }
}

/** The first one that is recognised says what went wrong. */
const SIGNS: [RegExp, GitProblem][] = [
  [/already (?:checked out|used by worktree) at/i, 'in-use'],
  [/index\.lock|cannot lock ref|unable to create '.*\.lock'/i, 'locked'],
  [/ignored files would be overwritten|untracked working tree files would be/i, 'in-the-way'],
  [/would be overwritten|please commit your changes or stash/i, 'unsaved'],
  [
    /authentication failed|could not read (?:username|password)|permission denied|terminal prompts disabled|invalid username|returned error: 40[13]|host key verification|user cancel|logon failed/i,
    'login',
  ],
  [
    /could not resolve host|failed to connect|connection (?:timed out|refused|reset)|network is unreachable|unable to access/i,
    'offline',
  ],
  [
    /repository .*not found|does not appear to be a git repository|project .*could not be found|returned error: 404/i,
    'no-place',
  ],
  [/non-fast-forward|fetch first|tip of your current branch is behind/i, 'behind'],
  [/remote rejected|hook declined|protected branch|push declined/i, 'refused'],
];

export function problemOf(said: string): GitProblem {
  // GitHub says "not found" to those who may not see: it is inside a longer error of the network.
  if (/not found/i.test(said) && /repository|error: 404/i.test(said)) return 'no-place';
  return SIGNS.find(([sign]) => sign.test(said))?.[1] ?? 'failed';
}

export const isDone = ({ code }: Ran): boolean => code === 0;

/** Does the work for each thing, a few at a time. */
async function each<Item>(items: Item[], work: (item: Item) => Promise<void>): Promise<void> {
  const left = [...items];
  await Promise.all(
    Array.from({ length: TOGETHER }, async () => {
      for (let item = left.pop(); item !== undefined; item = left.pop()) await work(item);
    }),
  );
}

interface Inspected {
  size: number;
  at: number;
  lines: number;
  hasKey: boolean;
}

export interface GitOptions {
  /** The program. Null when it is not on this computer. */
  program?: string | null;
  env?: NodeJS.ProcessEnv;
}

/**
 * The versions of the projects, for the person. It uses the Git of the computer, with the
 * settings and the sign-in that the person already has: Deskterity never sees a password.
 */
export class Git {
  private readonly chosen: string | null | undefined;
  private readonly env: NodeJS.ProcessEnv;
  /** One action at a time in each repository. */
  private readonly turns = new Map<string, Promise<unknown>>();
  /** Several pages may look at once: they share the same answer. */
  private readonly looks = new Map<string, Promise<GitState>>();
  private readonly inspected = new Map<string, Inspected>();

  constructor({ program, env = process.env }: GitOptions = {}) {
    this.chosen = program;
    this.env = env;
  }

  /** Looked for each time: the person may install it meanwhile. */
  private get program(): string | null {
    return this.chosen === undefined ? findGit() : this.chosen;
  }

  look(folder: string): Promise<GitState> {
    const known = this.looks.get(folder);
    if (known) return known;
    const look = this.lookNow(folder).finally(() => this.looks.delete(folder));
    this.looks.set(folder, look);
    return look;
  }

  /** Never an answer that began before what was just done. */
  lookNow(folder: string): Promise<GitState> {
    return this.read(folder).catch((error: unknown): GitState => {
      if (error instanceof Refusal) return { kind: 'failed', detail: error.result.detail };
      throw error;
    });
  }

  private async read(folder: string): Promise<GitState> {
    if (this.program === null) return { kind: 'missing' };
    const place = await this.placeOf(folder);
    if (!place) return { kind: 'none' };
    const read = await this.reader(place);
    // Several projects may be in one repository: each one only shows its own work.
    const own = place.prefix === '' ? [] : ['--', '.'];
    const [status, refs, log, unsent, remotes, stash, names, counts, keys] = await Promise.all([
      this.statusOf(place, read),
      read(
        'for-each-ref',
        '--sort=-committerdate',
        `--format=${REF_FORMAT}`,
        'refs/heads',
        'refs/remotes',
      ),
      read('log', '-n', String(MAX_VERSIONS), `--format=${LOG_FORMAT}`, ...own),
      read('rev-list', '-n', '1000', 'HEAD', '--not', '--remotes'),
      read('remote', '-v'),
      read('stash', 'list', '-n', '1', '--format=%P%x1f%gs'),
      read('config', '-z', '--get-regexp', '^user\\.(name|email)$'),
      read(
        'diff',
        '--no-ext-diff',
        '--no-textconv',
        '--no-renames',
        '--ignore-submodules=dirty',
        '--numstat',
        '-z',
        'HEAD',
        '--',
        '.',
      ),
      read(
        'diff',
        '--no-ext-diff',
        '--no-textconv',
        '--no-renames',
        '--ignore-submodules=dirty',
        '--name-only',
        '-z',
        `-G${KEYS}`,
        'HEAD',
        '--',
        '.',
      ),
    ]);
    const branches = readBranches(refs.out.toString());
    const branch = branches.here.find(({ name }) => name === status.branch);
    const free = branches.here.filter(({ name, isOpen }) => !isOpen || name === status.branch);
    const remote = this.remoteOf(remotes.out.toString(), branch);
    const waiting = new Set(unsent.out.toString().split('\n').filter(Boolean));
    const unfinished = unfinishedIn(place.store);
    const files = await this.describe(place, status, readCounts(counts.out.toString()), keys);
    const [parents = '', title = ''] = stash.out.toString().trim().split('\x1f');
    const { head, ahead, behind } = status;
    const main = branches.main ?? (head === null ? status.branch : null);
    return {
      kind: 'ready',
      branch: status.branch,
      branches: [
        ...new Set([
          ...(status.branch === null ? [] : [status.branch]),
          ...free.map(({ name }) => name),
          ...branches.elsewhere,
        ]),
      ],
      main,
      files: files.slice(0, MAX_GIT_FILES),
      total: files.length,
      versions: readLog(log.out.toString(), waiting),
      toSend: remote === null ? 0 : branch?.remote ? ahead : waiting.size,
      toReceive: behind,
      remote,
      proposal:
        remote && branch?.remote && main !== null
          ? proposalPage(remote, branch.remoteName ?? branch.name, main)
          : null,
      unfinished,
      joinText: unfinished === 'join' ? await firstLine(path.join(place.store, 'MERGE_MSG')) : null,
      canBringBack:
        head !== null &&
        isAside(title, branches.here, status.branch) &&
        parents.split(' ')[0] === head &&
        !unfinished,
      author: authorOf(names.out.toString()),
    };
  }

  /** One file, line by line: as it is now against the last version, or in one version. */
  async file(folder: string, name: string, version: string | null): Promise<FileDiff | null> {
    const place = await this.placeOf(folder);
    if (!place) return null;
    const read = await this.reader(place);
    const changes =
      version === null
        ? (await this.statusOf(place, read)).entries
        : await this.changesIn(read, version);
    // Only what is in the list can be read: the rest is nobody's business here.
    const change = changes?.find((one) => one.path === name);
    if (!change) return null;
    const inside = place.prefix + name;
    const blob = async (from: string): Promise<Buffer> => {
      const { code, out } = await read('cat-file', 'blob', `${from}:${inside}`);
      return code === 0 ? out : Buffer.alloc(0);
    };
    const { kind } = change;
    const [old, now] = await Promise.all([
      kind === 'added' ? Buffer.alloc(0) : blob(version === null ? 'HEAD' : `${version}^1`),
      kind === 'removed'
        ? Buffer.alloc(0)
        : version === null
          ? this.contentOf(place, name)
          : blob(version),
    ]);
    const about = { path: name, kind, canRestore: true };
    if (![old, now].every(isText))
      return { ...about, isText: false, added: 0, removed: 0, lines: [] };
    return { ...about, isText: true, ...compare(old.toString(), now.toString()) };
  }

  /** The files that a version changed. Null when it does not exist. */
  async version(folder: string, version: string): Promise<FileChange[] | null> {
    const place = await this.placeOf(folder);
    return place && this.changesIn(await this.reader(place), version);
  }

  /** Never rejects because of Git: the answer says what went wrong. */
  async act(message: GitAction, isPhone = false): Promise<GitResult> {
    const { folder } = message;
    return outcomeOf(
      message.type === 'git-start'
        ? this.inTurn(folder, () => this.start(folder))
        : this.within(folder, (work) => this.perform(work, message), isPhone),
    );
  }

  /** Does something in a repository. It rejects with a `Refusal` when it cannot. */
  within<Result>(
    folder: string,
    work: (work: Work) => Promise<Result>,
    isPhone = false,
  ): Promise<Result> {
    return this.inTurn(folder, async () => work(await this.workIn(folder, isPhone)));
  }

  /** What Git answers to a question. Null when it cannot. It changes nothing. */
  async ask(folder: string, ...args: string[]): Promise<string | null> {
    const place = await this.placeOf(folder);
    if (!place) return null;
    const ran = await (await this.reader(place))(...args);
    return isDone(ran) ? ran.out.toString().trim() : null;
  }

  /** After what was already asked there. */
  private async inTurn<Result>(folder: string, work: () => Promise<Result>): Promise<Result> {
    if (this.program === null) throw new Refusal('failed');
    const key = await this.rootOf(folder);
    const turn = (this.turns.get(key) ?? Promise.resolve()).then(work);
    const rest = turn.catch(() => undefined);
    this.turns.set(key, rest);
    void rest.then(() => {
      if (this.turns.get(key) === rest) this.turns.delete(key);
    });
    return turn;
  }

  /** The repository of a project: what happens in it concerns all its folders. */
  async rootOf(folder: string): Promise<string> {
    return (this.program && (await this.placeOf(folder))?.root) || path.resolve(folder);
  }

  private async workIn(folder: string, isPhone: boolean): Promise<Work> {
    const place = await this.placeOf(folder);
    if (!place) throw new Refusal('failed');
    const read = await this.reader(place);
    const [status, ssh] = await Promise.all([
      this.statusOf(place, read),
      read('config', '--get', 'core.sshCommand'),
    ]);
    const git = this.writer(place, { isPhone, hasSsh: isDone(ssh) });
    const need = async (args: string[], input?: string): Promise<Ran> => {
      const ran = await git(args, input);
      if (!isDone(ran)) throw new Refusal(problemOf(ran.said), [], wordsOf(ran));
      return ran;
    };
    return { place, git, need, status };
  }

  private async perform(
    work: Work,
    message: Exclude<GitAction, { type: 'git-start' }>,
  ): Promise<GitResult> {
    switch (message.type) {
      case 'git-save':
        return this.save(work, message.paths, message.text);
      case 'git-discard':
        return this.discard(work, message.paths);
      case 'git-bring-back':
        return this.bringBack(work);
      case 'git-send':
        return this.send(work);
      case 'git-receive':
        return this.receive(work);
      case 'git-branch':
        return this.useBranch(work, message.name, message.isNew);
      case 'git-join':
        return this.join(work);
      case 'git-return':
        return this.returnTo(work, message.version);
      case 'git-undo':
        return this.undo(work, message.version);
      case 'git-connect':
        return this.connect(work, message.address);
      case 'git-ignore':
        return this.ignore(work, message.path);
      case 'git-name': {
        await work.need(['config', '--global', 'user.name', message.name]);
        const email = message.email || 'deskterity@localhost';
        await work.need(['config', '--global', 'user.email', email]);
        return DONE;
      }
    }
  }

  private async start(folder: string): Promise<GitResult> {
    if (await this.placeOf(folder)) return DONE;
    const place: Place = { folder, root: folder, prefix: '', store: path.join(folder, '.git') };
    const ran = await this.writer(place)(['init', '--initial-branch=main']);
    if (!isDone(ran)) throw new Refusal(problemOf(ran.said), [], wordsOf(ran));
    // One that the person or an agent already wrote stays as it is.
    await writeFile(path.join(folder, '.gitignore'), IGNORED, { flag: 'wx' }).catch(() => null);
    return DONE;
  }

  private async save(work: Work, paths: string[], text: string): Promise<GitResult> {
    const { place, need, status } = work;
    const unfinished = unfinishedIn(place.store);
    if (unfinished === 'other') throw new Refusal('failed');
    const chosen = status.entries.filter((entry) => paths.includes(entry.path));
    const names = (entries: Entry[]): string => entries.map((one) => one.path).join('\0');
    const add = async (entries: Entry[]): Promise<void> => {
      if (entries.length > 0) await need(['add', '--all', ...LIST], names(entries));
    };
    if (unfinished === 'join') {
      // Git only ends it with everything that both branches changed.
      const clashing = await this.clashesIn(place, status.entries);
      if (clashing.size > 0) throw new Refusal('clash', [...clashing]);
      await add(status.entries.filter((one) => !one.isUnknown || paths.includes(one.path)));
      await need(['commit', '--message', text]);
      return DONE;
    }
    if (chosen.length === 0) throw new Refusal('nothing');
    await add(chosen.filter(({ isLoose }) => isLoose));
    // What was prepared elsewhere for a later version stays out of this one.
    const saved = await work.git(['commit', '--only', '--message', text, ...LIST], names(chosen));
    if (isDone(saved)) return DONE;
    const problem = problemOf(saved.said);
    // Git itself says little: these are the words of a check that the project makes.
    const isCheck = problem === 'failed' && !/^(?:fatal|error):/m.test(saved.said);
    throw new Refusal(isCheck ? 'refused' : problem, [], wordsOf(saved));
  }

  private async discard({ need, status }: Work, paths: string[]): Promise<GitResult> {
    const chosen = status.entries.filter((entry) => paths.includes(entry.path));
    if (chosen.length === 0 || status.head === null) throw new Refusal('nothing');
    const names = chosen.map((one) => one.path);
    // Git only puts aside what it follows: a file that it was told to forget would be missed.
    await need(['reset', '--quiet', ...LIST], names.join('\0'));
    await need(
      ['stash', 'push', '--include-untracked', '--message', ASIDE, ...LIST],
      names.join('\0'),
    );
    return { ...DONE, files: names };
  }

  private async bringBack({ place, need, status }: Work): Promise<GitResult> {
    const { out: top } = await need(['stash', 'list', '-n', '1', '--format=%gs']);
    const { here } = await this.branchesOf(place);
    if (!isAside(top.toString().trim(), here, status.branch)) throw new Refusal('nothing');
    const { out } = await need(['stash', 'show', '--include-untracked', '--name-only', '-z']);
    const names = new Set(out.toString().split('\0').filter(Boolean));
    const busy = status.entries.map((one) => one.path).filter((name) => names.has(name));
    if (busy.length > 0) throw new Refusal('in-the-way', busy);
    await need(['stash', 'pop']);
    return { ...DONE, files: [...names] };
  }

  private async send(work: Work): Promise<GitResult> {
    const { place, need, status } = work;
    if (status.branch === null || status.head === null) throw new Refusal('nothing');
    const { remote, branch } = await this.wayOf(place, status.branch);
    if (!remote) throw new Refusal('no-place');
    const target = branch?.remote ? (branch.remoteName ?? status.branch) : status.branch;
    const way = branch?.remote ? [] : ['--set-upstream'];
    await need(['push', ...way, remote.name, `HEAD:refs/heads/${target}`]);
    return DONE;
  }

  /** Never through what the person did not save: a failure leaves everything as it was. */
  private async receive(work: Work): Promise<GitResult> {
    const { place, git, need, status } = work;
    if (status.branch === null) throw new Refusal('nothing');
    if (unfinishedIn(place.store)) throw new Refusal('unsaved');
    const { remote, branch } = await this.wayOf(place, status.branch);
    if (!remote) throw new Refusal('no-place');
    await need(['fetch', remote.name]);
    const from = `refs/remotes/${remote.name}/${branch?.remoteName ?? status.branch}`;
    const isThere = isDone(await git(['rev-parse', '--verify', '--quiet', from]));
    if (!isThere) return DONE;
    if (!branch?.remote && status.head !== null)
      await need(['branch', `--set-upstream-to=${from}`]);
    if (status.head === null) {
      await need(['merge', '--ff-only', '--no-overwrite-ignore', from]);
      return DONE;
    }
    const count = async (range: string): Promise<number> =>
      Number((await need(['rev-list', '--count', range])).out.toString());
    const [news, own] = [await count(`HEAD..${from}`), await count(`${from}..HEAD`)];
    if (news === 0) return DONE;
    if (own === 0) await need(['merge', '--ff-only', '--no-overwrite-ignore', from]);
    else {
      checkSaved(status);
      const isRelated = isDone(await git(['merge-base', 'HEAD', from]));
      await merge(work, from, isRelated ? [] : ['--allow-unrelated-histories']);
    }
    return DONE;
  }

  private async useBranch(work: Work, name: string, isNew: boolean): Promise<GitResult> {
    const { place, git, need, status } = work;
    if (unfinishedIn(place.store)) throw new Refusal('unsaved');
    // "My idea" becomes "My-idea": Git takes no space.
    const wanted = isNew ? name.replace(/\s+/g, '-') : name;
    if (wanted.startsWith('-') || !isDone(await git(['check-ref-format', '--branch', wanted])))
      throw new Refusal('bad-name');
    if (!isNew) {
      if (wanted === status.branch) return DONE;
      await need(['switch', '--no-overwrite-ignore', wanted]);
      return DONE;
    }
    const ran = await git(['switch', '--create', wanted]);
    if (isDone(ran)) return DONE;
    // With "work", there can be no "work/one": a name is a place on the disk.
    const isTaken = /already exists|cannot create|cannot lock ref/i.test(ran.said);
    throw new Refusal(isTaken ? 'name-taken' : problemOf(ran.said), [], wordsOf(ran));
  }

  private async join(work: Work): Promise<GitResult> {
    const { place, git, need, status } = work;
    const { branch } = status;
    const { main } = await this.branchesOf(place);
    if (branch === null || main === null || branch === main) throw new Refusal('nothing');
    if (unfinishedIn(place.store)) throw new Refusal('unsaved');
    checkSaved(status);
    await need(['switch', '--no-overwrite-ignore', main]);
    try {
      await merge(work, `refs/heads/${branch}`, []);
    } catch (error) {
      await git(['switch', branch]);
      throw error;
    }
    return DONE;
  }

  private async returnTo({ place, git, need, status }: Work, version: string): Promise<GitResult> {
    if (unfinishedIn(place.store)) throw new Refusal('unsaved');
    checkSaved(status);
    if (!isDone(await git(['cat-file', '-e', `${version}^{commit}`]))) throw new Refusal('nothing');
    const { out } = await need([
      'diff',
      '--no-ext-diff',
      '--no-renames',
      '--relative',
      '--name-only',
      '--diff-filter=D',
      '-z',
      version,
      'HEAD',
      '--',
      '.',
    ]);
    // Git no longer follows them, but they may still be there with something else inside.
    const gone = out.toString().split('\0').filter(Boolean);
    const inTheWay = gone.filter((name) => existsSync(path.join(place.folder, name)));
    if (inTheWay.length > 0) throw new Refusal('in-the-way', inTheWay);
    await need(['restore', `--source=${version}`, '--staged', '--worktree', '--', '.']);
    return DONE;
  }

  private async undo({ place, need, status }: Work, version: string): Promise<GitResult> {
    if (status.head !== version || unfinishedIn(place.store)) throw new Refusal('nothing');
    const { out: about } = await need(['log', '-n', '1', `--format=${LOG_FORMAT}`]);
    const { out: unsent } = await need(['rev-list', '-n', '1000', 'HEAD', '--not', '--remotes']);
    const [last] = readLog(about.toString(), new Set(unsent.toString().split('\n')));
    if (!last || last.isSent || last.isJoin) throw new Refusal('nothing');
    const hasParent = about.toString().split('\x1f')[1] !== '';
    await need(hasParent ? ['reset', '--soft', 'HEAD^1'] : ['update-ref', '-d', 'HEAD']);
    return { ...DONE, text: [last.title, last.text].filter(Boolean).join('\n\n') };
  }

  private async connect(work: Work, address: string): Promise<GitResult> {
    if (!isAddress(address)) throw new Refusal('bad-address');
    const { place, need, status } = work;
    const { remote } = await this.wayOf(place, status.branch ?? '');
    if (remote) await need(['remote', 'set-url', remote.name, address]);
    else await need(['remote', 'add', 'origin', address]);
    // Before the first version, there is nothing to send yet.
    return status.head === null ? DONE : this.send(work);
  }

  private async ignore({ place, status }: Work, name: string): Promise<GitResult> {
    const entry = status.entries.find((one) => one.path === name);
    if (!entry?.isUnknown) throw new Refusal('nothing');
    const file = path.join(place.folder, '.gitignore');
    const real = await realpath(file).catch(() => null);
    if (real && !isInside(await realpath(place.folder), real)) throw new Refusal('failed');
    const known = real ? await readFile(real, 'utf8') : '';
    const line = `/${name.replace(/[\\*?[\]!#]/g, '\\$&').replace(/ $/, '\\ ')}`;
    const gap = known === '' || known.endsWith('\n') ? '' : '\n';
    await writeFile(real ?? file, `${known}${gap}${line}\n`);
    return DONE;
  }

  private async placeOf(folder: string): Promise<Place | null> {
    const real = path.resolve(folder);
    const ran = await this.run(
      real,
      ['rev-parse', '--show-toplevel', '--show-prefix', '--absolute-git-dir'],
      surroundings(real, this.env, process.platform, true),
      LOOK_MS,
    );
    if (!isDone(ran)) {
      if (/not a git repository/i.test(ran.said)) return null;
      throw new Refusal('failed', [], wordsOf(ran));
    }
    const [root = '', prefix = '', store = ''] = ran.out.toString().split('\n');
    return { folder: real, root: path.resolve(root), prefix, store: path.resolve(store) };
  }

  /**
   * Looks without starting anything that the project itself chose: its folder may come from
   * somebody else, and Git runs the programs that are named in its settings.
   */
  private async reader({ folder }: Place): Promise<Reader> {
    const env = surroundings(folder, this.env, process.platform, true);
    const { out } = await this.run(
      folder,
      ['config', '-z', '--show-scope', '--name-only', '--get-regexp', '^filter\\.'],
      env,
      LOOK_MS,
    );
    const parts = out.toString().split('\0');
    const filters = parts.flatMap((name, index) => {
      const isOwn = index % 2 === 1 && /^(?:local|worktree)$/.test(parts[index - 1] ?? '');
      return isOwn && /\.(?:clean|smudge|process|required)$/.test(name) ? [name] : [];
    });
    // Not with "-c": a name that holds "=" would be cut there, and keep its program.
    const calm = withSettings(env, [
      ['core.hooksPath', process.platform === 'win32' ? 'NUL' : '/dev/null'],
      ['log.showSignature', 'false'],
      ...filters.map((name) => [name, name.endsWith('.required') ? 'false' : ''] as const),
    ]);
    // What is missing here is not fetched only to look: that starts programs too.
    Object.assign(calm, { GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none' });
    return (...args) => this.run(folder, ['--no-optional-locks', ...args], calm, LOOK_MS);
  }

  /** What the person asks for on purpose: the checks of the project are made as usual. */
  private writer({ folder }: Place, { isPhone = false, hasSsh = false } = {}): Work['git'] {
    const env: NodeJS.ProcessEnv = { ...surroundings(folder, this.env) };
    // A question in a console that nobody sees would wait for ever.
    if (!hasSsh && !env.GIT_SSH && !env.GIT_SSH_COMMAND)
      env.GIT_SSH_COMMAND = 'ssh -oBatchMode=yes';
    // The window that asks to sign in would open far from the person.
    if (isPhone) env.GCM_INTERACTIVE = 'never';
    return (args, input) => this.run(folder, args, env, ACT_MS, input);
  }

  private run(
    cwd: string,
    args: string[],
    env: NodeJS.ProcessEnv,
    timeout: number,
    input?: string,
  ): Promise<Ran> {
    const { GIT_DIR: _, GIT_WORK_TREE: _2, GIT_INDEX_FILE: _3, GIT_PREFIX: _4, ...rest } = env;
    return runQuietly(
      this.program ?? 'git',
      [
        '--no-pager',
        '--literal-pathspecs',
        ...SETTINGS.flatMap((setting) => ['-c', setting]),
        ...args,
      ],
      {
        cwd,
        timeout,
        ...(input === undefined ? {} : { input }),
        env: {
          ...rest,
          // Its words are read here, and no window of its own must open.
          LC_ALL: 'C.UTF-8',
          LANGUAGE: 'en',
          GIT_TERMINAL_PROMPT: '0',
          GIT_EDITOR: 'true',
          GIT_MERGE_AUTOEDIT: 'no',
        },
      },
    );
  }

  /** The names start at the project. */
  private async statusOf({ prefix }: Place, read: Reader): Promise<Status> {
    const ran = await read(
      'status',
      '--porcelain=v2',
      '--branch',
      '-z',
      '--untracked-files=all',
      '--ignore-submodules=dirty',
      '--no-renames',
      '--',
      '.',
    );
    if (!isDone(ran)) throw new Refusal(problemOf(ran.said), [], wordsOf(ran));
    const status = readStatus(ran.out.toString());
    const entries = status.entries
      .filter((entry) => entry.path.startsWith(prefix))
      .map((entry) => ({ ...entry, path: entry.path.slice(prefix.length) }));
    return { ...status, entries };
  }

  private async changesIn(read: Reader, version: string): Promise<FileChange[] | null> {
    const names = [
      'diff-tree',
      '-r',
      '--no-commit-id',
      '--no-renames',
      '--relative',
      '--name-status',
      '-z',
    ];
    const parent = await read('rev-parse', '--verify', '--quiet', `${version}^1`);
    const ran = await (isDone(parent)
      ? read(...names, `${version}^1`, version, '--', '.')
      : read(...names, '--root', version, '--', '.'));
    if (!isDone(ran)) return null;
    const parts = ran.out.toString().split('\0');
    const kinds: Record<string, FileChange['kind']> = { A: 'added', D: 'removed' };
    return parts.flatMap((letter, index) =>
      index % 2 === 0 && letter !== ''
        ? [{ path: parts[index + 1] ?? '', kind: kinds[letter] ?? 'changed' }]
        : [],
    );
  }

  private remoteOf(text: string, branch: Branch | undefined): GitRemote | null {
    const known = new Map(
      text.split('\n').flatMap((line): [string, string][] => {
        const [, name, address] = /^(\S+)\t(.*?) \(push\)/.exec(line) ?? [];
        return name && address ? [[name, address]] : [];
      }),
    );
    const name = [branch?.remote ?? '', 'origin', ...known.keys()].find((one) => known.has(one));
    return name === undefined ? null : readRemote(name, known.get(name) ?? '');
  }

  private async branchesOf(place: Place): Promise<ReturnType<typeof readBranches>> {
    const read = await this.reader(place);
    const { out } = await read(
      'for-each-ref',
      `--format=${REF_FORMAT}`,
      'refs/heads',
      'refs/remotes',
    );
    return readBranches(out.toString());
  }

  /** Where a branch goes and comes from. */
  private async wayOf(
    place: Place,
    name: string,
  ): Promise<{ remote: GitRemote | null; branch: Branch | undefined }> {
    const read = await this.reader(place);
    const [{ here }, { out }] = await Promise.all([this.branchesOf(place), read('remote', '-v')]);
    const branch = here.find((one) => one.name === name);
    return { remote: this.remoteOf(out.toString(), branch), branch };
  }

  private async describe(
    place: Place,
    { entries }: Status,
    counts: ReturnType<typeof readCounts>,
    keys: Ran,
  ): Promise<GitFile[]> {
    const withKeys = new Set(keys.out.toString().split('\0'));
    const clashing = await this.clashesIn(place, entries);
    const fresh = new Map<string, Inspected>();
    const toRead = entries.filter(({ path: name }) => !counts.has(place.prefix + name));
    await each(
      toRead.filter(({ kind }) => kind !== 'removed').slice(0, MAX_INSPECTED),
      async ({ path: name }) => {
        const seen = await this.inspect(path.join(place.folder, name));
        if (seen) fresh.set(name, seen);
      },
    );
    return entries
      .map(({ path: name, kind, isUnknown }): GitFile => {
        const seen = fresh.get(name);
        const inside = place.prefix + name;
        const isSecret =
          kind !== 'removed' && (isSecretName(name) || withKeys.has(inside) || seen?.hasKey);
        return {
          path: name,
          kind,
          ...(counts.get(inside) ?? { added: seen?.lines ?? 0, removed: 0 }),
          ...(clashing.has(name) ? { isClash: true } : {}),
          ...(isSecret ? { isSecret: true } : {}),
          ...(isUnknown ? { isUnknown: true } : {}),
        };
      })
      .sort((a, b) => (a.path < b.path ? -1 : 1));
  }

  /** The files where nobody chose yet between the two branches. */
  private async clashesIn(place: Place, entries: Entry[]): Promise<Set<string>> {
    const clashing = new Set<string>();
    await each(
      entries.filter(({ clash }) => clash !== null),
      async ({ path: name, clash }) => {
        // Git leaves marks around both texts. Without them, only the person or an agent knows.
        const hasMarks = clash === 'UU' || clash === 'AA';
        const text = hasMarks ? (await this.contentOf(place, name)).toString() : '';
        if (!hasMarks || /^<{7} /m.test(text)) clashing.add(name);
      },
    );
    return clashing;
  }

  private async inspect(file: string): Promise<Inspected | null> {
    try {
      const info = await lstat(file);
      const { size, mtimeMs: at } = info;
      if (size > MAX_INSPECTED_SIZE || !info.isFile()) return null;
      const known = this.inspected.get(file);
      if (known?.size === size && known.at === at) return known;
      const content = await readFile(file);
      const text = isText(content) ? content.toString() : '';
      const lines = text === '' ? 0 : text.replace(/\n$/, '').split('\n').length;
      const seen = { size, at, lines, hasKey: holdsKey(text) };
      if (this.inspected.size > MAX_REMEMBERED) this.inspected.clear();
      this.inspected.set(file, seen);
      return seen;
    } catch {
      return null;
    }
  }

  /** What Git would keep of a file: for a link, where it leads, and never what is there. */
  private async contentOf({ folder }: Place, name: string): Promise<Buffer> {
    const file = path.join(folder, name);
    try {
      const info = await lstat(file);
      if (info.isSymbolicLink()) return Buffer.from(await readlink(file));
      // A folder above it may be a link too.
      if (!isInside(await realpath(folder), await realpath(file))) return Buffer.alloc(0);
      return info.size > MAX_TEXT ? Buffer.alloc(1) : await readFile(file);
    } catch {
      return Buffer.alloc(0);
    }
  }
}

type Reader = (...args: string[]) => Promise<Ran>;

/** What an action needs in a repository. */
export interface Work {
  place: Place;
  git: (args: string[], input?: string) => Promise<Ran>;
  /** The same, but a failure ends everything. */
  need: (args: string[], input?: string) => Promise<Ran>;
  status: Status;
}

/** What a refusal says. Another error is not expected: it goes on. */
export const outcomeOf = (work: Promise<GitResult>): Promise<GitResult> =>
  work.catch((error: unknown) => {
    if (error instanceof Refusal) return error.result;
    throw error;
  });

/** Brings two histories together, or leaves everything as it was. */
export async function merge({ git }: Work, from: string, more: string[] = []): Promise<void> {
  const ran = await git(['merge', '--no-edit', '--no-overwrite-ignore', ...more, from]);
  if (isDone(ran)) return;
  const { out } = await git(['diff', '--name-only', '--diff-filter=U', '--relative', '-z']);
  const files = out.toString().split('\0').filter(Boolean);
  await git(['merge', '--abort']);
  if (files.length > 0 || /^CONFLICT/m.test(ran.out.toString()))
    throw new Refusal('clash', files, wordsOf(ran));
  // The files that stop it are listed one by line.
  const named = [...ran.said.matchAll(/^\t(.+)$/gm)].map(([, name = '']) => name);
  throw new Refusal(problemOf(ran.said), named, wordsOf(ran));
}

export function checkSaved({ entries }: Status): void {
  const files = entries.filter(({ isUnknown }) => !isUnknown).map((one) => one.path);
  if (files.length > 0) throw new Refusal('unsaved', files);
}

/** What was put aside here. The copies of a project share the same drawer. */
function isAside(title: string, branches: Branch[], own: string | null): boolean {
  if (!title.endsWith(ASIDE)) return false;
  const from = /^On (.+): /.exec(title.slice(0, -ASIDE.length))?.[1];
  return from === own || !branches.some(({ name, isOpen }) => isOpen && name === from);
}

const isText = (content: Buffer): boolean =>
  content.length <= MAX_TEXT && !content.subarray(0, 8000).includes(0);

/** The end of what a program said is where the reason is. */
const wordsOf = ({ out, said }: Ran): string =>
  `${said.trim() || out.toString().trim()}`.slice(-MAX_DETAIL);

export function unfinishedIn(store: string): 'join' | 'other' | null {
  const isThere = (name: string): boolean => existsSync(path.join(store, name));
  if (['rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'].some(isThere))
    return 'other';
  return isThere('MERGE_HEAD') ? 'join' : null;
}

const firstLine = async (file: string): Promise<string | null> =>
  (await readFile(file, 'utf8').catch(() => '')).split(/\r?\n/)[0] || null;

/** The latest value of each setting is the one that counts. */
function authorOf(text: string): { name: string; email: string } | null {
  const found = new Map(
    text.split('\0').map((one): [string, string] => {
      const [key = '', ...value] = one.split('\n');
      return [key, value.join('\n')];
    }),
  );
  const [name, email] = [found.get('user.name') ?? '', found.get('user.email') ?? ''];
  return name === '' && email === '' ? null : { name, email };
}
