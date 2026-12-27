import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../server/app.ts';
import { Attachments } from '../server/attachments.ts';
import { isBorrowed } from '../server/driver.ts';
import { canWorkIn, modelNow, OldConversations, projectName, Replay } from '../server/imports.ts';
import { MediaStore } from '../server/media.ts';
import { endOf, findClaudeFile, originOf, replayClaude } from '../server/old-claude.ts';
import { ownWords } from '../server/old-words.ts';
import { Previews } from '../server/preview.ts';
import { Projects } from '../server/projects.ts';
import { findProviders } from '../server/providers.ts';
import { Session } from '../server/session.ts';
import { SettingsFile } from '../server/settings.ts';
import { Store } from '../server/store.ts';
import { ToolHub } from '../server/tools.ts';
import { Vault } from '../server/vault.ts';
import { newConversation } from '../server/worklog.ts';
import type { ServerMessage } from '../shared/protocol.ts';

const ID = '3f0c9f2e-6d0f-4f0a-9a53-0d6a5d1f7b11';
const DOT = 'iVBORw0KGgo=';
let home: string;

beforeEach(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), 'deskterity-old-'));
});
afterEach(() => rm(home, { recursive: true, force: true }));

const blank = () =>
  newConversation({
    id: ID,
    provider: 'claude',
    folder: home,
    model: 'default',
    approvals: 'ask',
    effort: 'auto',
    text: 'Old',
    now: 5,
  });

const hour = (minute: number): string => new Date(Date.UTC(2026, 10, 3, 10, minute)).toISOString();

/** The rows of a file, as Claude Code writes them. */
async function write(rows: object[], end = '\n'): Promise<string> {
  const folder = path.join(home, 'projects', 'C--work');
  await mkdir(folder, { recursive: true });
  const file = path.join(folder, `${ID}.jsonl`);
  await writeFile(file, rows.map((row) => JSON.stringify(row)).join('\n') + end);
  return file;
}
const said = (minute: number, content: unknown, more: object = {}): object => ({
  type: 'user',
  uuid: `u${minute}`,
  timestamp: hour(minute),
  cwd: 'C:\\work',
  entrypoint: 't3-code',
  message: { role: 'user', content },
  ...more,
});
const answered = (minute: number, block: object, more: object = {}): object => ({
  type: 'assistant',
  uuid: `a${minute}`,
  timestamp: hour(minute),
  message: { role: 'assistant', model: 'claude-opus-5-6', content: [block] },
  ...more,
});

describe('the words of the person', () => {
  it('leaves out what the programs wrote around them', () => {
    expect(ownWords('<system-reminder>\nKeep it.\n</system-reminder>\nMake a page')).toBe(
      'Make a page',
    );
    expect(ownWords('<task-notification>done</task-notification>')).toBe('');
    expect(ownWords('Look <t3_context v="1"><context kind="image">x</context></t3_context>')).toBe(
      'Look',
    );
    expect(ownWords('[Request interrupted by user for tool use]')).toBe('');
  });

  it('keeps the page that they pasted', () => {
    const page = '<my-button>Go</my-button>\n<section>Hello</section>';
    expect(ownWords(page)).toBe(page);
    expect(ownWords('Fix:\n<pasted_content id="7">\na = 1\n</pasted_content>')).toBe('Fix:\na = 1');
  });

  it('understands commands, and requests with files', () => {
    const command =
      '<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>now</command-args>';
    expect(ownWords(command)).toBe('/review now');
    expect(
      ownWords('# Files mentioned by the user:\n\n## a.png: C:\\a.png\n\n## My request:\nCut it'),
    ).toBe('Cut it');
  });
});

