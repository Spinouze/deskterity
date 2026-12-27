import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Git } from '../server/git.ts';
import { readText, textRequest, Versions } from '../server/versions.ts';
import type { ModelChoice } from '../shared/config.ts';
import type {
  ChatMessage,
  FileDiff,
  GitFile,
  GitMessage,
  GitState,
  ServerMessage,
} from '../shared/protocol.ts';
import { isTaken, newPlace, readTitle, titleFrom } from '../web/versions.ts';

const HOME = process.platform === 'win32' ? 'C:\\work\\site' : '/work/site';
const PART = `${HOME}/shop`;
const OTHER = `${HOME}-old`;

const fileOf = (path: string, more: Partial<GitFile> = {}): GitFile => ({
  path,
  kind: 'changed',
  added: 1,
  removed: 0,
  ...more,
});

const diffOf = (path: string, text: string): FileDiff =>
  ({
    path,
    kind: 'changed',
    added: 1,
    removed: 0,
    isText: true,
    lines: [{ mark: '+', text }],
  }) as unknown as FileDiff;

const ready = (files: GitFile[]): GitState =>
  ({ kind: 'ready', files, versions: [{ title: 'First page' }] }) as unknown as GitState;

const DONE = { problem: null, detail: '', files: [] };

describe('between the pages and the versions', () => {
  let state: GitState;
  let working: string[];
  let touched: string[];
  let asked: string[];
  let received: ServerMessage[];
  let act: ReturnType<typeof vi.fn>;
  let versions: Versions;
  let writer: ModelChoice | null;
  let answer: () => Promise<string>;
  const send = (message: ServerMessage): void => void received.push(message);

  beforeEach(() => {
    state = ready([fileOf('a.txt'), fileOf('.env', { isSecret: true })]);
    [working, touched, asked, received] = [[], [], [], []];
    act = vi.fn(async () => DONE);
    writer = { provider: 'claude', model: 'light' } as unknown as ModelChoice;
    answer = async () => '"Add a page"';
    const git = {
      look: async () => state,
      file: async (_: string, path: string) => diffOf(path, `inside ${path}`),
      version: async () => [],
      rootOf: async () => HOME,
      act,
    } as unknown as Git;
    versions = new Versions({
      git,
      isAtWork: (isConcerned) => working.some(isConcerned),
      onTouched: (isConcerned) => touched.push(...[HOME, PART, OTHER].filter(isConcerned)),
      writer: () => writer,
      ask: async (_, text) => {
        asked.push(text);
        return answer();
      },
    });
  });

  it('answer with the name that the page gave to the folder', async () => {
    const name = `${HOME}/`;
    await versions.receive({ type: 'git-look', folder: name }, HOME, send);
    await versions.receive({ type: 'git-send', folder: name }, HOME, send);
    expect(received.map((one) => [one.type, 'folder' in one && one.folder])).toEqual([
      ['git', name],
      ['git', name],
      ['git-done', name],
    ]);
  });

  it('never change files under the hands of an agent, even in a part of the repository', async () => {
    working = [PART];
    const back: GitMessage = { type: 'git-discard', folder: HOME, paths: ['a.txt'] };
    await versions.receive(back, HOME, send);
    expect(received.at(-1)).toMatchObject({ type: 'git-done', problem: 'at-work' });
    expect(act).not.toHaveBeenCalled();
    // To save what is there disturbs nobody.
    const save: GitMessage = { type: 'git-save', folder: HOME, paths: ['a.txt'], text: 'One' };
    await versions.receive(save, HOME, send);
    expect(received.at(-1)).toMatchObject({ type: 'git-done', problem: null });
    expect(touched).toEqual([]);

    working = [OTHER];
    await versions.receive(back, HOME, send);
    expect(received.at(-1)).toMatchObject({ type: 'git-done', problem: null });
    expect(touched).toEqual([HOME, PART]);
  });

  it('say to Git when a phone asks', async () => {
    const phone = Object.assign((message: ServerMessage) => send(message), { isPhone: true });
    await versions.receive({ type: 'git-send', folder: HOME }, HOME, phone);
    await versions.receive({ type: 'git-send', folder: HOME }, HOME, send);
    expect(act.mock.calls.map(([, isPhone]) => isPhone)).toEqual([true, false]);
  });

  it('show the new state soon after an agent wrote, once for many files', async () => {
    vi.useFakeTimers();
    await versions.receive({ type: 'git-look', folder: PART }, PART, send);
    received = [];
    for (let i = 0; i < 5; i += 1) versions.note(HOME);
    versions.note(OTHER);
    await vi.advanceTimersByTimeAsync(2000);
    vi.useRealTimers();
    expect(received.map(({ type }) => type)).toEqual(['git']);
    versions.forget(send);
    versions.note(HOME);
    expect(received).toHaveLength(1);
  });

  it('let an AI name a version, without showing it what may be a password', async () => {
    const paths = ['a.txt', '.env'];
    const suggest = { type: 'git-suggest', folder: HOME, paths, language: 'fr' } as const;
    await versions.receive(suggest, HOME, send);
    expect(received).toEqual([{ type: 'git-text', folder: HOME, text: 'Add a page' }]);
    expect(asked[0]).toContain('inside a.txt');
    expect(asked[0]).not.toContain('.env');
    expect(asked[0]).toContain('First page');
    expect(asked[0]).toContain('in French');

    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    answer = () => Promise.reject(new Error('no answer'));
    await versions.receive(suggest, HOME, send);
    expect(received.at(-1)).toMatchObject({ text: null });
    quiet.mockRestore();
    writer = null;
    expect(await versions.receive(suggest, HOME, send)).toBe('agent-missing');
  });
});

