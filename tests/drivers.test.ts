import { mkdtemp, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Decision, Host } from '../server/driver.ts';
import { AcpReader, answerAcp } from '../server/drivers/acp.ts';
import { answerCodex, CodexReader, guideCodex, unwrapCommand } from '../server/drivers/codex.ts';
import { diffLines } from '../server/describe.ts';
import { writesProject } from '../server/reading.ts';
import { newConversation, Worklog } from '../server/worklog.ts';

let log: Worklog;
let decision: Decision;
const askPermission = vi.fn<Host['askPermission']>(() => Promise.resolve(decision));
const askQuestions = vi.fn<Host['askQuestions']>();
let host: Host;

beforeEach(() => {
  vi.clearAllMocks();
  decision = 'once';
  const conversation = newConversation({
    id: 'c',
    provider: 'codex',
    folder: '/work',
    model: 'default',
    approvals: 'ask',
    effort: 'auto',
    text: 'Hello',
    now: 1,
  });
  log = new Worklog(conversation, () => 2);
  log.userSaid('Hello');
  const ignore = (): void => undefined;
  host = {
    log,
    tools: [],
    effort: 'auto',
    changed: ignore,
    billing: () => undefined,
    used: () => undefined,
    context: () => undefined,
    quota: ignore,
    turnEnded: ignore,
    ended: ignore,
    askPermission,
    askQuestions,
  };
});

describe('thoughts', () => {
  it('keeps the role, limits text and ends before an action without collecting media', () => {
    const { lead } = log;
    log.onFinished = vi.fn();
    log.startActivity(lead, 'file', { kind: 'read', title: 'file', lines: [] });
    log.appendThought(lead, '  ');
    log.finishThought(lead);
    expect(lead.activities).toHaveLength(1);
    log.appendThought(lead, 'x'.repeat(5000));
    const thought = lead.activities.at(-1);
    expect(thought?.lines[0]?.text).toHaveLength(4000);
    expect(lead.role).toBe('search');
    log.startActivity(lead, 'run', { kind: 'run', title: 'build', lines: [] });
    expect(thought).toMatchObject({ state: 'ok', endedAt: 2 });
    expect(log.onFinished).not.toHaveBeenCalled();
  });

  it('ends on a stop and ignores late chunks', () => {
    log.appendThought(log.lead, 'Checking');
    log.interrupt();
    log.appendThought(log.lead, 'More');
    expect(log.lead.activities).toMatchObject([{ kind: 'think', state: 'ok', endedAt: 2 }]);
  });

  it('drops the oldest finished thought before any action', () => {
    const { lead } = log;
    const act = (id: string) => log.startActivity(lead, id, { kind: 'read', title: id, lines: [] });
    act('first');
    log.appendThought(lead, 'Old');
    log.finishThought(lead);
    log.appendThought(lead, 'New');
    for (let i = 0; i < 398; i++) act(String(i));
    expect(lead.activities).toHaveLength(400);
    expect(lead.activities[0]?.id).toBe('first');
    expect(lead.activities[1]?.lines[0]?.text).toBe('New');
  });
});

