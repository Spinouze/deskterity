import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { isFaraway } from '../server/computer.ts';
import { MediaStore } from '../server/media.ts';
import { readsProject, writesProject } from '../server/reading.ts';
import { Session } from '../server/session.ts';
import type { Driver } from '../server/driver.ts';
import { newConversation } from '../server/worklog.ts';

/** All that is looked at on the disk while a test runs. */
const seen: string[] = [];
const watch = vi.hoisted(
  () =>
    <Given extends object>(names: (keyof Given)[], given: Given): Given => {
      const copy = { ...given };
      for (const name of names) {
        const real = given[name] as (...all: unknown[]) => unknown;
        copy[name] = ((...all: unknown[]) => {
          seen.push(String(all[0]));
          return real(...all);
        }) as Given[typeof name];
      }
      return copy;
    },
);
vi.mock('node:fs/promises', async (original) =>
  watch(['realpath', 'stat', 'lstat', 'readdir'], await original<typeof import('fs/promises')>()),
);
vi.mock('node:fs', async (original) =>
  watch(['existsSync'], await original<typeof import('node:fs')>()),
);

const FAR = ['\\\\203.0.113.9\\share\\a.png', '//203.0.113.9/share/a.png'];

// Elsewhere, two slashes are only a folder.
describe.runIf(process.platform === 'win32')('another computer of the network', () => {
  let home = '';
  let project = '';
  beforeAll(async () => {
    home = await realpath(await mkdtemp(path.join(os.tmpdir(), 'deskterity-')));
    project = path.join(home, 'project');
    await mkdir(project);
    await writeFile(path.join(project, 'a.png'), 'x');
  });
  beforeEach(() => void (seen.length = 0));
  afterAll(() => rm(home, { recursive: true, force: true }));
  const isCalm = (): void => {
    expect(seen.filter((one) => /^[\\/]{2}/.test(path.resolve(project, one)))).toEqual([]);
  };

  it('is known by its name', () => {
    for (const file of FAR) expect(isFaraway(file, 'C:\\work'), file).toBe(true);
    for (const file of ['a.png', '/a.png', 'D:\\a.png', '..\\a.png'])
      expect(isFaraway(file, 'C:\\work'), file).toBe(false);
    // The project itself may be there.
    expect(isFaraway('a.png', '\\\\nas\\work\\site')).toBe(false);
    expect(isFaraway('\\\\nas\\work\\other\\a.png', '\\\\nas\\work\\site')).toBe(false);
    expect(isFaraway('\\\\nas\\private\\a.png', '\\\\nas\\work\\site')).toBe(true);
  });

  it('is never greeted for a picture that an answer names', async () => {
    const media = new MediaStore(path.join(home, 'media'));
    const lines = FAR.map((text) => ({ mark: ' ' as const, text: `<img src="${text}"> ${text}` }));
    const common = { id: 'a', at: Date.now(), title: 'node a.js', state: 'ok' as const };
    expect(await media.collect({ ...common, kind: 'tool', lines }, project)).toEqual([]);
    for (const title of FAR)
      expect(await media.collect({ ...common, kind: 'read', title, lines: [] }, project)).toEqual(
        [],
      );
    isCalm();
    // The ears of this test work: a file of the project is looked at.
    await media.collect({ ...common, kind: 'read', title: 'a.png', lines: [] }, project);
    expect(seen.length).toBeGreaterThan(0);
  });

  it('is never greeted before the person answers', async () => {
    for (const file of FAR) {
      expect(await writesProject([file], project)).toBe(false);
      expect(
        await readsProject(`Get-Content -LiteralPath '${file}' -Encoding UTF8`, project, project),
      ).toBe(false);
    }
    const conversation = newConversation({
      id: 'c',
      provider: 'codex',
      folder: project,
      model: 'default',
      approvals: 'ask',
      effort: 'auto',
      text: 'Hello',
      now: 1,
    });
    const session = new Session(conversation, {
      start: () => ({}) as Driver,
      tools: () => [],
      collect: async () => [],
      onChange: () => undefined,
      onQuota: () => undefined,
    });
    for (const title of FAR)
      void session.askPermission('main', { kind: 'write', title, lines: [] }, false);
    expect(conversation.pending).toHaveLength(FAR.length);
    isCalm();
  });
});
