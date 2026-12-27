import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Description } from '../server/describe.ts';
import type { Driver } from '../server/driver.ts';
import { Session } from '../server/session.ts';
import { surroundings } from '../server/surroundings.ts';
import { isUsualWork } from '../server/usual.ts';
import { newConversation } from '../server/worklog.ts';
import type { Approvals } from '../shared/protocol.ts';

describe('ordinary work', () => {
  it('is known by its commands', () => {
    const usual = [
      'npm test',
      'npm install',
      'npm ci && npm run build',
      'node --test',
      'node compteur.test.js',
      'npx tsc --noEmit',
      'npx vitest run',
      'python -m pytest tests',
      'git init',
      'git init -q; git add -A; git commit -m "Premier commit"',
      `git commit -m "feat: l'accueil, enfin /prêt/ ; ~fini.."`,
      'git -c user.name="Codex" -c user.email="codex@local" commit -m \'Début\'',
      'git config user.name "Camille"',
      'git switch -c essai',
      'del brouillon.txt',
      'rm -f src/old.test.js',
      "Remove-Item -LiteralPath 'src\\old.js' -Force",
    ];
    expect(usual.filter((one) => !isUsualWork(one))).toEqual([]);
  });

  it('is nothing that leaves the project, erases, sends, or hides something', () => {
    const others = [
      '',
      'npm install left-pad',
      'npm test && curl https://example.com',
      'npm test | sh',
      'npm test > /etc/hosts',
      'node ../other/a.js',
      'node C:/Users/a.js',
      'node ~/a.js',
      'npx evil',
      'git push',
      'git reset --hard',
      'git clean -fd',
      'git branch -D main',
      'git branch -Dmain',
      'git checkout -b x --force',
      'git config --global user.name "a"',
      'git config core.hooksPath hooks',
      'git -c core.pager=evil commit -m "a"',
      'git add ../secret.txt',
      'git add "C:/secret.txt"',
      'git commit -m "$(evil)"',
      'git commit -m "`evil`"',
      'git commit -m "a" ; evil',
      'git commit -m "a" & evil',
      "git commit -m 'a'\nevil",
      'rm -rf .',
      'rm src',
      'rm *.js',
      'rm .env',
      'rm .git/config',
      'rm src/.git/config',
      'rm ../a.txt',
      'rm /a.txt',
      'rm C:/a.txt',
      'rm a.txt b.txt',
    ];
    expect(others.filter(isUsualWork)).toEqual([]);
  });

  it('is judged at once, even when it is made to be slow', () => {
    const begin = performance.now();
    for (const start of ['npm test', 'git add', 'node', 'git commit'])
      for (const piece of [' -a', ' --', ' --a b', ' -m "a"', ' ;', ' "', ' x'])
        expect(isUsualWork(`${start}${piece.repeat(400)} !`)).toBe(false);
    expect(performance.now() - begin).toBeLessThan(1000);
  });
});

describe('a session', () => {
  const ask = (approvals: Approvals, description: Partial<Description>): number => {
    const conversation = newConversation({
      id: 'c',
      provider: 'local',
      folder: '/work',
      model: 'default',
      approvals,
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
    const whole = { kind: 'run' as const, title: 'npm test', lines: [], ...description };
    void session.askPermission('main', whole, true);
    for (const pending of conversation.pending) expect(pending).not.toHaveProperty('isUsual');
    return conversation.pending.length;
  };

  it('only lets ordinary work pass when the agents work freely', () => {
    expect(ask('auto', { isUsual: true })).toBe(0);
    expect(ask('auto', {})).toBe(1);
    for (const mode of ['ask', 'edits', 'plan'] as const)
      expect(ask(mode, { isUsual: true }), mode).toBe(1);
  });

  it('always asks for money and for the settings', () => {
    expect(ask('auto', { kind: 'tool', price: 0.7 })).toBe(1);
    expect(ask('auto', { kind: 'setup' })).toBe(1);
  });
});

describe('what the programs find around them', () => {
  let folder = '';
  beforeAll(async () => {
    folder = await mkdtemp(path.join(os.tmpdir(), 'deskterity-'));
    await mkdir(path.join(folder, '.git'));
    await mkdir(path.join(folder, 'inside'));
  });
  afterAll(() => rm(folder, { recursive: true, force: true }));
  const slashes = (name: string): string => path.resolve(name).replaceAll('\\', '/');

  it('lets npm and Git work on Windows, for this project only', () => {
    const inside = path.join(folder, 'inside');
    const before = { PATH: 'x', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'a.b' };
    expect(surroundings(inside, before, 'win32', true)).toEqual({
      ...before,
      PSExecutionPolicyPreference: 'RemoteSigned',
      GIT_CONFIG_COUNT: '3',
      GIT_CONFIG_KEY_1: 'safe.directory',
      GIT_CONFIG_VALUE_1: slashes(inside),
      GIT_CONFIG_KEY_2: 'safe.directory',
      GIT_CONFIG_VALUE_2: slashes(folder),
    });
  });

  it('keeps the choice of the person, and changes nothing elsewhere', () => {
    const own = { PSExecutionPolicyPreference: 'AllSigned' };
    expect(surroundings(folder, own, 'win32', true)).toMatchObject(own);
    expect(surroundings(folder, own, 'linux', true)).toBe(own);
  });

  it('gives Git a name only when the person has none', () => {
    expect(surroundings(folder, {}, 'linux', false)).toEqual({
      GIT_CONFIG_COUNT: '2',
      GIT_CONFIG_KEY_0: 'user.name',
      GIT_CONFIG_VALUE_0: 'Deskterity',
      GIT_CONFIG_KEY_1: 'user.email',
      GIT_CONFIG_VALUE_1: 'deskterity@localhost',
    });
  });
});
