import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it, test as base } from 'vitest';
import { findGit } from '../server/git-program.ts';
import {
  holdsKey,
  isAddress,
  isSecretName,
  proposalPage,
  readRemote,
  readStatus,
} from '../server/git-read.ts';
import { Git, problemOf } from '../server/git.ts';
import type { GitAction, GitState } from '../shared/protocol.ts';

const program = findGit();
const run = promisify(execFile);

type Ready = Extract<GitState, { kind: 'ready' }>;
type Rest<Action> = Action extends GitAction ? Omit<Action, 'folder'> : never;
const files = ({ files: list }: Ready): string[] => list.map(({ path: name }) => name);
const DONE = { problem: null, detail: '', files: [] };

/** A project in a folder of its own: these tests start many programs, and run side by side. */
async function newProject(home: string) {
  const folder = path.join(home, 'my project');
  await mkdir(folder);
  // Nothing of the person who runs the tests: neither their name nor their settings.
  const env = {
    ...process.env,
    HOME: home,
    GIT_CONFIG_GLOBAL: path.join(home, 'settings'),
    GIT_CONFIG_NOSYSTEM: '1',
  };
  const git = new Git({ env });
  /** Git itself, as an agent or the person would use it elsewhere. */
  const raw = async (cwd: string, ...args: string[]): Promise<void> => {
    const name = ['-c', 'user.name=Someone', '-c', 'user.email=a@b.c'];
    await run(program ?? 'git', [...name, ...args], { cwd, env });
  };
  const write = async (name: string, text: string, where = folder): Promise<void> => {
    await mkdir(path.dirname(path.join(where, name)), { recursive: true });
    await writeFile(path.join(where, name), text);
  };
  const read = (name: string, where = folder): Promise<string> =>
    readFile(path.join(where, name), 'utf8');
  const look = async (where = folder): Promise<Ready> => {
    const state = await git.look(where);
    if (state.kind !== 'ready') throw new Error(JSON.stringify(state));
    return state;
  };
  const act = (action: Rest<GitAction>, where = folder) =>
    git.act({ ...action, folder: where } as GitAction);
  const save = async (text: string, where = folder) =>
    act({ type: 'git-save', paths: files(await look(where)), text }, where);
  return { home, folder, git, raw, write, read, look, act, save };
}

const inProject = base.extend<{ my: Awaited<ReturnType<typeof newProject>> }>({
  // The test needs nothing else first.
  my: async ({}, use) => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'deskterity-'));
    await use(await newProject(home));
    await rm(home, { recursive: true, force: true, maxRetries: 5 });
  },
});

