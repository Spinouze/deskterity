import { copyFile, lstat, mkdir, readFile, rename, rm, statfs, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { CopyCheck, GitFile, Waiting } from '../shared/protocol.ts';
import { isFolder, isInside } from './computer.ts';
import {
  checkSaved,
  DONE,
  isDone,
  LIST,
  merge,
  Refusal,
  unfinishedIn,
  type Git,
  type GitResult,
  type Work,
} from './git.ts';
import { readSaved, replaceFile } from './saved.ts';

const saved = z.array(
  z.object({
    folder: z.string(),
    root: z.string(),
    project: z.string(),
    branch: z.string(),
    title: z.string(),
    trash: z.string().optional(),
    isLost: z.literal(true).optional(),
  }),
);

/** Another folder with the files of a project, on a branch of its own. */
export interface Copy {
  /** Where the agents work. A project may be a part of its repository. */
  folder: string;
  /** All that Git made. */
  root: string;
  project: string;
  branch: string;
  /** What is done there, in the words of the person. */
  title: string;
  /** It leaves: what remains of it is there. */
  trash?: string | undefined;
  /** The person threw its work away: its branch goes too. */
  isLost?: true | undefined;
}

/** The result of what joins a project. */
export interface Joined extends GitResult {
  /** The copy received the work of the others at the same time. */
  isRenewed: boolean;
}

const PREFIX = 'deskterity';
const MAX_NAME = 32;
const MAX_TRIES = 200;
/** What must remain free on the disk. */
const MARGIN = 300_000_000;
/** What Git leaves out, but without which most projects do not start. */
const NEEDED = /(?:^|\/)\.env(?:\.[\w.-]+)?$/i;
/** The person lists there what else a copy needs. Other tools read the same file. */
const LISTED = '.worktreeinclude';
const MAX_NEEDED = 200_000_000;
/** The program of an AI, or an antivirus, may hold a folder for a moment. */
const PATIENCE_MS = [100, 300, 800, 1500];
const RETRY_MS = [15_000, 60_000, 300_000];
/** Windows keeps these names for itself. */
const RESERVED = /^(?:con|prn|aux|nul|com\d|lpt\d)$/;

/** A name for a branch and a folder, from the words of the person. */
export function plainName(text: string): string {
  const words = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const cut = words.slice(0, MAX_NAME);
  const last = cut.lastIndexOf('-');
  const name = words.length <= MAX_NAME ? words : last > MAX_NAME / 2 ? cut.slice(0, last) : cut;
  return name === '' ? 'copy' : RESERVED.test(name) ? `${name}-copy` : name;
}

export interface CopiesOptions {
  git: Git;
  /** Where the list of the copies is kept. */
  file: string;
  /** Where they go. */
  home: string;
}

/**
 * The copies of the projects, so that several agents work at once without disturbing each other.
 * Git calls them worktrees: they share the versions of the project, but not its files.
 */
export class Copies {
  private readonly options: CopiesOptions;
  private list: Copy[] = [];
  private writes: Promise<void> = Promise.resolve();
  /** They exist before the conversation that uses them. */
  private readonly making = new Set<string>();
  private leaving: Promise<void> = Promise.resolve();
  private retry: NodeJS.Timeout | undefined;
  private tries = 0;
  /** A conversation works there, or may come back. */
  isUsed: (folder: string) => boolean = () => true;
  /** Closes what holds a folder without any use. */
  onLeave: (root: string) => void = () => undefined;

  constructor(options: CopiesOptions) {
    this.options = options;
  }

  async load(): Promise<void> {
    this.list = (await readSaved(this.options.file, saved)) ?? [];
  }

  close(): void {
    clearTimeout(this.retry);
  }

  /** The list may have been lost: a conversation still knows its copy. */
  async adopt(copy: Pick<Copy, 'folder' | 'project' | 'branch' | 'title'>): Promise<void> {
    const { folder, project, branch, title } = copy;
    if (this.find(folder) || !(await isFolder(folder))) return;
    const root = await this.options.git.rootOf(folder);
    this.list.push({ folder, project, branch, title, root });
    await this.save();
  }

  find(folder: string): Copy | undefined {
    return this.list.find((one) => one.folder === folder && one.trash === undefined);
  }

  /** Whether a copy can be made of this project, and what it would not have. */
  async check(project: string): Promise<CopyCheck> {
    const state = await this.options.git.look(project);
    if (state.kind === 'missing') return { kind: 'no-git' };
    if (state.kind !== 'ready' || state.versions.length === 0) return { kind: 'no-versions' };
    return { kind: 'ready', unsaved: state.total - state.files.filter(isKeptApart).length };
  }

  /** Makes a copy of the last version. It rejects with a `Refusal` when it cannot. */
  make(project: string, title: string): Promise<Copy> {
    return this.options.git.within(project, async (work) => {
      const { place, need, status } = work;
      if (status.head === null) throw new Refusal('nothing');
      const base = await this.baseOf(place.root);
      await checkRoom(work, base);
      const { out } = await need(['for-each-ref', '--format=%(refname:short)', 'refs/heads']);
      const branches = new Set(out.toString().toLowerCase().split('\n'));
      const name = plainName(title);
      const freeName = async (number = 1): Promise<Pick<Copy, 'root' | 'branch'>> => {
        if (number > MAX_TRIES) throw new Refusal('name-taken');
        const own = number === 1 ? name : `${name}-${number}`;
        // With a branch "deskterity", there can be no "deskterity/one".
        const branch = `${PREFIX}${branches.has(PREFIX) ? '-' : '/'}${own}`;
        const root = path.join(base, plainName(path.basename(place.root)), own);
        const isFree = !branches.has(branch) && !(await isThere(root)) && !this.making.has(root);
        return isFree ? { root, branch } : freeName(number + 1);
      };
      const { root, branch } = await freeName();
      const folder = path.join(root, ...place.prefix.split('/').filter(Boolean));
      const copy: Copy = { folder, root, project: path.resolve(project), branch, title };
      this.making.add(root);
      try {
        // First in the list: nothing is forgotten on the disk if Deskterity stops now.
        this.list.push(copy);
        await this.save();
        await mkdir(path.dirname(root), { recursive: true });
        await need(['worktree', 'add', '--no-track', '-b', branch, root, 'HEAD']);
        // The project may be a folder that no version has yet.
        if (!(await isFolder(folder))) throw new Refusal('nothing');
        await bringNeeded(work, folder);
        return copy;
      } catch (error) {
        await this.erase(copy, work, true).catch(report);
        throw error;
      } finally {
        this.making.delete(root);
      }
    });
  }

  /** Somebody took the folder away, but its branch is still there. */
  async makeAgain(copy: Copy): Promise<boolean> {
    if (await isFolder(copy.folder)) return true;
    return this.options.git
      .within(copy.project, async (work) => {
        await mkdir(path.dirname(copy.root), { recursive: true });
        await work.need(['worktree', 'add', '--force', copy.root, copy.branch]);
        await bringNeeded(work, copy.folder);
        return isFolder(copy.folder);
      })
      .catch((error: unknown) => {
        report(error);
        return false;
      });
  }

  /** What is there, and not in the project yet. Null when nobody can tell. */
  async look(copy: Copy): Promise<Waiting | null> {
    const { git } = this.options;
    const state = await git.lookNow(copy.folder);
    const head = await git.ask(copy.project, 'rev-parse', '--verify', '--quiet', 'HEAD');
    if (state.kind !== 'ready' || head === null) return null;
    const count = await git.ask(copy.folder, 'rev-list', '--count', 'HEAD', '--not', head);
    if (count === null) return null;
    const files = state.total - state.files.filter(isKeptApart).length;
    return { files, versions: Number(count) };
  }

  /** Adds the work of a copy to its project, or leaves the project as it was. */
  async join(copy: Copy, title: string, isPhone = false): Promise<Joined> {
    const { git } = this.options;
    const left = await this.keepAll(copy, title, isPhone);
    const branch = await git.ask(copy.folder, 'symbolic-ref', '--quiet', 'HEAD');
    if (branch === null) throw new Refusal('no-branch');
    const { goal, isBehind } = await git.within(
      copy.project,
      async (work) => {
        const { place, need, status } = work;
        if (status.branch === null) throw new Refusal('no-branch');
        if (unfinishedIn(place.store)) throw new Refusal('unsaved');
        const count = async (range: string): Promise<number> =>
          Number((await need(['rev-list', '--count', range])).out.toString());
        if ((await count(`HEAD..${branch}`)) === 0) throw new Refusal('nothing');
        const others = await count(`${branch}..HEAD`);
        if (others > 0) await checkClash(work, branch);
        await merge(work, branch);
        return { goal: `refs/heads/${status.branch}`, isBehind: others > 0 };
      },
      isPhone,
    );
    // The next work starts from what everybody did.
    const isRenewed =
      isBehind &&
      (await git.within(copy.folder, async (work) =>
        isDone(await work.git(['merge', '--ff-only', '--no-overwrite-ignore', goal])),
      ));
    return { ...DONE, files: left, isRenewed };
  }

  /** The conversation goes back to the project. Without `keeps`, the work is lost for good. */
  async drop(copy: Copy, keeps: boolean): Promise<void> {
    // Noted at once: another copy that leaves takes this one away at the same time.
    if (!keeps && !this.isUsed(copy.folder)) copy.isLost = true;
    await this.save();
    await this.tidy();
  }

  /** Takes away the copies that no conversation uses. Their work stays in a branch. */
  async tidy(): Promise<void> {
    await this.inTurn(async () => {
      for (const copy of [...this.list]) {
        if (this.making.has(copy.root) || this.isUsed(copy.folder)) continue;
        await this.retire(copy).catch(report);
      }
    });
    const isLeft = this.list.some(
      ({ trash, folder }) => trash !== undefined || !this.isUsed(folder),
    );
    clearTimeout(this.retry);
    const delay = RETRY_MS[this.tries];
    if (!isLeft) this.tries = 0;
    else if (delay !== undefined) {
      this.tries += 1;
      this.retry = setTimeout(() => void this.tidy(), delay).unref();
    }
  }

  private inTurn(work: () => Promise<void>): Promise<void> {
    this.leaving = this.leaving.then(work).catch(report);
    return this.leaving;
  }

  private async retire(copy: Copy): Promise<void> {
    if (copy.isLost) return this.erase(copy, null, true);
    if (copy.trash === undefined && (await isFolder(copy.root))) {
      const left = await this.keepAll(copy, copy.title, false, true);
      // What looks like a password is neither lost nor put in a version: the person decides.
      if (left.length > 0) return;
      // Work that no branch has would be lost with the folder.
      if ((await this.options.git.ask(copy.folder, 'symbolic-ref', '-q', 'HEAD')) === null) return;
    }
    await this.erase(copy, null, false);
  }

  /**
   * Saves all that is not in a version yet, but what looks like a password: their names are given.
   * `isForced`: the checks of the project do not matter, the work is only put away.
   */
  private async keepAll(
    copy: Copy,
    title: string,
    isPhone: boolean,
    isForced = false,
  ): Promise<string[]> {
    const { git } = this.options;
    const { folder } = copy;
    // The list of the changes has a limit: what is beyond it comes with the next turn.
    for (;;) {
      const state = await git.lookNow(folder);
      if (state.kind !== 'ready') {
        throw new Refusal('failed', [], state.kind === 'failed' ? state.detail : '');
      }
      const { files, unfinished, joinText } = state;
      if (unfinished === 'other') throw new Refusal('failed');
      const clashing = files.filter(({ isClash }) => isClash).map((one) => one.path);
      if (clashing.length > 0) throw new Refusal('clash', clashing);
      const paths = files.filter((one) => !isKeptApart(one)).map((one) => one.path);
      if (paths.length === 0 && unfinished === null) return this.leftOut(copy, files);
      const text = joinText ?? title;
      const { problem, detail } = await git.act({ type: 'git-save', folder, paths, text }, isPhone);
      if (problem === null) continue;
      if (!isForced || problem !== 'refused') throw new Refusal(problem, paths, detail);
      await git.within(folder, async ({ need }) => {
        await need(['add', '--all', ...LIST], paths.join('\0'));
        await need(['commit', '--no-verify', '--message', text]);
      });
    }
  }

  /** The files that stay out of the versions, but those that came from the project as they are. */
  private async leftOut(copy: Copy, files: GitFile[]): Promise<string[]> {
    const own = await Promise.all(
      files.filter(isKeptApart).map(async ({ path: name }) => {
        const [here, there] = await Promise.all(
          [copy.folder, copy.project].map((folder) =>
            readFile(path.join(folder, name)).catch(() => null),
          ),
        );
        return here && there && here.equals(there) ? [] : [name];
      }),
    );
    return own.flat();
  }

  /** Takes a copy away, with its branch when `isLost`, or when the project has all of its work. */
  private async erase(copy: Copy, work: Work | null, isLost: boolean): Promise<void> {
    const { root, branch, project } = copy;
    if (copy.trash === undefined) {
      this.onLeave(root);
      if (await isThere(root)) {
        const trash = `${root}~${Date.now().toString(36)}`;
        // All or nothing: a folder that is in use stays whole, for later.
        if (!(await this.moveAway(root, trash))) return;
        copy.trash = trash;
        await this.save();
      }
      const forget = async ({ git }: Work): Promise<void> => {
        // Only this one: the person may have worktrees of their own.
        await git(['worktree', 'remove', '--force', root]);
        const name = `refs/heads/${branch}`;
        const { code, out } = await git(['rev-list', '--count', `HEAD..${name}`]);
        const isAdded = code === 0 && out.toString().trim() === '0';
        if (isLost || isAdded) await git(['branch', '--delete', '--force', branch]);
      };
      if (work) await forget(work);
      else if (await isFolder(project))
        await this.options.git.within(project, forget).catch(report);
    }
    if (copy.trash !== undefined)
      await rm(copy.trash, { recursive: true, force: true, maxRetries: 4 });
    this.list = this.list.filter((one) => one !== copy);
    await this.save();
  }

  private async moveAway(from: string, to: string): Promise<boolean> {
    for (const pause of [0, ...PATIENCE_MS]) {
      await new Promise((resolve) => setTimeout(resolve, pause));
      const isMoved = await rename(from, to).then(
        () => true,
        () => false,
      );
      if (isMoved) return true;
    }
    return false;
  }

  /** On the same disk as the project: another one may have no room for it. */
  private async baseOf(root: string): Promise<string> {
    const { home } = this.options;
    const diskOf = (place: string): string => path.parse(path.resolve(place)).root.toLowerCase();
    if (diskOf(root) === diskOf(home)) return home;
    const beside = path.join(path.dirname(root), '.deskterity-copies');
    try {
      await mkdir(beside, { recursive: true });
      // The folder above may have versions of its own: they do not concern these.
      await writeFile(path.join(beside, '.gitignore'), '*\n');
      return beside;
    } catch {
      return home;
    }
  }

  private save(): Promise<void> {
    const { file } = this.options;
    const content = JSON.stringify(this.list, null, 2);
    this.writes = this.writes
      .then(async () => {
        await writeFile(`${file}.tmp`, content, 'utf8');
        await replaceFile(`${file}.tmp`, file);
      })
      .catch(report);
    return this.writes;
  }
}

const report = (error: unknown): void => {
  // A refusal is an answer, but nobody waits for it here.
  const { problem, detail } = error instanceof Refusal ? error.result : {};
  console.error('Deskterity:', problem === undefined ? error : `${problem} ${detail}`);
};

const isThere = (place: string): Promise<boolean> =>
  lstat(place).then(
    () => true,
    () => false,
  );

/** No version takes it by itself. */
const isKeptApart = ({ isSecret }: GitFile): boolean => isSecret === true;

/** Tells before anything is touched, since the project may hold unsaved work. */
async function checkClash({ git, status }: Work, from: string): Promise<void> {
  const { code, out } = await git([
    'merge-tree',
    '--write-tree',
    '--name-only',
    '--no-messages',
    '-z',
    'HEAD',
    from,
  ]);
  if (code === 0) return;
  // Before Git 2.38, the only way to know is to try.
  if (code !== 1) return checkSaved(status);
  const [, ...files] = out.toString().split('\0').filter(Boolean);
  throw new Refusal('clash', [...new Set(files)]);
}

async function checkRoom({ need }: Work, base: string): Promise<void> {
  const { out } = await need(['ls-tree', '-r', '-l', '-z', '--full-tree', 'HEAD']);
  let size = 0;
  for (const line of out.toString().split('\0')) {
    size += Number(/^\S+ \S+ \S+ +(\d+)\t/.exec(line)?.[1] ?? 0);
  }
  await mkdir(base, { recursive: true });
  // Some disks do not tell.
  const disk = await statfs(base).catch(() => null);
  if (disk && disk.bavail * disk.bsize < size + MARGIN) throw new Refusal('no-room');
}

/** Copies the settings that Git leaves out, and what the project lists for its copies. */
async function bringNeeded({ place, git, status }: Work, folder: string): Promise<void> {
  const ignored = ['ls-files', '--others', '--ignored', '-z'];
  const [usual, listed] = await Promise.all([
    // A folder that is left out whole is not opened: it may hold thousands of files.
    git([...ignored, '--exclude-standard', '--directory']),
    (await isThere(path.join(place.folder, LISTED)))
      ? git([...ignored, `--exclude-from=${LISTED}`])
      : null,
  ]);
  const names = (ran: typeof listed): string[] =>
    ran && isDone(ran) ? ran.out.toString().split('\0').filter(Boolean) : [];
  const unknown = status.entries.filter(({ isUnknown }) => isUnknown).map((one) => one.path);
  const wanted = [
    ...[...names(usual), ...unknown].filter((name) => NEEDED.test(name)),
    ...names(listed),
  ];
  let room = MAX_NEEDED;
  for (const name of new Set(wanted)) {
    const [from, to] = [path.join(place.folder, name), path.join(folder, name)];
    if (!isInside(folder, to)) continue;
    // A link may lead anywhere: only real files are copied, and never over another one.
    const info = await lstat(from).catch(() => null);
    if (!info?.isFile() || (await isThere(to))) continue;
    room -= info.size;
    if (room < 0) return;
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(from, to).catch(report);
  }
}
