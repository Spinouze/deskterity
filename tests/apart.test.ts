import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../server/app.ts';
import type { Send } from '../server/pages.ts';
import { Copies } from '../server/copies.ts';
import type { Host } from '../server/driver.ts';
import { findGit } from '../server/git-program.ts';
import { Git } from '../server/git.ts';
import { MediaStore } from '../server/media.ts';
import { Previews } from '../server/preview.ts';
import { Projects } from '../server/projects.ts';
import { findProviders } from '../server/providers.ts';
import { SettingsFile } from '../server/settings.ts';
import { Store } from '../server/store.ts';
import { ToolHub } from '../server/tools.ts';
import { Vault } from '../server/vault.ts';
import { suggestConfig, type Config } from '../shared/config.ts';
import type { Conversation, ServerMessage } from '../shared/protocol.ts';

const program = findGit();
const run = promisify(execFile);
const PAGE = 'one\ntwo\nthree\nfour\nfive\n';

let home: string;
let project: string;
let app: App;
let env: NodeJS.ProcessEnv;
let hosts: Host[];
let sent: string[];
let config: Config;

const git = async (where: string, ...args: string[]): Promise<string> => {
  const name = ['-c', 'user.name=Someone', '-c', 'user.email=a@b.c'];
  return (await run(program ?? 'git', [...name, ...args], { cwd: where, env })).stdout.trim();
};
const write = (where: string, name: string, text: string): Promise<void> =>
  writeFile(path.join(where, name), text);
const read = (where: string, name: string): Promise<string> =>
  readFile(path.join(where, name), 'utf8');

/** The same folder as before: what a new start of Deskterity finds. */
async function start(): Promise<void> {
  hosts = [];
  const providers = findProviders(home);
  Object.assign(providers.claude.info, { isFound: true, models: [{ id: 'one', name: 'One' }] });
  providers.claude.start = (host) => {
    hosts.push(host);
    host.log.conversation.sessionId ??= 'mine';
    return {
      send: (text) => void sent.push(text),
      judge: async () => undefined,
      interrupt: async () => undefined,
      compact: async () => true,
      close: () => undefined,
    };
  };
  config = suggestConfig([providers.claude.info]);
  const vault = new Vault(path.join(home, 'accounts.json'));
  const media = new MediaStore(path.join(home, 'media'));
  const own = new Git({ env });
  app = new App({
    git: own,
    copies: new Copies({
      git: own,
      file: path.join(home, 'copies.json'),
      home: path.join(home, 'copies'),
    }),
    projects: new Projects(path.join(home, 'projects.json'), path.join(home, 'made')),
    previews: new Previews('test'),
    vault,
    media,
    providers,
    tools: new ToolHub(vault, media, 1),
    store: new Store(path.join(home, 'conversations')),
    settings: new SettingsFile(path.join(home, 'config.yaml')),
  });
  await app.load();
}

async function say(message: object, isPhone = false): Promise<ServerMessage[]> {
  const received: ServerMessage[] = [];
  const send: Send = (answer) => received.push(answer);
  if (isPhone) send.isPhone = true;
  await app.receive(JSON.stringify(message), send);
  return received;
}
async function begin(more: object = {}): Promise<Conversation> {
  const answers = await say({
    type: 'create',
    project: { folder: project },
    provider: 'claude',
    model: 'one',
    approvals: 'ask',
    effort: 'auto',
    text: 'Ajoute un bouton',
    ...more,
  });
  const answer = answers.find(({ type }) => type === 'conversation');
  if (answer?.type !== 'conversation') throw new Error(JSON.stringify(answers));
  return answer.conversation;
}
/** The agent is done. */
const end = ({ id }: Pick<Conversation, 'id'>): void => {
  const host = hosts.findLast(({ log }) => log.conversation.id === id);
  if (!host) throw new Error('This agent has not started.');
  host.log.endTurn(null);
  host.changed();
};
const told = async (message: object): Promise<string[]> =>
  (await say(message)).flatMap((one) => (one.type === 'error' ? [one.code] : []));