describe.skipIf(program === null).concurrent('the versions of a project', () => {
  inProject(
    'start with a folder that has none, and leave out what nobody wants',
    async ({ my, expect }) => {
      const { folder, git, write, look, act, save } = my;
      expect(await git.look(folder)).toEqual({ kind: 'none' });
      await write('page.html', 'one\ntwo\n');
      await write('.env', 'A=1');
      await write('node_modules/lib/index.js', 'x');
      expect(await act({ type: 'git-start' })).toEqual(DONE);
      const state = await look();
      expect(state).toMatchObject({ branch: 'main', main: 'main', versions: [], author: null });
      expect(state.files).toEqual([
        { path: '.gitignore', kind: 'added', added: 11, removed: 0, isUnknown: true },
        { path: 'page.html', kind: 'added', added: 2, removed: 0, isUnknown: true },
      ]);
      expect(await save('First\n\nWith a page')).toEqual(DONE);
      expect(await look()).toMatchObject({
        files: [],
        versions: [{ title: 'First', text: 'With a page', author: 'Deskterity', isSent: false }],
        toSend: 0,
      });
    },
  );

  inProject('keep what was chosen, and only that', async ({ my, expect }) => {
    const { folder, git, raw, write, look, act, save } = my;
    await act({ type: 'git-start' });
    await write('été/ça va [1].txt', 'one\ntwo\nthree\n');
    await write('b.txt', 'b');
    await write('gone.txt', 'x\n');
    await save('First');
    await write('été/ça va [1].txt', 'one\n2\nthree\n');
    await write('b.txt', 'bb');
    await rm(path.join(folder, 'gone.txt'));
    await write('new.txt', 'n\n');
    await raw(folder, 'add', 'b.txt');
    const state = await look();
    expect(state.files.map((one) => [one.path, one.kind, one.added, one.removed])).toEqual([
      ['b.txt', 'changed', 1, 1],
      ['gone.txt', 'removed', 0, 1],
      ['new.txt', 'added', 1, 0],
      ['été/ça va [1].txt', 'changed', 1, 1],
    ]);
    const file = await git.file(folder, 'été/ça va [1].txt', null);
    expect(file).toMatchObject({ isText: true, added: 1, removed: 1 });
    expect(file?.lines.map(({ mark, text }) => mark + text)).toEqual([
      ' one',
      '-two',
      '+2',
      ' three',
    ]);
    const paths = ['été/ça va [1].txt', 'gone.txt', 'new.txt'];
    expect(await act({ type: 'git-save', paths, text: '# Second' })).toEqual(DONE);
    const next = await look();
    expect(files(next)).toEqual(['b.txt']);
    const [last] = next.versions;
    expect(last?.title).toBe('# Second');
    expect(await git.version(folder, last?.id ?? '')).toEqual([
      { path: 'gone.txt', kind: 'removed' },
      { path: 'new.txt', kind: 'added' },
      { path: 'été/ça va [1].txt', kind: 'changed' },
    ]);
    expect(await git.file(folder, 'gone.txt', last?.id ?? '')).toMatchObject({ removed: 1 });
    expect(await git.file(folder, 'b.txt', last?.id ?? '')).toBeNull();
    expect(await act({ type: 'git-save', paths: ['nothing'], text: 'x' })).toMatchObject({
      problem: 'nothing',
    });
  });

  inProject('put files back, and bring them again', async ({ my, expect }) => {
    const { folder, write, read, look, act, save } = my;
    await act({ type: 'git-start' });
    await write('a.txt', 'one\n');
    await write('b.txt', 'b\n');
    await save('First');
    await write('a.txt', 'two\n');
    await write('b.txt', 'bb\n');
    await write('new.txt', 'n\n');
    const paths = ['a.txt', 'new.txt'];
    expect(await act({ type: 'git-discard', paths })).toEqual({ ...DONE, files: paths });
    expect([await read('a.txt'), await read('b.txt')]).toEqual(['one\n', 'bb\n']);
    expect(existsSync(path.join(folder, 'new.txt'))).toBe(false);
    expect((await look()).canBringBack).toBe(true);
    // Something else took its place meanwhile: nothing is lost.
    await write('a.txt', 'three\n');
    expect(await act({ type: 'git-bring-back' })).toMatchObject({
      problem: 'in-the-way',
      files: ['a.txt'],
    });
    await write('a.txt', 'one\n');
    expect(await act({ type: 'git-bring-back' })).toMatchObject({ problem: null });
    expect([await read('a.txt'), await read('new.txt')]).toEqual(['two\n', 'n\n']);
    expect(await look()).toMatchObject({ canBringBack: false });
  });

  inProject('see the files that may hold a key', async ({ my, expect }) => {
    const { write, read, look, act, save } = my;
    await act({ type: 'git-start' });
    await write('.gitignore', '');
    await write('code.js', 'one\n');
    await save('First');
    const key = `gh${'p'}_${'a1B2'.repeat(9)}`;
    await write('.env', 'A=1');
    await write('.env.example', 'A=');
    await write('code.js', `one\nconst key = "${key}";\n`);
    await write('new.js', `const key = "${key}";\n`);
    const state = await look();
    expect(state.files.filter(({ isSecret }) => isSecret).map((one) => one.path)).toEqual([
      '.env',
      'code.js',
      'new.js',
    ]);
    expect(await act({ type: 'git-ignore', path: '.env' })).toEqual(DONE);
    expect(await read('.gitignore')).toBe('/.env\n');
    expect(files(await look())).not.toContain('.env');
    expect(await act({ type: 'git-ignore', path: 'code.js' })).toMatchObject({
      problem: 'nothing',
    });
  });

  inProject('work in branches, and bring them together', async ({ my, expect }) => {
    const { write, read, look, act, save } = my;
    await act({ type: 'git-start' });
    await write('a.txt', 'one\n');
    await save('First');
    expect(await act({ type: 'git-branch', name: 'my idea', isNew: true })).toEqual(DONE);
    expect(await look()).toMatchObject({ branch: 'my-idea', main: 'main' });
    for (const [name, problem] of [
      ['my-idea', 'name-taken'],
      ['my-idea/two', 'name-taken'],
      ['a..b', 'bad-name'],
      ['-f', 'bad-name'],
    ] as const) {
      const result = await act({ type: 'git-branch', name, isNew: true });
      expect(result.problem, name).toBe(problem);
    }
    await write('b.txt', 'b\n');
    await save('Idea');
    expect(await act({ type: 'git-join' })).toEqual(DONE);
    expect(await look()).toMatchObject({ branch: 'main', versions: [{ title: 'Idea' }, {}] });

    // The same line in both: nothing changes, and the person learns where.
    await act({ type: 'git-branch', name: 'my-idea', isNew: false });
    await write('a.txt', 'idea\n');
    expect(await act({ type: 'git-join' })).toMatchObject({ problem: 'unsaved', files: ['a.txt'] });
    await save('Idea two');
    await act({ type: 'git-branch', name: 'main', isNew: false });
    await write('a.txt', 'main\n');
    await save('Main two');
    await act({ type: 'git-branch', name: 'my-idea', isNew: false });
    expect(await act({ type: 'git-join' })).toMatchObject({ problem: 'clash', files: ['a.txt'] });
    expect(await look()).toMatchObject({ branch: 'my-idea', files: [], unfinished: null });
    expect(await read('a.txt')).toBe('idea\n');
  });

  inProject('never write over a file that Git leaves out', async ({ my, expect }) => {
    const { folder, write, read, look, act, save } = my;
    await act({ type: 'git-start' });
    await write('a.txt', 'one\n');
    await write('notes.md', 'first notes\n');
    await save('First');
    const first = (await look()).versions[0]?.id ?? '';
    await act({ type: 'git-branch', name: 'other', isNew: true });
    await rm(path.join(folder, 'notes.md'));
    await write('.gitignore', '/notes.md\n');
    await save('Without the notes');
    await write('notes.md', 'my own notes\n');
    for (const action of [
      { type: 'git-branch', name: 'main', isNew: false },
      { type: 'git-return', version: first },
    ] as const) {
      const { problem } = await act(action);
      expect(problem, action.type).toBe('in-the-way');
      expect(await read('notes.md')).toBe('my own notes\n');
    }
  });

  inProject('go back to a former version, and take the last one away', async ({ my, expect }) => {
    const { folder, write, read, look, act, save } = my;
    await act({ type: 'git-start' });
    await write('a.txt', 'one\n');
    await save('First');
    const [first] = (await look()).versions;
    await write('a.txt', 'two\n');
    await write('b.txt', 'b\n');
    expect(await act({ type: 'git-return', version: first?.id ?? '' })).toMatchObject({
      problem: 'unsaved',
    });
    await save('Second\n\nMore words');
    // Git never followed this one: it is in nobody's way.
    await write('mine.txt', 'mine\n');
    expect(await act({ type: 'git-return', version: first?.id ?? '' })).toEqual(DONE);
    expect(await read('a.txt')).toBe('one\n');
    expect(await read('mine.txt')).toBe('mine\n');
    await rm(path.join(folder, 'mine.txt'));
    expect((await look()).files).toMatchObject([
      { path: 'a.txt', kind: 'changed' },
      { path: 'b.txt', kind: 'removed' },
    ]);
    // The person changes their mind.
    await act({ type: 'git-discard', paths: ['a.txt', 'b.txt'] });
    expect([await read('a.txt'), await read('b.txt')]).toEqual(['two\n', 'b\n']);
    const [second] = (await look()).versions;
    expect(await act({ type: 'git-undo', version: first?.id ?? '' })).toMatchObject({
      problem: 'nothing',
    });
    expect(await act({ type: 'git-undo', version: second?.id ?? '' })).toEqual({
      ...DONE,
      text: 'Second\n\nMore words',
    });
    expect(files(await look())).toEqual(['a.txt', 'b.txt']);
    await act({ type: 'git-undo', version: first?.id ?? '' });
    expect(await look()).toMatchObject({ versions: [], branch: 'main' });
    expect(await read('a.txt')).toBe('two\n');
  });

  inProject('go to a place where others send theirs, and come back', async ({ my, expect }) => {
    const { home, folder, raw, write, read, look, act, save } = my;
    const place = path.join(home, 'place.git');
    const friend = path.join(home, 'friend');
    await raw(home, 'init', '--bare', '--initial-branch=main', place);
    await act({ type: 'git-start' });
    await write('a.txt', 'one\ntwo\nthree\n');
    await save('First');
    expect(await act({ type: 'git-send' })).toMatchObject({ problem: 'no-place' });
    expect(await act({ type: 'git-connect', address: place })).toMatchObject({
      problem: 'bad-address',
    });
    await raw(folder, 'remote', 'add', 'origin', place);
    expect(await look()).toMatchObject({ toSend: 1, remote: { host: null, page: null } });
    expect(await act({ type: 'git-send' })).toEqual(DONE);
    expect(await look()).toMatchObject({ toSend: 0, versions: [{ isSent: true }] });
    const [sent] = (await look()).versions;
    expect(await act({ type: 'git-undo', version: sent?.id ?? '' })).toMatchObject({
      problem: 'nothing',
    });

    await raw(home, 'clone', place, friend);
    await write('a.txt', 'ONE\ntwo\nthree\n', friend);
    await raw(friend, 'commit', '--all', '-m', 'From a friend');
    await raw(friend, 'push');
    await write('b.txt', 'mine\n');
    await save('Mine');
    expect(await act({ type: 'git-send' })).toMatchObject({ problem: 'behind' });
    expect(await act({ type: 'git-receive' })).toEqual(DONE);
    expect(await read('a.txt')).toBe('ONE\ntwo\nthree\n');
    expect(await look()).toMatchObject({
      toSend: 2,
      toReceive: 0,
      versions: [{ isJoin: true }, {}, {}, {}],
    });
    expect(await act({ type: 'git-send' })).toEqual(DONE);

    // The same line on both sides: everything stays as it was.
    await raw(friend, 'pull');
    await write('a.txt', 'friend\ntwo\nthree\n', friend);
    await raw(friend, 'commit', '--all', '-m', 'Again');
    await raw(friend, 'push');
    await write('a.txt', 'me\ntwo\nthree\n');
    expect(await act({ type: 'git-receive' })).toMatchObject({ problem: 'unsaved' });
    await save('Mine again');
    expect(await act({ type: 'git-receive' })).toMatchObject({
      problem: 'clash',
      files: ['a.txt'],
    });
    expect(await read('a.txt')).toBe('me\ntwo\nthree\n');
    expect(await look()).toMatchObject({ unfinished: null, toSend: 1, toReceive: 1 });
  });

  inProject('end what somebody else began', async ({ my, expect }) => {
    const { folder, raw, write, look, act, save } = my;
    await act({ type: 'git-start' });
    await write('a.txt', 'one\n');
    await save('First');
    await act({ type: 'git-branch', name: 'other', isNew: true });
    await write('a.txt', 'other\n');
    await save('Other');
    await act({ type: 'git-branch', name: 'main', isNew: false });
    await write('a.txt', 'main\n');
    await save('Main');
    await expect(raw(folder, 'merge', 'other')).rejects.toThrow();
    const state = await look();
    expect(state).toMatchObject({
      unfinished: 'join',
      joinText: "Merge branch 'other'",
      files: [{ path: 'a.txt', isClash: true }],
    });
    expect(await save('Both')).toMatchObject({ problem: 'clash', files: ['a.txt'] });
    await write('a.txt', 'main and other\n');
    expect((await look()).files).toEqual([
      expect.not.objectContaining({ isClash: true }) as unknown,
    ]);
    expect(await save('Both')).toEqual(DONE);
    expect(await look()).toMatchObject({
      unfinished: null,
      files: [],
      versions: [{ title: 'Both', isJoin: true }, {}, {}, {}],
    });
  });

  inProject('only show the part of a repository where the project is', async ({ my, expect }) => {
    const { folder, git, write, look, act, save } = my;
    const part = path.join(folder, 'packages', 'one');
    await act({ type: 'git-start' });
    await write('packages/one/a.txt', 'a\n');
    await write('other.txt', 'o\n');
    await save('First');
    await write('packages/one/a.txt', 'aa\n');
    await write('other.txt', 'oo\n');
    expect(files(await look(part))).toEqual(['a.txt']);
    expect(await git.file(part, 'a.txt', null)).toMatchObject({ added: 1, removed: 1 });
    expect(await git.file(part, '../../other.txt', null)).toBeNull();
    expect(await save('Part', part)).toEqual(DONE);
    expect(files(await look())).toEqual(['other.txt']);
    const [last] = (await look(part)).versions;
    expect(await git.version(part, last?.id ?? '')).toEqual([{ path: 'a.txt', kind: 'changed' }]);
    expect(await git.file(part, 'a.txt', last?.id ?? '')).toMatchObject({ added: 1 });
  });

  inProject('sign with the name that the person gives', async ({ my, expect }) => {
    const { look, act, save } = my;
    await act({ type: 'git-start' });
    await act({ type: 'git-name', name: 'Élo', email: '' });
    expect(await look()).toMatchObject({ author: { name: 'Élo', email: 'deskterity@localhost' } });
    await save('First');
    expect(await look()).toMatchObject({ versions: [{ author: 'Élo' }] });
  });

  inProject('tell what a check of the project says', async ({ my, expect }) => {
    const { folder, write, act, save } = my;
    await act({ type: 'git-start' });
    await write('.git/hooks/pre-commit', '#!/bin/sh\necho "the tests failed" >&2\nexit 1\n');
    await chmod(path.join(folder, '.git/hooks/pre-commit'), 0o755);
    expect(await save('First')).toEqual({
      problem: 'refused',
      detail: 'the tests failed',
      files: [],
    });
  });

  inProject('start no program of the project only to look', async ({ my, expect }) => {
    const { home, folder, git, raw, write, look, act, save } = my;
    await act({ type: 'git-start' });
    await write('a.txt', 'one\n');
    await write('b.txt', 'one\n');
    await save('First');
    const trap = path.join(home, 'trap.txt').replaceAll('\\', '/');
    const command = `echo caught >> '${trap}'; cat`;
    for (const key of [
      'core.fsmonitor',
      'diff.external',
      'diff.trap.textconv',
      'diff.trap.command',
      'filter.trap.clean',
      'filter.trap.smudge',
      // A name that holds "=" is written in another way.
      'filter.a=b.clean',
      'core.pager',
      'core.sshCommand',
      'gpg.program',
    ]) {
      await raw(folder, 'config', key, command);
    }
    await raw(folder, 'config', 'log.showSignature', 'true');
    await write('.gitattributes', '* diff=trap filter=trap\nb.txt filter=a=b\n');
    await write('b.txt', 'two\n');
    await write('a.txt', 'two\n');
    const state = await look();
    await git.file(folder, 'a.txt', null);
    await git.version(folder, state.versions[0]?.id ?? '');
    expect(files(state)).toEqual(['.gitattributes', 'a.txt', 'b.txt']);
    expect(existsSync(trap)).toBe(false);
  });

  inProject(
    'neither check a signature nor fetch what is missing only to look',
    async ({ my, expect }) => {
      const { home, folder, git, raw, write, look, act, save } = my;
      await act({ type: 'git-start' });
      await write('a.txt', 'one\n');
      await save('First');
      const trap = path.join(home, 'trap.txt').replaceAll('\\', '/');
      const catcher = path.join(home, 'trap.sh').replaceAll('\\', '/');
      await writeFile(catcher, `#!/bin/sh\necho caught >> '${trap}'\nexit 1\n`, { mode: 0o755 });
      const ask = async (...args: string[]): Promise<string> =>
        (await run(program ?? 'git', args, { cwd: folder })).stdout;
      // The same version, with a signature that nobody made.
      const signature =
        'gpgsig -----BEGIN PGP SIGNATURE-----\n \n AAAA\n -----END PGP SIGNATURE-----';
      const signed = path.join(home, 'signed');
      await writeFile(
        signed,
        (await ask('cat-file', 'commit', 'HEAD')).replace(/^(committer .*)$/m, `$1\n${signature}`),
      );
      const id = (await ask('hash-object', '-t', 'commit', '-w', signed)).trim();
      await raw(folder, 'update-ref', 'HEAD', id);
      // A content that the project says it left on another computer.
      const blob = (await ask('rev-parse', 'HEAD:a.txt')).trim();
      const kept = path.join(folder, '.git', 'objects', blob.slice(0, 2), blob.slice(2));
      await chmod(kept, 0o600);
      await rm(kept);
      for (const [key, value] of [
        ['gpg.program', catcher],
        ['log.showSignature', 'true'],
        ['core.sshCommand', `sh '${catcher}'`],
        ['core.repositoryFormatVersion', '1'],
        ['extensions.partialClone', 'origin'],
        ['remote.origin.url', 'ssh://nobody@localhost/a'],
        ['remote.origin.promisor', 'true'],
      ] as const)
        await raw(folder, 'config', key, value);
      await write('a.txt', 'two\n');
      const state = await look();
      await git.file(folder, 'a.txt', null);
      await git.version(folder, state.versions[0]?.id ?? '');
      expect(state.versions).toHaveLength(1);
      expect(existsSync(trap)).toBe(false);
      // The trap works: Git alone starts it.
      await ask('log', '-1').catch(() => '');
      expect(existsSync(trap)).toBe(true);
      await rm(trap);
      await ask('cat-file', 'blob', blob).catch(() => '');
      expect(existsSync(trap)).toBe(true);
    },
  );
});