describe('Codex', () => {
  let reader: CodexReader;
  const { signal } = new AbortController();
  const item = (when: 'started' | 'completed', value: object, threadId = 'main'): void =>
    void reader.read(`item/${when}`, { threadId, turnId: 't', item: value });
  const end = (status: string, error: object | null = null, threadId = 'main'): unknown =>
    reader.read('turn/completed', { threadId, turn: { id: 't', status, error } });
  const change = { path: '/work/a.txt', kind: { type: 'add' }, diff: 'one\n' };

  beforeEach(() => {
    reader = new CodexReader(log);
    reader.mainThread = 'main';
  });

  it('streams summary parts to the right desk without repeating the completed item', () => {
    const send = (delta: string, summaryIndex: number) =>
      reader.read('item/reasoning/summaryTextDelta', {
        threadId: 'helper',
        itemId: 'r',
        delta,
        summaryIndex,
      });
    item('started', { type: 'reasoning', id: 'r', summary: [] }, 'helper');
    send('Read', 0);
    send('ing', 0);
    send('Checking', 1);
    expect(log.agent('helper')?.activities[0]?.state).toBe('running');
    item('completed', { type: 'reasoning', id: 'r', summary: ['Reading', 'Checking'] }, 'helper');
    expect(log.agent('helper')?.activities).toMatchObject([
      { kind: 'think', lines: [{ text: 'Reading' }, { text: 'Checking' }], state: 'ok' },
    ]);
    expect(log.lead.activities).toEqual([]);
  });

  it('accepts a final summary alone and ignores raw content', () => {
    reader.read('item/reasoning/textDelta', { threadId: 'main', itemId: 'r', delta: 'hidden' });
    item('completed', { type: 'reasoning', id: 'r', summary: ['Checking'], content: ['hidden'] });
    expect(log.lead.activities).toMatchObject([{ lines: [{ text: 'Checking' }], state: 'ok' }]);
  });

  it('writes the answer word by word, without repeating it', () => {
    item('started', { type: 'agentMessage', id: 'm', text: '' });
    reader.read('item/agentMessage/delta', { threadId: 'main', itemId: 'm', delta: 'Hi' });
    item('completed', { type: 'agentMessage', id: 'm', text: 'Hi there' });
    expect(end('completed')).toEqual({ turnId: 't' });
    expect(log.conversation.messages.map(({ text }) => text)).toEqual(['Hello', 'Hi there']);
    expect(log.lead.status).toBe('done');
  });

  it('shows commands with what they answer', () => {
    const command = { type: 'commandExecution', id: 'x', command: 'npm test', commandActions: [] };
    item('started', { ...command, status: 'inProgress', aggregatedOutput: null });
    expect(log.activity('x')).toMatchObject({ kind: 'run', title: 'npm test', state: 'running' });
    item('completed', { ...command, status: 'failed', aggregatedOutput: 'no' });
    expect(log.activity('x')).toMatchObject({ state: 'error', lines: [{ text: 'no' }] });
  });

  it('shows the command itself, without the shell around it', () => {
    const shell = '"C:\\\\Windows\\\\powershell.exe"';
    expect(unwrapCommand(`${shell} -Command "Get-Content a"`)).toBe('Get-Content a');
    expect(unwrapCommand("/bin/bash -lc 'ls'")).toBe('ls');
    expect(unwrapCommand('npm test')).toBe('npm test');
  });

  it('shows the file before asking to write it', async () => {
    item('started', { type: 'fileChange', id: 'f', status: 'inProgress', changes: [change] });
    const request = { threadId: 'main', turnId: 't', itemId: 'f' };
    const answer = await answerCodex(
      'item/fileChange/requestApproval',
      request,
      host,
      reader,
      signal,
    );
    expect(answer).toEqual({ decision: 'accept' });
    expect(askPermission.mock.calls[0]?.[1]).toMatchObject({
      kind: 'write',
      title: 'a.txt',
      lines: [{ mark: '+', text: 'one' }],
    });
  });

  it('does not ask again for the files that the mode allows', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'deskterity-'));
    const files = (names: string[]): Promise<boolean> =>
      writesProject(
        names.map((name) => path.join(root, name)),
        root,
      );
    try {
      expect(await files(['a.txt', 'new/deep/b.txt'])).toBe(true);
      expect(await files(['a.txt', '../b.txt'])).toBe(false);
      expect(await files(['.git/config'])).toBe(false);
      expect(await files(['src/.git/config'])).toBe(false);
      // The hidden files of the project itself, but not those that start something.
      expect(await files(['.gitignore', '.env.local', '.github/workflows/a.yml'])).toBe(true);
      for (const name of ['.husky/pre-commit', '.vscode/tasks.json', '.claude/a', '.npmrc', '.git'])
        expect(await files([name]), name).toBe(false);
      expect(await files(['a.txt:hidden'])).toBe(false);
      expect(await files([])).toBe(false);
      // A link inside the project that leads out of it.
      await symlink(os.tmpdir(), path.join(root, 'out'), 'junction');
      expect(await files(['out/b.txt'])).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it.each([
    ['refuse', 'decline'],
    ['cancelled', 'cancel'],
    ['always', 'acceptForSession'],
  ] as const)('passes on the decision: %s', async (mine, theirs) => {
    decision = mine;
    const request = { threadId: 'main', command: 'rm a' };
    expect(
      await answerCodex('item/commandExecution/requestApproval', request, host, reader, signal),
    ).toEqual({ decision: theirs });
  });

  it('grants nothing when more access is refused', async () => {
    decision = 'refuse';
    const request = { threadId: 'main', permissions: { network: { enabled: true } } };
    expect(
      await answerCodex('item/permissions/requestApproval', request, host, reader, signal),
    ).toEqual({ permissions: {}, scope: 'turn' });
  });

  it('never collects a secret', async () => {
    const question = { id: 'q', header: '', question: 'Password?', isSecret: true, options: null };
    const request = { threadId: 'main', questions: [question] };
    expect(await answerCodex('item/tool/requestUserInput', request, host, reader, signal)).toEqual({
      answers: {},
    });
    expect(askQuestions).not.toHaveBeenCalled();
  });

  it('asks before it uses a tool, once when the person always allows it', async () => {
    decision = 'always';
    const request = {
      threadId: 'main',
      serverName: 'shop',
      _meta: {
        codex_approval_kind: 'mcp_tool_call',
        tool_name: 'order',
        tool_params: { product: 'tea' },
      },
    };
    const ask = (params: object): Promise<unknown> =>
      answerCodex('mcpServer/elicitation/request', params, host, reader, signal);
    expect(await ask(request)).toMatchObject({ action: 'accept' });
    expect(await ask(request)).toMatchObject({ action: 'accept' });
    expect(askPermission).toHaveBeenCalledTimes(1);
    expect(askPermission.mock.calls[0]?.[1]).toMatchObject({ title: 'shop: order' });
    // Something else than a permission is never accepted by mistake.
    expect(await ask({ ...request, _meta: null })).toMatchObject({ action: 'decline' });
  });

  it('gives a desk to each helper', () => {
    reader.read('thread/started', {
      thread: { id: 'helper', parentThreadId: 'main', agentNickname: 'Reviewer' },
    });
    item('started', { type: 'webSearch', id: 'w', query: 'news' }, 'helper');
    expect(log.agent('helper')).toMatchObject({ parentId: 'lead', status: 'working' });
    expect(end('completed', null, 'helper')).toBeNull();
    expect(log.agent('helper')?.status).toBe('done');
    expect(log.lead.status).toBe('working');
  });

  it('falls asleep when the quota is used up', () => {
    end('failed', { message: 'Limit', codexErrorInfo: 'usageLimitExceeded' });
    expect(log.lead.status).toBe('sleeping');
  });
});

