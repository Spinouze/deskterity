import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Previews } from '../server/preview.ts';
import { App } from '../server/app.ts';
import { createFolder, listFolder, readShellFolder } from '../server/computer.ts';
import type { StartDriver } from '../server/driver.ts';
import { unwrapCommand } from '../server/drivers/codex.ts';
import { MediaStore } from '../server/media.ts';
import { nameFrom, Projects } from '../server/projects.ts';
import { findProviders } from '../server/providers.ts';
import { SettingsFile } from '../server/settings.ts';
import { Store } from '../server/store.ts';
import { ToolHub } from '../server/tools.ts';
import { Vault } from '../server/vault.ts';
import type { ServerMessage } from '../shared/protocol.ts';

let folder: string;
let made: string;
let projects: Projects;
let app: App;
let received: ServerMessage[] = [];

beforeAll(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'deskterity-'));
  made = path.join(folder, 'made');
  projects = new Projects(path.join(folder, 'projects.json'), made);
  const vault = new Vault(path.join(folder, 'accounts.json'));
  const media = new MediaStore(path.join(folder, 'media'));
  const providers = findProviders(folder);
  // An AI that does nothing: these tests are about folders.
  const start: StartDriver = () => ({
    send: () => undefined,
    judge: async () => undefined,
    interrupt: () => Promise.resolve(),
    compact: () => Promise.resolve(true),
    close: () => undefined,
  });
  providers.claude.info.isFound = true;
  providers.claude.start = start;
  providers.claude.info.models = [{ id: 'haiku', name: 'Haiku' }];
  app = new App({
    previews: new Previews('test'),
    vault,
    media,
    projects,
    providers,
    tools: new ToolHub(vault, media, 1),
    store: new Store(path.join(folder, 'conversations')),
    settings: new SettingsFile(path.join(folder, 'config.yaml')),
  });
  await app.load();
  app.connect((message) => received.push(message));
});
afterAll(async () => {
  await app.close();
  await rm(folder, { recursive: true, force: true });
});

const say = async (message: Record<string, unknown>): Promise<ServerMessage[]> => {
  received = [];
  await app.receive(JSON.stringify(message), (answer) => received.push(answer));
  // The local AIs of this computer, and the conversations of the tests before, speak at any time.
  const about = message.conversationId;
  return received.filter((answer) => {
    if (answer.type !== 'conversation') return answer.type !== 'provider';
    return about === undefined ? answer.created : answer.conversation.id === about;
  });
};
const ask = (project: object, text: string): Promise<ServerMessage[]> =>
  say({
    type: 'create',
    project,
    provider: 'claude',
    model: 'default',
    approvals: 'ask',
    effort: 'auto',
    text,
  });

describe('names', () => {
  it('come from the request when the person gave none', () => {
    expect(nameFrom('Crée une page web avec un minuteur de 25 minutes')).toBe(
      'Page web avec un minuteur',
    );
    expect(nameFrom('Dessine un chat simple dans chat.svg, puis')).toBe('Dessine un chat simple');
    expect(nameFrom('Crée minuteur.html')).toBe('Minuteur');
    expect(nameFrom('Un site !\nAvec des photos')).toBe('Un site');
    expect(nameFrom('a'.repeat(80))).toHaveLength(36);
  });

  it('always give a folder that is new and inside its place', async () => {
    const parent = path.join(folder, 'names');
    await mkdir(parent);
    for (const [name, expected] of [
      ['Mon été', 'Mon été'],
      ['Mon été', 'Mon été 2'],
      ['../../outside', 'outside'],
      ['a/b: "c"?', 'a b c'],
      ['...', 'Deskterity'],
      ['CON', 'Deskterity CON'],
    ] as const) {
      expect(await createFolder(parent, name)).toBe(path.join(parent, expected));
    }
  });
});

