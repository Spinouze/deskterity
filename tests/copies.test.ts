import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it, test as base } from 'vitest';
import { Copies, plainName, type Copy } from '../server/copies.ts';
import { findGit } from '../server/git-program.ts';
import { Git, outcomeOf } from '../server/git.ts';

const program = findGit();
const run = promisify(execFile);
const isWindows = process.platform === 'win32';

/** A project with one version, and the place of its copies. */
async function newProject(home: string) {
  const project = path.join(home, 'Mon projet');
  await mkdir(project);
  const env = {
    ...process.env,
    HOME: home,
    GIT_CONFIG_GLOBAL: path.join(home, 'settings'),
    GIT_CONFIG_NOSYSTEM: '1',
  };
  const git = new Git({ env });
  const used = new Set<string>();
  const start = async (): Promise<Copies> => {
    const copies = new Copies({
      git,
      file: path.join(home, 'copies.json'),
      home: path.join(home, 'copies'),
    });
    copies.isUsed = (folder) => used.has(folder);
    await copies.load();
    return copies;
  };
  const copies = await start();
  const raw = async (where: string, ...args: string[]): Promise<string> => {
    const name = ['-c', 'user.name=Someone', '-c', 'user.email=a@b.c'];
    return (await run(program ?? 'git', [...name, ...args], { cwd: where, env })).stdout.trim();
  };
  const write = async (where: string, name: string, text: string): Promise<void> => {
    await mkdir(path.dirname(path.join(where, name)), { recursive: true });
    await writeFile(path.join(where, name), text);
  };
  const read = (where: string, name: string): Promise<string> =>
    readFile(path.join(where, name), 'utf8');
  const make = async (title = 'Ajoute un bouton'): Promise<Copy> => {
    const copy = await copies.make(project, title);
    used.add(copy.folder);
    return copy;
  };
  const save = async (where: string, text: string): Promise<void> => {
    await raw(where, 'add', '--all');
    await raw(where, 'commit', '--quiet', '--message', text);
  };
  const branches = async (): Promise<string[]> =>
    (await raw(project, 'for-each-ref', '--format=%(refname:short)', 'refs/heads')).split('\n');
  const join = (copy: Copy) => outcomeOf(copies.join(copy, 'Un bouton'));
  await raw(project, 'init', '--quiet', '--initial-branch=main');
  await write(project, 'page.txt', 'one\ntwo\nthree\nfour\nfive\n');
  await write(project, 'other.txt', 'x\n');
  await write(project, '.gitignore', '.env\nnode_modules/\n');
  await save(project, 'First');
  return {
    home,
    project,
    git,
    copies,
    used,
    start,
    raw,
    write,
    read,
    make,
    save,
    branches,
    join,
  };
}

const withProject = base.extend<{ my: Awaited<ReturnType<typeof newProject>> }>({
  my: async ({}, use) => {
    // The short names of Windows would not be those that Git gives.
    const home = await realpath(await mkdtemp(path.join(os.tmpdir(), 'deskterity-')));
    await use(await newProject(home));
    await rm(home, { recursive: true, force: true, maxRetries: 5 });
  },
});

describe('the name of a copy', () => {
  it('comes from the words of the person', () => {
    expect(plainName('Ajoute un bouton « Été » !')).toBe('ajoute-un-bouton-ete');
    expect(plainName('Refais toute la page d’accueil avec des images')).toBe(
      'refais-toute-la-page-d-accueil',
    );
    expect(plainName('写一个网页')).toBe('copy');
    expect(plainName('Aux')).toBe('aux-copy');
    expect(plainName('a'.repeat(80))).toHaveLength(32);
  });
});