describe('the instructions of Codex', () => {
  const settings = { config: { plugins: null, developer_instructions: 'Use tabs.' } };

  it('keep those of the person', () => {
    expect(guideCodex('auto', settings, 'linux')).toBe('Use tabs.');
    expect(guideCodex('ask', settings, 'linux')).toMatch(/^Use tabs\.\n\nThe sandbox/);
    expect(guideCodex('auto', null, 'linux')).toBeNull();
  });

  it('say how to read accents on Windows', () => {
    expect(guideCodex('auto', null, 'win32')).toContain('-Encoding UTF8');
    // There, a repository made in the closed space would block all that follows.
    expect(guideCodex('auto', null, 'win32')).toContain('git commands that write');
    expect(guideCodex('plan', null, 'win32')).not.toContain('git commands');
  });
});

describe('Agent Client Protocol', () => {
  let reader: AcpReader;
  const diff = { type: 'diff', path: '/work/a.txt', oldText: 'one\ntwo', newText: 'one\nthree' };
  const options = [
    { optionId: 'yes', name: 'Allow', kind: 'allow_once' },
    { optionId: 'ever', name: 'Always', kind: 'allow_always' },
    { optionId: 'no', name: 'Reject', kind: 'reject_once' },
  ];

  beforeEach(() => {
    reader = new AcpReader(log);
  });

  it('keeps thought chunks out of messages and closes them on speech and turn end', () => {
    const think = (text: string) =>
      reader.read({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text } });
    think('Check');
    think('ing');
    reader.read({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hi' } });
    expect(log.lead.activities[0]).toMatchObject({
      kind: 'think',
      lines: [{ text: 'Checking' }],
      state: 'ok',
    });
    think('Next');
    log.endTurn(null);
    expect(log.lead.activities.at(-1)).toMatchObject({ kind: 'think', state: 'ok', endedAt: 2 });
    expect(log.conversation.messages.map(({ text }) => text)).toEqual(['Hello', 'Hi']);
  });

  it('completes a tool from its updates, between two texts', () => {
    const say = (text: string): void =>
      reader.read({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
    say('Let me ');
    say('look');
    reader.read({
      sessionUpdate: 'tool_call',
      toolCallId: 'x',
      title: 'List',
      kind: 'execute',
      status: 'pending',
      rawInput: { command: 'ls' },
    });
    reader.read({
      sessionUpdate: 'tool_call_update',
      toolCallId: 'x',
      status: 'completed',
      content: [{ type: 'content', content: { type: 'text', text: 'a.txt' } }],
    });
    say('Done');
    expect(log.activity('x')).toMatchObject({
      kind: 'run',
      title: 'ls',
      state: 'ok',
      lines: [{ text: 'a.txt' }],
    });
    expect(log.conversation.messages.map(({ text }) => text)).toEqual([
      'Hello',
      'Let me look',
      'Done',
    ]);
  });

  it('shows only what changes, and never picks "always"', async () => {
    const request = { toolCall: { toolCallId: 'e', kind: 'edit', content: [diff] }, options };
    expect(await answerAcp('session/request_permission', request, host, reader)).toEqual({
      outcome: { outcome: 'selected', optionId: 'yes' },
    });
    expect(askPermission.mock.calls[0]).toMatchObject([
      'lead',
      {
        kind: 'edit',
        title: 'a.txt',
        lines: [
          { mark: '-', text: 'two' },
          { mark: '+', text: 'three' },
        ],
      },
      false,
    ]);
  });

  it('shows what is given to a tool, and remembers "always"', async () => {
    decision = 'always';
    const rawInput = { ServerName: 'shop', ToolName: 'order', Arguments: { product: 'tea' } };
    const ask = (toolCallId: string): Promise<unknown> => {
      const call = { toolCallId, kind: 'execute', title: 'MCP Tool order', rawInput };
      return answerAcp('session/request_permission', { toolCall: call, options }, host, reader);
    };
    const allowed = { outcome: { outcome: 'selected', optionId: 'yes' } };
    expect(await ask('1')).toEqual(allowed);
    expect(await ask('2')).toEqual(allowed);
    expect(askPermission).toHaveBeenCalledTimes(1);
    const [, description, canRemember] = askPermission.mock.calls[0] ?? [];
    expect(description).toMatchObject({ kind: 'tool', title: 'shop: order' });
    expect(description?.lines.map(({ text }) => text).join('')).toContain('tea');
    expect(canRemember).toBe(true);
  });

  it('turns a form into questions', async () => {
    askQuestions.mockResolvedValue({ Colour: 'Red' });
    const properties = {
      colour: {
        type: 'string',
        title: 'Colour',
        oneOf: [{ const: 'r', title: 'Red' }],
      },
    };
    const request = { mode: 'form', message: 'Which?', requestedSchema: { properties } };
    expect(await answerAcp('elicitation/create', request, host, reader)).toEqual({
      action: 'accept',
      content: { colour: 'r' },
    });
  });

  it('refuses what it does not know', async () => {
    await expect(answerAcp('fs/write_text_file', {}, host, reader)).rejects.toThrow();
  });
});

it('reads a diff with its empty lines and without its headers', () => {
  expect(diffLines('--- a\n+++ b\n@@ -1,3 +1,3 @@\n one\n \n--- two\n+three\n')).toEqual([
    { mark: ' ', text: 'one' },
    { mark: ' ', text: '' },
    { mark: '-', text: '-- two' },
    { mark: '+', text: 'three' },
  ]);
});