describe('folders of the person', () => {
  it('are where Windows says', () => {
    const output = [
      'HKEY_CURRENT_USER',
      '    Desktop    REG_EXPAND_SZ    C:\\Users\\me\\OneDrive\\My desk',
      '    Personal    REG_SZ    D:\\Docs',
    ].join('\r\n');
    expect(readShellFolder(output, 'desktop')).toBe('C:\\Users\\me\\OneDrive\\My desk');
    expect(readShellFolder(output, 'documents')).toBe('D:\\Docs');
    expect(readShellFolder(output, 'downloads')).toBeNull();
  });
});

describe('projects', () => {
  it('start from a request alone', async () => {
    const answers = await ask({ name: '' }, 'Dessine un chat');
    expect(answers.at(-1)).toMatchObject({ type: 'conversation', created: true });
    expect(projects.list).toEqual([
      { name: 'Dessine un chat', folder: path.join(made, 'Dessine un chat') },
    ]);
    expect(await readdir(made)).toEqual(['Dessine un chat']);
  });

  it('can be renamed without moving their files', async () => {
    const [project] = projects.list;
    await say({ type: 'rename-project', folder: project?.folder, name: 'Mon chat' });
    expect(projects.list[0]).toEqual({ ...project, name: 'Mon chat' });
    const saved = new Projects(path.join(folder, 'projects.json'), made);
    await saved.load();
    expect(saved.list).toEqual(projects.list);
  });

  it('can be created without a first request', async () => {
    const before = projects.list.length;
    await say({ type: 'create-project', name: 'Empty one' });
    expect(projects.list).toHaveLength(before + 1);
    const made = projects.list.at(-1);
    expect(made?.name).toBe('Empty one');
    // The same name again gets a number, so that both can be told apart.
    await say({ type: 'create-project', name: 'empty one' });
    const twin = projects.list.at(-1);
    expect(twin?.name).toBe('empty one 2');
    await say({ type: 'remove-project', folder: twin?.folder ?? '' });
    await say({ type: 'remove-project', folder: made?.folder ?? '' });
    expect(projects.list).toHaveLength(before);
  });

  it('can be any folder, except a whole account or a disk', async () => {
    const own = path.join(folder, 'own');
    await mkdir(own);
    await say({ type: 'add-project', folder: own });
    await say({ type: 'add-project', folder: own });
    expect(projects.list).toHaveLength(2);
    for (const wide of [os.homedir(), path.parse(os.homedir()).root]) {
      expect((await listFolder(wide))?.isTooWide).toBe(true);
      // The work of a former conversation may go on meanwhile.
      const answers = await say({ type: 'add-project', folder: wide });
      expect(answers.filter(({ type }) => type !== 'conversation')).toEqual([
        { type: 'error', code: 'invalid-request' },
      ]);
    }
    expect((await listFolder(own))?.isTooWide).toBe(false);
  });

  it('are the only folders where an agent can work or that can be opened', async () => {
    const other = path.join(folder, 'names');
    const refused = [{ type: 'error', code: 'invalid-request' }];
    expect(await ask({ folder: other }, 'Hi')).toEqual(refused);
    expect(await say({ type: 'open-folder', folder: other })).toEqual(refused);
  });

  it('leave their files when they are removed', async () => {
    const [project] = projects.list;
    const target = project?.folder ?? '';
    await writeFile(path.join(target, 'cat.svg'), '<svg/>');
    const answers = await say({ type: 'remove-project', folder: target });
    expect(answers.map(({ type }) => type)).toEqual(['deleted', 'projects']);
    expect(projects.list).toHaveLength(1);
    expect(await readdir(target)).toEqual(['cat.svg']);
  });

  it('list the folders of a new one at once', async () => {
    const [answer] = await say({ type: 'create-folder', path: folder, name: 'Vacances' });
    expect(answer).toMatchObject({ listing: { path: path.join(folder, 'Vacances') } });
  });
});