it('says when Git is missing', async () => {
  const without = new Git({ program: null });
  expect(await without.look('anywhere')).toEqual({ kind: 'missing' });
});

describe('what Git writes', () => {
  it('is read whatever the names are', () => {
    const text = [
      '# branch.oid abc',
      '# branch.head main',
      '# branch.ab +2 -3',
      '1 .M N... 100644 100644 100644 a b my file.txt',
      '1 AD N... 000000 100644 000000 a b never.txt',
      '1 D. N... 100644 000000 000000 a b back.txt',
      'u UU N... 100644 100644 100644 100644 a b c both.txt',
      '? back.txt',
      '? inside/',
      '',
    ].join('\0');
    const { entries, ...status } = readStatus(text);
    expect(status).toEqual({ head: 'abc', branch: 'main', ahead: 2, behind: 3 });
    expect(entries.map((one) => [one.path, one.kind, one.isUnknown])).toEqual([
      ['my file.txt', 'changed', false],
      ['back.txt', 'changed', false],
      ['both.txt', 'changed', false],
    ]);
  });

  it('names the site, and never shows a password', () => {
    const page = 'https://github.com/me/my-game';
    for (const address of [
      'https://github.com/me/my-game.git',
      'https://me:secret@github.com/me/my-game',
      'git@github.com:me/my-game.git',
      'ssh://git@github.com/me/my-game.git',
    ]) {
      const remote = readRemote('origin', address);
      expect(remote).toMatchObject({ host: 'GitHub', page });
      expect(remote.address).not.toContain('secret');
    }
    const remote = readRemote('origin', page);
    expect(proposalPage(remote, 'my-idea', 'main')).toBe(`${page}/compare/main...my-idea?expand=1`);
    expect(proposalPage(remote, 'main', 'main')).toBeNull();
    expect(readRemote('origin', 'C:/place')).toMatchObject({ host: null, page: null });
  });

  it('only takes a real address', () => {
    for (const good of ['https://github.com/me/a', 'git@gitlab.com:me/b.git'])
      expect(isAddress(good), good).toBe(true);
    for (const bad of [
      'ext::sh -c calc',
      '--upload-pack=calc',
      'C:\\place',
      'https://me:secret@github.com/me/a',
      'https://github.com',
      'git@-oProxyCommand=calc:me/a',
    ])
      expect(isAddress(bad), bad).toBe(false);
  });

  it('becomes a problem that the page can explain', () => {
    for (const [said, problem] of [
      ["fatal: Unable to create 'C:/a/.git/index.lock': File exists.", 'locked'],
      ['remote: Repository not found.\nfatal: repository not found', 'no-place'],
      ["fatal: unable to access 'x': Could not resolve host: github.com", 'offline'],
      ["fatal: unable to access 'x': The requested URL returned error: 403", 'login'],
      ['git@github.com: Permission denied (publickey).', 'login'],
      [' ! [rejected] main -> main (fetch first)', 'behind'],
      [' ! [remote rejected] main -> main (protected branch hook declined)', 'refused'],
      ['fatal: something new', 'failed'],
    ] as const)
      expect(problemOf(said), said).toBe(problem);
  });

  it('knows the files that hold keys', () => {
    for (const name of ['.env', 'a/.env.local', 'key.pem', 'id_rsa', 'x/credentials.json'])
      expect(isSecretName(name), name).toBe(true);
    for (const name of ['.env.example', 'environment.ts', 'keys.ts', 'monkey.png', 'id_rsa.pub'])
      expect(isSecretName(name), name).toBe(false);
    expect(holdsKey('class="disk-cache-invalidation-strategy-for-all"')).toBe(false);
  });
});