describe('the words of a version', () => {
  it('are asked with a share for each file, however long the first one is', () => {
    const files = [diffOf('long.txt', 'x'.repeat(90_000)), diffOf('short.txt', 'the end'), null];
    const names = Array.from({ length: 130 }, (_, i) => `f${i}.txt`);
    const text = textRequest({ files, names, former: [], language: 'en' });
    expect(text.length).toBeLessThan(18_000);
    expect(text).toContain('+the end');
    expect(text).toContain('… and 10 more');
    expect(text).toContain('in English');
    expect(text).not.toContain('last commits, for');
  });

  it('are taken out of what the AI puts around them', () => {
    expect(readText('```\nAdd a page\n\n- blue\n```\nDone!')).toBe('Add a page\n\n- blue');
    expect(readText('« Ajoute une page »')).toBe('Ajoute une page');
    expect(readText('  \n ')).toBeNull();
    expect(readText('a'.repeat(9000))?.length).toBeLessThan(2000);
  });

  it('start with the last request that changed files', () => {
    const say = (text: string, more: Partial<ChatMessage> = {}): ChatMessage =>
      ({ from: 'user', text, ...more }) as ChatMessage;
    const changes = {} as NonNullable<ChatMessage['changes']>;
    const done = say('Ajoute un bouton pause. Il doit être rond, à droite.', { changes });
    expect(titleFrom([done, say('Merci !')])).toBe('Ajoute un bouton pause');
    expect(titleFrom([say('Bonjour')])).toBe('');
    const long = titleFrom([say('un mot '.repeat(40), { changes })]);
    expect(long.length).toBeLessThanOrEqual(72);
    expect(long).toMatch(/mot…$/);
  });

  it('are clear for the versions that Git names by itself', () => {
    const received = "Merge remote-tracking branch 'refs/remotes/origin/main'";
    expect(readTitle(received, 'fr')).toBe('Versions récupérées');
    expect(readTitle("Merge branch 'main' of https://a.example/b", 'en')).toBe('Versions received');
    expect(readTitle("Merge branch 'original' into main", 'fr')).toBe(
      'Branche « original » réunie',
    );
    expect(readTitle('Merge the two menus', 'fr')).toBe('Merge the two menus');
  });
});

describe('the choices of the person', () => {
  it('win for each file, and a key is never taken by itself', () => {
    const none = new Map<string, boolean>();
    expect(isTaken(fileOf('a.txt'), none)).toBe(true);
    expect(isTaken(fileOf('.env', { isSecret: true }), none)).toBe(false);
    expect(isTaken(fileOf('.env', { isSecret: true }), new Map([['.env', true]]))).toBe(true);
    expect(isTaken(fileOf('a.txt'), new Map([['a.txt', false]]))).toBe(false);
    expect(isTaken(fileOf('a.txt', { isClash: true }), new Map([['a.txt', true]]))).toBe(false);
  });

  it('open GitHub with a name that it accepts, for a private place', () => {
    const page = new URL(newPlace('Mon été & moi !'));
    expect(page.origin + page.pathname).toBe('https://github.com/new');
    expect(page.searchParams.get('name')).toBe('Mon-ete-moi');
    expect(page.searchParams.get('visibility')).toBe('private');
  });
});