describe('conversations', () => {
  it('can change model, among those of their AI', async () => {
    const answers = await ask({ folder: projects.list[0]?.folder }, 'Another request');
    const created = answers.find((one) => one.type === 'conversation');
    if (created?.type !== 'conversation') throw new Error('Not created');
    const { conversation } = created;
    const change = (model: string) =>
      say({
        type: 'adjust',
        conversationId: conversation.id,
        model,
        approvals: 'ask',
        effort: 'auto',
      });
    await say({ type: 'stop', conversationId: conversation.id });
    await change('gpt-unknown');
    expect(conversation.model).toBe('default');
    await change('haiku');
    expect(conversation.model).toBe('haiku');
    await say({
      type: 'adjust',
      conversationId: conversation.id,
      approvals: 'plan',
      effort: 'auto',
    });
    expect(conversation).toMatchObject({ model: 'haiku', approvals: 'plan' });
  });

  it('can move to another known project, and nowhere else', async () => {
    const made1 = (await ask({ name: 'From' }, 'Hi')).at(-1);
    if (made1?.type !== 'conversation') throw new Error('No conversation.');
    const { id, folder: from } = made1.conversation;
    await say({ type: 'create-project', name: 'To' });
    const to = projects.list.at(-1)?.folder ?? '';
    expect(await say({ type: 'move', conversationId: id, folder: made })).toEqual([
      { type: 'error', code: 'invalid-request' },
    ]);
    // Not while an agent works.
    expect(await say({ type: 'move', conversationId: id, folder: to })).toEqual([
      { type: 'error', code: 'agent-busy' },
    ]);
    await say({ type: 'stop', conversationId: id });
    expect(await say({ type: 'move', conversationId: id, folder: to })).toEqual([]);
    expect(made1.conversation.folder).toBe(to);
    expect(to).not.toBe(from);
  });

  it('can come back after it was deleted, once', async () => {
    const created = (await ask({ folder: projects.list[0]?.folder }, 'Keep me')).at(-1);
    if (created?.type !== 'conversation') throw new Error('No conversation.');
    const { id, folder: place } = created.conversation;
    const file = path.join(folder, 'conversations', `${id}.json`);
    const isGone = [{ type: 'error', code: 'invalid-request' }];
    expect(await say({ type: 'restore', conversationId: id })).toEqual(isGone);
    expect(await say({ type: 'delete', conversationId: id })).toEqual([
      { type: 'deleted', conversationId: id },
    ]);
    await expect(readFile(file)).rejects.toThrow();
    const [back] = await say({ type: 'restore', conversationId: id });
    expect(back).toMatchObject({ conversation: { id, folder: place, title: 'Keep me' } });
    // Its agent stopped with it, and it can be used again.
    expect(back).toMatchObject({ conversation: { agents: [{ status: 'idle' }], pending: [] } });
    expect(await readFile(file, 'utf8')).toContain('Keep me');
    expect(await say({ type: 'rename', conversationId: id, name: 'Kept' })).toEqual([]);
    expect(await say({ type: 'restore', conversationId: id })).toEqual(isGone);
  });

  it('can be renamed', async () => {
    const answers = await ask({ folder: projects.list[0]?.folder }, 'A long request');
    const created = answers.find((one) => one.type === 'conversation');
    if (created?.type !== 'conversation') throw new Error('Not created');
    const { conversation } = created;
    await say({ type: 'rename', conversationId: conversation.id, name: 'Short' });
    await vi.waitFor(() => expect(conversation.title).toBe('Short'));
  });
});

describe('commands of Codex', () => {
  it('are shown as they will run', () => {
    expect(
      unwrapCommand(String.raw`"C:\\Windows\\powershell.exe" -Command "Copy-Item 'C:\\a' \"b\""`),
    ).toBe(String.raw`Copy-Item 'C:\a' "b"`);
    expect(unwrapCommand(`bash -lc 'ls -la'`)).toBe('ls -la');
    expect(unwrapCommand('bash -lc "a" && "b"')).toBe('"a" && "b"');
  });
});
