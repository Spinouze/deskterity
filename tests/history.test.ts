import { access, mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { compare } from '../server/diff.ts';
import { History } from '../server/history.ts';

const TALK = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
let home: string;
let project: string;
let history: History;
beforeEach(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), 'deskterity-'));
  project = path.join(home, 'project');
  await mkdir(path.join(project, 'src'), { recursive: true });
  history = new History(path.join(home, 'history'));
});
afterEach(() => rm(home, { recursive: true, force: true }));

/** Writes a file with an hour of its own: two writes in the same millisecond must differ. */
let clock = Date.now() - 1_000_000;
async function write(name: string, text: string): Promise<void> {
  const file = path.join(project, name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text);
  clock += 1000;
  await utimes(file, new Date(clock), new Date(clock));
}
const read = (name: string): Promise<string> => readFile(path.join(project, name), 'utf8');
const isThere = (name: string): Promise<boolean> =>
  access(path.join(project, name)).then(
    () => true,
    () => false,
  );

describe('two versions of a text', () => {
  it('show what changed, with its numbers and what is around', () => {
    const before = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`);
    const after = before.with(9, 'other');
    expect(compare(before.join('\n'), after.join('\n'))).toEqual({
      added: 1,
      removed: 1,
      lines: [
        { mark: ' ', text: '…' },
        { mark: ' ', text: 'line 7', old: 7, new: 7 },
        { mark: ' ', text: 'line 8', old: 8, new: 8 },
        { mark: ' ', text: 'line 9', old: 9, new: 9 },
        { mark: '-', text: 'line 10', old: 10 },
        { mark: '+', text: 'other', new: 10 },
        { mark: ' ', text: 'line 11', old: 11, new: 11 },
        { mark: ' ', text: 'line 12', old: 12, new: 12 },
        { mark: ' ', text: 'line 13', old: 13, new: 13 },
      ],
    });
  });

  it('are whole when one of them is empty, and silent when only the ends of lines differ', () => {
    expect(compare('', 'a\nb\n')).toMatchObject({ added: 2, removed: 0 });
    expect(compare('a\nb\n', '')).toMatchObject({ added: 0, removed: 2 });
    expect(compare('a\r\nb', 'a\nb\n')).toEqual({ added: 0, removed: 0, lines: [] });
  });

  it('always lead from one to the other', () => {
    let seed = 7;
    const random = (most: number): number => (seed = (seed * 16807) % 2147483647) % most;
    for (let round = 0; round < 200; round += 1) {
      const text = (): string[] =>
        Array.from({ length: random(12) }, () => 'abcd'[random(4)] ?? '');
      const [before, after] = [text(), text()];
      const { lines } = compare(before.join('\n'), after.join('\n'));
      const rebuilt = [...before];
      for (const { mark, old } of [...lines].reverse())
        if (mark === '-' && old !== undefined) rebuilt.splice(old - 1, 1);
      for (const line of lines)
        if (line.mark === '+' && line.new !== undefined) rebuilt.splice(line.new - 1, 0, line.text);
      expect(rebuilt).toEqual(after);
    }
  });

  it('do not take long when everything differs', () => {
    const text = (mark: string): string =>
      Array.from({ length: 20_000 }, (_, index) => `${mark}${index}`).join('\n');
    const start = performance.now();
    expect(compare(text('a'), text('b'))).toMatchObject({ added: 20_000, removed: 20_000 });
    expect(performance.now() - start).toBeLessThan(3000);
  });
});

describe('the files of a project', () => {
  it('are compared with what they were before the request', async () => {
    await write('index.html', '<h1>Hello</h1>\n');
    await write('old.txt', 'old');
    await write('node_modules/lib/index.js', 'one');
    await history.begin(TALK, 'm1', project);
    await write('index.html', '<h1>Hi</h1>\n');
    await write('src/new.ts', 'export {};\n');
    await write('node_modules/lib/index.js', 'two');
    await rm(path.join(project, 'old.txt'));
    expect(await history.finish(TALK)).toEqual({
      id: 'm1',
      changes: [
        { path: 'index.html', kind: 'changed' },
        { path: 'old.txt', kind: 'removed' },
        { path: 'src/new.ts', kind: 'added' },
      ],
    });
    expect(await history.finish(TALK)).toBeNull();
    const [index, old] = (await history.view(TALK, 'm1')) ?? [];
    expect(index).toMatchObject({ added: 1, removed: 1, isText: true, canRestore: true });
    expect(old?.lines).toEqual([{ mark: '-', text: 'old', old: 1 }]);
    expect(await history.view(TALK, 'm9')).toBeNull();
  });

  it('go back, then come again when the person changes their mind', async () => {
    await write('a.txt', 'one');
    await write('gone.txt', 'kept');
    await history.begin(TALK, 'm1', project);
    await write('a.txt', 'two');
    await write('deep/er/b.txt', 'made');
    await rm(path.join(project, 'gone.txt'));
    await history.finish(TALK);
    // The work of the person, which no agent touched.
    await write('mine.txt', 'mine');

    expect(await history.restore(TALK, 'm1')).toEqual({ files: 3, kept: [], isAll: true });
    expect(await read('a.txt')).toBe('one');
    expect(await read('gone.txt')).toBe('kept');
    expect(await isThere('deep/er/b.txt')).toBe(false);
    expect(await read('mine.txt')).toBe('mine');

    await write('mine.txt', 'mine again');
    expect(await history.redo(TALK, 'm1')).toEqual({ files: 3, kept: [], isAll: true });
    expect(await read('a.txt')).toBe('two');
    expect(await read('deep/er/b.txt')).toBe('made');
    expect(await isThere('gone.txt')).toBe(false);
    expect(await read('mine.txt')).toBe('mine again');
    expect(await history.redo(TALK, 'm1')).toBeNull();
  });

  it('go back one by one', async () => {
    await write('a.txt', 'one');
    await write('b.txt', 'one');
    await history.begin(TALK, 'm1', project);
    await write('a.txt', 'two');
    await write('b.txt', 'two');
    await history.finish(TALK);
    await write('mine.txt', 'mine');
    const only = ['b.txt', 'mine.txt', '../outside.txt'];
    expect(await history.restore(TALK, 'm1', only)).toEqual({ files: 1, kept: [], isAll: false });
    expect([await read('a.txt'), await read('b.txt')]).toEqual(['two', 'one']);
    expect(await read('mine.txt')).toBe('mine');
  });

  it('are all kept, even when many hold the same words', async () => {
    const names = Array.from({ length: 60 }, (_, index) => `page-${index}.txt`);
    for (const name of names) await write(name, 'same');
    await history.begin(TALK, 'm1', project);
    for (const name of names) await write(name, 'other');
    await history.finish(TALK);
    expect(await history.restore(TALK, 'm1')).toEqual({ files: 60, kept: [], isAll: true });
    for (const name of names) expect(await read(name)).toBe('same');
  });

  it('go back before several requests at once', async () => {
    await write('a.txt', 'one');
    await history.begin(TALK, 'm1', project);
    await write('a.txt', 'two');
    await history.finish(TALK);
    await history.begin(TALK, 'm3', project);
    await write('c.txt', 'three');
    await history.finish(TALK);
    expect(await history.restore(TALK, 'm1')).toMatchObject({ files: 2 });
    expect(await read('a.txt')).toBe('one');
    expect(await isThere('c.txt')).toBe(false);
    // Another request worked since: the return cannot be undone over it.
    await history.begin(TALK, 'm5', project);
    await history.finish(TALK);
    expect(await history.redo(TALK, 'm1')).toBeNull();
  });

  it('are told apart when the person writes during the work', async () => {
    await write('a.txt', 'one');
    await history.begin(TALK, 'm1', project);
    await write('a.txt', 'two');
    await history.begin(TALK, 'm2', project);
    await write('b.txt', 'made');
    expect(await history.finish(TALK)).toEqual({
      id: 'm2',
      changes: [{ path: 'b.txt', kind: 'added' }],
    });
    expect((await history.view(TALK, 'm1'))?.map((file) => file.path)).toEqual(['a.txt']);
  });

  it('do not count what an agent did before they were read', async () => {
    await write('a.txt', 'one');
    await history.begin(TALK, 'm1', project);
    await history.finish(TALK);
    const started = history.begin(TALK, 'm2', project);
    await writeFile(path.join(project, 'quick.txt'), 'made at once');
    await started;
    const end = await history.finish(TALK);
    expect(end?.changes).toEqual([{ path: 'quick.txt', kind: 'added' }]);
  });

  it('are shown without lines when they are not text', async () => {
    await history.begin(TALK, 'm1', project);
    await writeFile(path.join(project, 'image.png'), Buffer.from([137, 80, 0, 0, 1]));
    await history.finish(TALK);
    expect(await history.view(TALK, 'm1')).toEqual([
      {
        path: 'image.png',
        kind: 'added',
        canRestore: true,
        isText: false,
        added: 0,
        removed: 0,
        lines: [],
      },
    ]);
  });

  it('leave with their conversation, and only then', async () => {
    await write('a.txt', 'one');
    await history.begin(TALK, 'm1', project);
    await write('a.txt', 'two');
    await history.finish(TALK);
    await history.restore(TALK, 'm1');
    const contents = path.join(home, 'history', 'contents');
    const before = new Date(Date.now() - 3 * 60 * 60_000);
    for (const name of await readdir(contents))
      await utimes(path.join(contents, name), before, before);
    await history.tidy((id) => id === TALK);
    expect(await history.view(TALK, 'm1')).toHaveLength(1);
    expect(await history.redo(TALK, 'm1')).toMatchObject({ files: 1 });
    await history.tidy(() => false);
    expect(await readdir(contents)).toEqual([]);
    expect(await history.view(TALK, 'm1')).toBeNull();

    // The next one in this project does not count on what has just left.
    await history.begin(OTHER, 'm1', project);
    await write('a.txt', 'three');
    await history.finish(OTHER);
    expect(await history.restore(OTHER, 'm1')).toMatchObject({ files: 1, kept: [] });
  });

  it('stay when they begin while the others leave', async () => {
    const talks = new Set<string>();
    const leaving = history.tidy((id) => talks.has(id));
    talks.add(TALK);
    await history.begin(TALK, 'm1', project);
    await leaving;
    await write('new.txt', 'one');
    expect((await history.finish(TALK))?.changes).toEqual([{ path: 'new.txt', kind: 'added' }]);
  });
});