describe.skipIf(program === null).concurrent('a copy of a project', () => {
  withProject(
    'has the last version, and what the project needs to start',
    async ({ my, expect }) => {
      const { home, project, git, make, write, read, branches, copies } = my;
      await write(project, '.env', 'KEY=1');
      await write(project, 'shop/.env.local', 'KEY=2');
      await write(project, 'node_modules/lib/.env', 'no');
      await write(project, 'page.txt', 'not saved yet');
      await write(project, 'data/big.bin', 'listed');
      await write(project, '.gitignore', '.env\nnode_modules/\ndata/\n');
      await write(project, '.worktreeinclude', 'data/*.bin\n');
      // The list of the copies counts what they would not have, but not the passwords.
      expect(await copies.check(project)).toEqual({ kind: 'ready', unsaved: 3 });
      const copy = await make();
      expect(copy).toMatchObject({ branch: 'deskterity/ajoute-un-bouton', project });
      expect(copy.folder).toBe(path.join(home, 'copies', 'mon-projet', 'ajoute-un-bouton'));
      expect(await read(copy.folder, 'page.txt')).toBe('one\ntwo\nthree\nfour\nfive\n');
      expect(await read(copy.folder, '.env')).toBe('KEY=1');
      expect(await read(copy.folder, 'shop/.env.local')).toBe('KEY=2');
      expect(await read(copy.folder, 'data/big.bin')).toBe('listed');
      expect(existsSync(path.join(copy.folder, 'node_modules'))).toBe(false);
      // The project stays as it was.
      expect(await read(project, 'page.txt')).toBe('not saved yet');
      // The same words again give another one.
      const second = await make();
      expect(second.branch).toBe('deskterity/ajoute-un-bouton-2');
      expect(await branches()).toEqual([
        'deskterity/ajoute-un-bouton',
        'deskterity/ajoute-un-bouton-2',
        'main',
      ]);
      // A branch that is open elsewhere cannot be chosen in the project.
      expect(await git.look(project)).toMatchObject({ kind: 'ready', branches: ['main'] });
      const act = { type: 'git-branch', folder: project, name: copy.branch, isNew: false } as const;
      expect(await git.act({ ...act })).toMatchObject({ problem: 'in-use' });
    },
  );

  withProject('needs a version to start from', async ({ my, expect }) => {
    const { home, copies, write, raw } = my;
    const empty = path.join(home, 'empty');
    await write(empty, 'a.txt', 'a');
    expect(await copies.check(empty)).toEqual({ kind: 'no-versions' });
    await expect(copies.make(empty, 'x')).rejects.toMatchObject({ message: 'failed' });
    await raw(empty, 'init', '--quiet');
    expect(await copies.check(empty)).toEqual({ kind: 'no-versions' });
    await expect(copies.make(empty, 'x')).rejects.toMatchObject({ message: 'nothing' });
  });

  withProject('joins the project, where unsaved work stays', async ({ my, expect }) => {
    const { project, copies, make, write, read, join, git } = my;
    const copy = await make();
    expect(await copies.look(copy)).toEqual({ files: 0, versions: 0 });
    expect(await join(copy)).toMatchObject({ problem: 'nothing' });
    await write(copy.folder, 'page.txt', 'ONE\ntwo\nthree\nfour\nfive\n');
    await write(copy.folder, 'new.txt', 'new');
    await write(project, 'other.txt', 'mine\n');
    expect(await copies.look(copy)).toEqual({ files: 2, versions: 0 });
    expect(await join(copy)).toEqual({ problem: null, detail: '', files: [], isRenewed: false });
    expect(await read(project, 'page.txt')).toMatch(/^ONE/);
    expect(await read(project, 'new.txt')).toBe('new');
    expect(await read(project, 'other.txt')).toBe('mine\n');
    expect(await copies.look(copy)).toEqual({ files: 0, versions: 0 });
    const state = await git.look(project);
    expect(state).toMatchObject({ versions: [{ title: 'Un bouton' }, { title: 'First' }] });
  });

  withProject('brings both works together, and goes on from there', async ({ my, expect }) => {
    const { project, make, write, read, save, join } = my;
    const copy = await make();
    await write(copy.folder, 'page.txt', 'ONE\ntwo\nthree\nfour\nfive\n');
    await write(project, 'page.txt', 'one\ntwo\nthree\nfour\nFIVE\n');
    await save(project, 'Others');
    expect(await join(copy)).toMatchObject({ problem: null, isRenewed: true });
    for (const where of [project, copy.folder])
      expect(await read(where, 'page.txt')).toBe('ONE\ntwo\nthree\nfour\nFIVE\n');
  });

  withProject('leaves the project as it was when both changed a line', async ({ my, expect }) => {
    const { project, make, write, read, save, join, raw, copies } = my;
    const copy = await make();
    await write(copy.folder, 'page.txt', 'mine\ntwo\nthree\nfour\nfive\n');
    await write(project, 'page.txt', 'theirs\ntwo\nthree\nfour\nfive\n');
    await save(project, 'Others');
    await write(project, 'other.txt', 'not saved\n');
    expect(await join(copy)).toMatchObject({ problem: 'clash', files: ['page.txt'] });
    expect(await raw(project, 'status', '--porcelain')).toBe('M other.txt');
    expect(await read(project, 'page.txt')).toMatch(/^theirs/);
    // An agent joins them in the copy, and it goes in.
    await raw(copy.folder, 'merge', 'main').catch(() => undefined);
    expect(await join(copy)).toMatchObject({ problem: 'clash', files: ['page.txt'] });
    await write(copy.folder, 'page.txt', 'both\ntwo\nthree\nfour\nfive\n');
    expect(await join(copy)).toMatchObject({ problem: null });
    expect(await read(project, 'page.txt')).toMatch(/^both/);
    expect(await read(project, 'other.txt')).toBe('not saved\n');
    expect(await copies.look(copy)).toEqual({ files: 0, versions: 0 });
  });

  withProject('never writes over what is not saved in the project', async ({ my, expect }) => {
    const { project, make, write, read, join } = my;
    const copy = await make();
    await write(copy.folder, 'page.txt', 'copy\n');
    await write(copy.folder, 'new.txt', 'copy\n');
    await write(project, 'page.txt', 'not saved\n');
    expect(await join(copy)).toMatchObject({ problem: 'unsaved', files: ['page.txt'] });
    expect(await read(project, 'page.txt')).toBe('not saved\n');
    await write(project, 'page.txt', 'one\ntwo\nthree\nfour\nfive\n');
    await write(project, 'new.txt', 'mine\n');
    expect(await join(copy)).toMatchObject({ problem: 'in-the-way', files: ['new.txt'] });
    expect(await read(project, 'new.txt')).toBe('mine\n');
  });

  withProject('keeps the passwords out of the versions', async ({ my, expect }) => {
    const { project, copies, make, write, join, raw, used } = my;
    await write(project, '.gitignore', 'node_modules/\n');
    await write(project, '.env', 'A=1');
    await raw(project, 'commit', '--all', '--quiet', '--message', 'Second');
    const copy = await make();
    await write(copy.folder, 'page.txt', 'copy\n');
    // The one that came from the project is no news.
    expect(await copies.look(copy)).toEqual({ files: 1, versions: 0 });
    expect(await join(copy)).toMatchObject({ problem: null, files: [] });
    await write(copy.folder, 'credentials.json', '{}');
    await write(copy.folder, 'page.txt', 'again\n');
    expect(await join(copy)).toMatchObject({ problem: null, files: ['credentials.json'] });
    expect(existsSync(path.join(project, 'credentials.json'))).toBe(false);
    // It is nowhere else: its folder stays.
    used.clear();
    await copies.drop(copy, true);
    expect(existsSync(path.join(copy.folder, 'credentials.json'))).toBe(true);
    copies.close();
  });

  withProject('goes away without losing any work', async ({ my, expect }) => {
    const { home, copies, make, write, used, branches, raw, project, start } = my;
    const [kept, empty, lost, held] = [
      await make('Kept'),
      await make('Empty'),
      await make('Lost'),
      await make('Held'),
    ];
    await write(kept.folder, 'page.txt', 'kept\n');
    await write(lost.folder, 'page.txt', 'lost\n');
    // A link to another place is taken away, and never what is there.
    const precious = path.join(home, 'precious');
    await write(precious, 'photo.txt', 'photo');
    for (const { folder } of [kept, lost])
      await symlink(precious, path.join(folder, 'node_modules'), 'junction');
    // Somebody still works there.
    await copies.drop(kept, true);
    expect(existsSync(kept.folder)).toBe(true);
    used.delete(lost.folder);
    await copies.drop(lost, false);
    used.delete(kept.folder);
    used.delete(empty.folder);
    // As after a stop: another one finds what nobody uses.
    const next = await start();
    await next.tidy();
    for (const { folder } of [kept, empty, lost]) expect(existsSync(folder)).toBe(false);
    expect(existsSync(held.folder)).toBe(true);
    expect(await branches()).toEqual(['deskterity/held', 'deskterity/kept', 'main']);
    expect(await raw(project, 'show', 'deskterity/kept:page.txt')).toBe('kept');
    expect(await raw(project, 'worktree', 'list')).not.toMatch(/kept|empty|lost/);
    expect(existsSync(path.join(precious, 'photo.txt'))).toBe(true);
    expect(next.find(held.folder)).toMatchObject({ branch: 'deskterity/held' });
    expect(next.find(kept.folder)).toBeUndefined();
  });

  withProject.skipIf(!isWindows)(
    'waits for a program that is still there',
    async ({ my, expect }) => {
      const { copies, make, used } = my;
      const copy = await make();
      const program = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)'], {
        cwd: copy.folder,
      });
      await new Promise((resolve) => program.once('spawn', resolve));
      used.clear();
      await copies.tidy();
      copies.close();
      // Whole, and not half deleted.
      expect(existsSync(path.join(copy.folder, 'page.txt'))).toBe(true);
      program.kill();
      await new Promise((resolve) => program.once('exit', resolve));
      await copies.tidy();
      expect(existsSync(copy.folder)).toBe(false);
    },
  );

  withProject('is made again when somebody took its folder away', async ({ my, expect }) => {
    const { copies, make, write, save, read } = my;
    const copy = await make();
    await write(copy.folder, 'page.txt', 'saved\n');
    await save(copy.folder, 'Work');
    await rm(copy.root, { recursive: true });
    expect(await copies.look(copy).catch(() => null)).toBeNull();
    expect(await copies.makeAgain(copy)).toBe(true);
    expect(await read(copy.folder, 'page.txt')).toBe('saved\n');
    expect(await copies.look(copy)).toEqual({ files: 0, versions: 1 });
  });

  withProject('works for a project that is a part of a repository', async ({ my, expect }) => {
    const { project, copies, write, save, read, start } = my;
    const part = path.join(project, 'shop');
    await write(part, 'a.txt', 'a\n');
    await expect(copies.make(part, 'Too early')).rejects.toMatchObject({ message: 'nothing' });
    expect(existsSync(path.join(my.home, 'copies', 'mon-projet', 'too-early'))).toBe(false);
    await save(project, 'Shop');
    const copy = await copies.make(part, 'In a part');
    expect(copy.folder).toBe(path.join(copy.root, 'shop'));
    await write(copy.folder, 'a.txt', 'b\n');
    expect(await outcomeOf(copies.join(copy, 'Part'))).toMatchObject({ problem: null });
    expect(await read(part, 'a.txt')).toBe('b\n');
    // The list was lost, but the conversation still knows its copy.
    await rm(path.join(my.home, 'copies.json'));
    const next = await start();
    const { folder, branch } = copy;
    await next.adopt({ folder, branch, project: part, title: 'In a part' });
    expect(next.find(folder)).toEqual({ ...copy, title: 'In a part' });
  });

  withProject(
    'does not bring back in a copy what was put aside elsewhere',
    async ({ my, expect }) => {
      const { project, git, make, write } = my;
      const copy = await make();
      await write(project, 'page.txt', 'put back\n');
      await git.act({ type: 'git-discard', folder: project, paths: ['page.txt'] });
      expect(await git.look(project)).toMatchObject({ canBringBack: true });
      expect(await git.look(copy.folder)).toMatchObject({ canBringBack: false });
      expect(await git.act({ type: 'git-bring-back', folder: copy.folder })).toMatchObject({
        problem: 'nothing',
      });
    },
  );
});