describe('a conversation of Claude Code', () => {
  it('is told again with its hours, its actions and its pictures', async () => {
    const file = await write([
      { type: 'custom-title', customTitle: 'Bread' },
      said(0, [
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: DOT } },
        { type: 'text', text: 'Draw this' },
      ]),
      answered(1, { type: 'thinking', thinking: 'hm' }),
      answered(2, { type: 'text', text: 'I look.' }),
      answered(3, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }),
      said(4, [{ type: 'tool_result', tool_use_id: 't1', content: 'a.txt' }]),
      answered(5, { type: 'text', text: 'Done.' }),
      { type: 'system', subtype: 'compact_boundary', uuid: 's6', timestamp: hour(6) },
      said(7, 'The summary', { isCompactSummary: true }),
      said(8, 'A note of the program', { isMeta: true }),
      said(9, 'A helper speaks', { isSidechain: true }),
      said(10, 'It is over', { origin: { kind: 'task-notification' } }),
      said(11, 'And in blue?', { origin: { kind: 'human' } }),
      answered(12, { type: 'text', text: 'Blue.' }),
    ]);
    const before = await readFile(file);
    const conversation = blank();
    const attachments = new Attachments(path.join(home, 'attachments'));
    const replay = new Replay(conversation, attachments);
    await replayClaude(file, replay);
    await replay.finish();

    expect(conversation.messages.map(({ from, text }) => [from, text])).toEqual([
      ['user', 'Draw this'],
      ['agent', 'I look.'],
      ['agent', 'Done.'],
      ['note', ''],
      ['user', 'And in blue?'],
      ['agent', 'Blue.'],
    ]);
    expect(conversation.messages[1]).toMatchObject({
      at: Date.parse(hour(2)),
      model: 'claude-opus-5-6',
    });
    expect(conversation.createdAt).toBe(Date.parse(hour(0)));
    expect(conversation.updatedAt).toBe(Date.parse(hour(12)));
    const [picture] = conversation.messages[0]?.files ?? [];
    expect(picture?.name).toBe('image.png');
    expect((await attachments.open(picture ? [picture] : []))[0]?.picture?.data).toBe(DOT);
    const [lead] = conversation.agents;
    expect(lead?.status).toBe('idle');
    expect(lead?.activities.find(({ id }) => id === 't1')).toMatchObject({
      kind: 'run',
      state: 'ok',
      lines: [{ text: 'a.txt' }],
    });
    expect(await readFile(file)).toEqual(before);
  });

  it('also has what the person wrote while the agent worked', async () => {
    const queued = (origin: string, text: string): object => ({
      type: 'attachment',
      timestamp: hour(2),
      attachment: {
        type: 'queued_command',
        commandMode: 'prompt',
        prompt: text,
        origin: { kind: origin },
      },
    });
    const file = await write([
      said(0, 'Go'),
      queued('human', 'Faster'),
      queued('peer', 'From an agent'),
    ]);
    const replay = new Replay(blank());
    await replayClaude(file, replay);
    expect(replay.log.conversation.messages.map(({ text }) => text)).toEqual(['Go', 'Faster']);
  });

  it('survives long results, damaged lines and rows written twice', async () => {
    const again = said(0, 'Go');
    const file = await write(
      [
        again,
        answered(1, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }),
        said(2, [{ type: 'tool_result', tool_use_id: 't1', content: 'x'.repeat(300_000) }]),
        again,
        { type: 'api-request-blob', data: 'y'.repeat(3_000_000) },
        answered(3, { type: 'text', text: 'Good.' }),
      ],
      '\n{"type":"assistant","mess',
    );
    const replay = new Replay(blank());
    await replayClaude(file, replay);
    const { messages, agents } = replay.log.conversation;
    expect(messages.map(({ text }) => text)).toEqual(['Go', 'Good.']);
    expect(agents[0]?.activities[0]?.state).toBe('ok');
  });

  it('is found by its name, with where and when it was', async () => {
    const file = await write([{ type: 'mode' }, said(0, 'Go'), said(3, 'On')]);
    const root = path.join(home, 'projects');
    expect(await findClaudeFile(ID, root)).toBe(file);
    expect(await findClaudeFile('../secret', root)).toBeNull();
    expect(await originOf(file)).toEqual({ folder: 'C:\\work', app: 't3-code', isOwn: false });
    expect(await endOf(file)).toBe(Date.parse(hour(3)));
  });
});

it('knows the conversations that Deskterity made', async () => {
  const file = await write([said(0, '<media>\nm\n</media>\n\n<apps>\na\n</apps>\n\nGo')]);
  expect((await originOf(file)).isOwn).toBe(true);
});

it('goes on with the model of the same name', () => {
  expect(modelNow(['opus', 'haiku'], 'claude-haiku-4-5')).toBe('haiku');
  expect(modelNow(['gpt-6-luna'], 'gpt-6-luna')).toBe('gpt-6-luna');
  expect(modelNow(['gpt-6-luna'], 'gpt-5')).toBe('default');
  expect(modelNow(['opus'], null)).toBe('default');
});

