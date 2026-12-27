import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { editorAddress, fileIn, FileNames, matching } from '../server/files.ts';
import { asMention, mentionAt } from '../web/Mention.tsx';

let folder = '';
beforeAll(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'deskterity-'));
  for (const name of [
    'src/app.ts',
    'src/été.md',
    'node_modules/x/app.ts',
    'app.css',
    'mon plan.txt',
  ]) {
    const file = path.join(folder, 'project', name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, 'x');
  }
  await writeFile(path.join(folder, 'secret.txt'), 'x');
});
afterAll(() => rm(folder, { recursive: true, force: true }));

describe('the files of a project', () => {
  it('are found by some letters, the closest first', async () => {
    const names = new FileNames();
    const project = path.join(folder, 'project');
    expect(await names.find(project, 'app')).toEqual(['app.css', 'src/app.ts']);
    expect(await names.find(project, 'ETE')).toEqual(['src/été.md']);
    expect(await names.find(project, '')).toHaveLength(4);
    expect(await names.find(path.join(folder, 'missing'), 'a')).toEqual([]);
    expect(matching(['src/app.ts', 'src/map.ts', 'other.md'], 'apts')).toEqual([
      'src/app.ts',
      'src/map.ts',
    ]);
  });

  it('are the only ones that can be opened', async () => {
    const project = path.join(folder, 'project');
    expect(await fileIn(project, 'src/app.ts')).toMatch(/app\.ts$/);
    for (const name of ['../secret.txt', 'src', 'missing.txt', path.join(folder, 'secret.txt')])
      expect(await fileIn(project, name)).toBeNull();
    // Windows only lets some accounts make links.
    const link = path.join(project, 'link.txt');
    const isMade = await symlink(path.join(folder, 'secret.txt'), link).then(
      () => true,
      () => false,
    );
    if (isMade) expect(await fileIn(project, 'link.txt')).toBeNull();
  });

  it('open in the editor of the person', () => {
    expect(editorAddress('D:\\mes projets\\é#1.ts', 'vscode')).toBe(
      'vscode://file/D:/mes%20projets/%C3%A9%231.ts',
    );
    expect(editorAddress('/home/me/a.ts', 'zed')).toBe('zed://file/home/me/a.ts');
  });
});

describe('a mention', () => {
  it('is the word after "@" that ends at the cursor', () => {
    expect(mentionAt('Look at @src/ap', 15)).toEqual({ start: 9, word: 'src/ap' });
    expect(mentionAt('@', 1)).toEqual({ start: 1, word: '' });
    expect(mentionAt('Look at @app now', 12)).toEqual({ start: 9, word: 'app' });
    expect(mentionAt('Look at @app now', 16)).toBeNull();
    expect(mentionAt('me@example', 10)).toBeNull();
  });

  it('keeps a name with spaces together', () => {
    expect(asMention('mon plan.txt')).toBe('"mon plan.txt"');
    expect(asMention('src/app.ts')).toBe('src/app.ts');
  });
});