const join = async (conversation: Conversation, isPhone = false) =>
  (await say({ type: 'copy-join', conversationId: conversation.id }, isPhone)).find(
    ({ type }) => type === 'copy-joined',
  );

describe.skipIf(program === null)('a conversation apart', () => {
  beforeEach(async () => {
    // The short names of Windows would not be those that Git gives.
    home = await realpath(await mkdtemp(path.join(os.tmpdir(), 'deskterity-')));
    project = path.join(home, 'Boulangerie');
    env = {
      ...process.env,
      HOME: home,
      GIT_CONFIG_GLOBAL: path.join(home, 'settings'),
      GIT_CONFIG_NOSYSTEM: '1',
    };
    sent = [];
    await mkdir(project);
    await git(project, 'init', '--quiet', '--initial-branch=main');
    await write(project, 'page.txt', PAGE);
    await git(project, 'add', '--all');
    await git(project, 'commit', '--quiet', '--message', 'First');
    await start();
    await say({ type: 'configure', config });
    await say({ type: 'add-project', folder: project });
  });
  afterEach(async () => {
    await app.close();
    await rm(home, { recursive: true, force: true, maxRetries: 5 });
  });

  it('only takes a copy when an agent already works in the project', async () => {
    const first = await begin();
    expect(first).toMatchObject({ folder: project });
    expect(first.apart).toBeUndefined();
    const second = await begin();
    expect(second.apart).toMatchObject({ project, branch: 'deskterity/ajoute-un-bouton' });
    expect(second.folder).not.toBe(project);
    expect(await read(second.folder, 'page.txt')).toBe(PAGE);
    // What the AI must know of its place comes with the first request.
    expect(sent.at(-1)).toContain(project);
    // The person chose the project itself.
    expect((await begin({ isApart: false })).folder).toBe(project);
    await say({ type: 'configure', config: { ...config, copies: 'never' } });
    expect((await begin()).folder).toBe(project);
    await say({ type: 'configure', config: { ...config, copies: 'always' } });
    expect((await begin()).apart).toBeDefined();
  }, 20_000);

  it('says why there is no copy, or works in the project when nobody asked for one', async () => {
    const plain = path.join(home, 'plain');
    await mkdir(plain);
    await say({ type: 'add-project', folder: plain });
    const look = await say({ type: 'copy-look', folder: plain });
    expect(look).toContainEqual({ type: 'copy', folder: plain, check: { kind: 'no-versions' } });
    await write(project, 'page.txt', 'changed\n');
    expect(await say({ type: 'copy-look', folder: project })).toContainEqual({
      type: 'copy',
      folder: project,
      check: { kind: 'ready', unsaved: 1 },
    });
    const wanted = {
      type: 'create',
      project: { folder: plain },
      provider: 'claude',
      model: 'one',
      approvals: 'ask',
      effort: 'auto',
      text: 'Hello',
    };
    expect(await told({ ...wanted, isApart: true })).toEqual(['copy-refused']);
    await say({ type: 'configure', config: { ...config, copies: 'always' } });
    expect((await begin({ project: { folder: plain } })).folder).toBe(plain);
  }, 20_000);

  it('gives its work to the project when the person says so', async () => {
    const conversation = await begin({ isApart: true });
    await write(conversation.folder, 'button.txt', 'a button\n');
    // Its agent is still at work.
    expect(await join(conversation)).toMatchObject({ problem: 'at-work' });
    end(conversation);
    await vi.waitFor(() => expect(conversation.apart?.waiting).toEqual({ files: 1, versions: 0 }), {
      timeout: 15_000,
    });
    expect(existsSync(path.join(project, 'button.txt'))).toBe(false);
    // A phone may do it too, and never throw the work away.
    expect(await join(conversation, true)).toMatchObject({ problem: null, into: 'main' });
    expect(await read(project, 'button.txt')).toBe('a button\n');
    await vi.waitFor(() => expect(conversation.apart?.waiting).toEqual({ files: 0, versions: 0 }), {
      timeout: 15_000,
    });
    // The conversation goes on in its copy, then in the project.
    expect(conversation.folder).not.toBe(project);
    const copy = conversation.folder;
    const leave = { type: 'copy-leave', conversationId: conversation.id, keeps: true };
    expect(await say(leave, true)).toContainEqual(expect.objectContaining({ type: 'error' }));
    expect(conversation.apart).toBeDefined();
    expect(await told(leave)).toEqual([]);
    expect(conversation.folder).toBe(project);
    expect(conversation.apart).toBeUndefined();
    await vi.waitFor(() => expect(existsSync(copy)).toBe(false), { timeout: 15_000 });
    sent = [];
    await say({ type: 'send', conversationId: conversation.id, text: 'Et ensuite ?' });
    expect(sent[0]).toContain(project);
  }, 20_000);

  it('keeps the work it did not give in a branch, or loses it when the person says so', async () => {
    const kept = await begin({ isApart: true });
    const lost = await begin({ isApart: true, text: 'Change le titre' });
    for (const one of [kept, lost]) {
      await write(one.folder, 'page.txt', `${one.title}\n`);
      end(one);
    }
    await say({ type: 'copy-leave', conversationId: kept.id, keeps: true });
    await say({ type: 'copy-leave', conversationId: lost.id, keeps: false });
    await vi.waitFor(
      async () =>
        expect((await git(project, 'branch', '--format=%(refname:short)')).split('\n')).toEqual([
          'deskterity/ajoute-un-bouton',
          'main',
        ]),
      { timeout: 8000 },
    );
    expect(await git(project, 'show', 'deskterity/ajoute-un-bouton:page.txt')).toBe(
      'Ajoute un bouton',
    );
    expect(await read(project, 'page.txt')).toBe(PAGE);
  }, 20_000);

  it('goes back to the project when it is put away with nothing left to give', async () => {
    const conversation = await begin({ isApart: true });
    const { folder } = conversation;
    end(conversation);
    await say({ type: 'place', conversationId: conversation.id, isArchived: true });
    await vi.waitFor(() => expect(conversation.apart).toBeUndefined(), { timeout: 15_000 });
    expect(conversation.folder).toBe(project);
    await vi.waitFor(() => expect(existsSync(folder)).toBe(false), { timeout: 15_000 });
  }, 20_000);

  it('finds its copy again after a new start, even when the folder is gone', async () => {
    const { id, folder } = await begin({ isApart: true });
    end({ id });
    await app.close();
    await rm(folder, { recursive: true, force: true });
    await start();
    await say({ type: 'configure', config });
    sent = [];
    expect(await told({ type: 'send', conversationId: id, text: 'Continue' })).toEqual([]);
    expect(sent).toHaveLength(1);
    expect(await read(folder, 'page.txt')).toBe(PAGE);
  }, 20_000);

  it('keeps its copy while a deletion can be undone', async () => {
    const { id, folder } = await begin({ isApart: true });
    await write(folder, 'page.txt', 'new\n');
    end({ id });
    await say({ type: 'delete', conversationId: id });
    expect(existsSync(folder)).toBe(true);
    await say({ type: 'restore', conversationId: id });
    expect(await read(folder, 'page.txt')).toBe('new\n');
    expect(await told({ type: 'send', conversationId: id, text: 'Continue' })).toEqual([]);
  }, 20_000);

  it('only opens the known folders', async () => {
    const { folder } = await begin({ isApart: true });
    const look = { type: 'git-look', folder };
    expect(await told(look)).toEqual([]);
    expect(await told({ ...look, folder: home })).toEqual(['folder-not-found']);
    // A copy keeps its branch.
    expect(await told({ type: 'git-branch', folder, name: 'main', isNew: false })).toEqual([
      'invalid-request',
    ]);
  }, 20_000);
});