describe('in the app', () => {
  it('is copied once, and the AI works in a copy of its record', async () => {
    const file = await write([
      said(0, 'Bake bread'),
      answered(1, { type: 'text', text: 'Baked.' }),
    ]);
    const work = path.join(home, 'work');
    await mkdir(work);
    const projects = new Projects(path.join(home, 'projects.json'), path.join(home, 'made'));
    const providers = findProviders(home);
    Object.assign(providers.claude.info, { isFound: true, models: [{ id: 'opus', name: 'Opus' }] });
    const started: { isBorrowed: boolean; text: string }[] = [];
    providers.claude.start = ({ log }) => {
      const { conversation } = log;
      const isCopy = isBorrowed(conversation);
      conversation.sessionId = 'mine';
      return {
        send: (text) => void started.push({ isBorrowed: isCopy, text }),
        judge: async () => undefined,
        interrupt: async () => undefined,
        compact: async () => true,
        close: () => undefined,
      };
    };
    const vault = new Vault(path.join(home, 'accounts.json'));
    const media = new MediaStore(path.join(home, 'media'));
    const old = {
      id: ID,
      provider: 'claude' as const,
      title: 'Bread',
      folder: work,
      app: 'T3 Code',
      at: 5,
      isFresh: false,
      source: { file },
    };
    const app = new App({
      old: new OldConversations({ projects, claude: async () => [old], codex: () => null }),
      projects,
      previews: new Previews('test'),
      vault,
      media,
      providers,
      tools: new ToolHub(vault, media, 1),
      store: new Store(path.join(home, 'conversations')),
      settings: new SettingsFile(path.join(home, 'config.yaml')),
    });
    await app.load();
    const all: ServerMessage[] = [];
    const say = async (message: object): Promise<void> =>
      app.receive(JSON.stringify(message), (one) => all.push(one));
    const listed = () => all.findLast(({ type }) => type === 'old');

    await say({ type: 'list-old' });
    expect(listed()).toMatchObject({
      conversations: [{ id: ID, title: 'Bread', project: null }],
    });
    await say({ type: 'take-old', ids: [ID], place: 'Imported' });
    expect(all.at(-1)).toEqual({ type: 'taken', count: 1, missed: [] });
    await say({ type: 'list-old' });
    expect(listed()).toEqual({ type: 'old', conversations: [] });

    const [copy] = await new Store(path.join(home, 'conversations')).load();
    expect(copy).toMatchObject({
      title: 'Bread',
      model: 'opus',
      folder: path.join(home, 'made', 'Imported'),
      origin: { sessionId: ID, app: 'T3 Code' },
      sessionId: ID,
      messages: [{ text: 'Bake bread' }, { text: 'Baked.' }],
    });
    const send = (text: string) => say({ type: 'send', conversationId: copy?.id, text });
    await send('And a cake?');
    expect(started[0]?.isBorrowed).toBe(true);
    expect(started[0]?.text).toContain(`stay in ${work}`);
    expect(started[0]?.text).not.toContain('Baked.');

    // Deleting the copy never touches what the other app keeps.
    const before = await readFile(file, 'utf8');
    await say({ type: 'delete', conversationId: copy?.id });
    await app.close();
    expect(await new Store(path.join(home, 'conversations')).load()).toEqual([]);
    expect(await readFile(file, 'utf8')).toBe(before);
  });

  it('can only read the end again', () => {
    const conversation = blank();
    Object.assign(conversation, { sessionId: ID, origin: { sessionId: ID, app: 'Claude' } });
    conversation.untold = [{ kind: 'folder', from: 'C:\\' }];
    const session = new Session(conversation, {
      start: () => {
        throw new Error('Not now.');
      },
      tools: () => [],
      collect: async () => [],
      onChange: () => undefined,
      onQuota: () => undefined,
    });
    expect(session.readLess()).toBe(true);
    expect(conversation.sessionId).toBeNull();
    expect(conversation.untold).toEqual([{ kind: 'folder', from: 'C:\\' }, { kind: 'short' }]);
    expect(session.readLess()).toBe(false);
  });
});

describe('where an old conversation goes on', () => {
  it('is never a disk, the account, or what a program hides', async () => {
    const account = path.join(home, 'account');
    await mkdir(path.join(account, 'work'), { recursive: true });
    expect(await canWorkIn(path.parse(home).root, account)).toBe(false);
    expect(await canWorkIn(account, account)).toBe(false);
    expect(await canWorkIn(path.join(account, 'gone'), account)).toBe(false);
    // The folder of this test is among the hidden ones.
    expect(await canWorkIn(path.join(account, 'work'), account)).toBe(false);
    expect(await canWorkIn(import.meta.dirname, account)).toBe(true);
  });

  it('has a name that means something', () => {
    const nameOf = (folder: string, title: string): string => projectName({ folder, title });
    expect(nameOf(path.join('D:', 'Game'), 'Fix the shadows')).toBe('Game');
    const made = path.join('D:', 'Codex', '2026-12-19', 'com');
    expect(nameOf(made, 'Make a small shop')).toBe('Small shop');
    expect(nameOf(made, '')).toBe('com');
  });

  it('is a copy, until the AI has a record of its own', () => {
    const conversation = blank();
    conversation.origin = { sessionId: ID, app: 'T3 Code' };
    expect(isBorrowed(conversation)).toBe(false);
    conversation.sessionId = ID;
    expect(isBorrowed(conversation)).toBe(true);
    conversation.sessionId = 'mine';
    expect(isBorrowed(conversation)).toBe(false);
  });
});
