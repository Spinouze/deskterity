import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ClaudeReader, Inbox } from '../server/drivers/claude.ts';
import { LEAD, newConversation, Worklog } from '../server/worklog.ts';

const sdk = (message: object): SDKMessage =>
  ({ uuid: 'u', session_id: 's', ...message }) as unknown as SDKMessage;

const assistant = (content: object[], parent: string | null = null): SDKMessage =>
  sdk({
    type: 'assistant',
    parent_tool_use_id: parent,
    message: { id: 'msg', model: 'claude-sonnet-5-6', content },
  });
const toolUse = (id: string, name: string, input: object): object => ({
  type: 'tool_use',
  id,
  name,
  input,
});
const toolResult = (id: string, content: string, isError = false): SDKMessage =>
  sdk({
    type: 'user',
    parent_tool_use_id: null,
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }],
    },
  });
const result = (fields: object): SDKMessage =>
  sdk({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: '',
    total_cost_usd: 0,
    ...fields,
  });

describe('Claude Code', () => {
  let log: Worklog;
  let reader: ClaudeReader;
  beforeEach(() => {
    const init = {
      id: 'c',
      provider: 'claude' as const,
      approvals: 'ask' as const,
      effort: 'auto' as const,
      folder: 'C:/project',
      model: 'default',
      text: 'Hi',
      now: 1,
    };
    log = new Worklog(newConversation(init), () => 2);
    reader = new ClaudeReader(log);
    log.userSaid('Hi');
  });

  it('delivers both messages even when backgrounding fails', async () => {
    const inbox = new Inbox();
    const backgroundTasks = vi.fn().mockRejectedValue(new Error('disabled'));
    await inbox.send({ backgroundTasks }, 'first');
    expect(backgroundTasks).not.toHaveBeenCalled();
    await inbox.send({ backgroundTasks }, 'second', [], true);
    expect(backgroundTasks).toHaveBeenCalledOnce();
    const messages = inbox[Symbol.asyncIterator]();
    expect((await messages.next()).value.message.content).toBe('first');
    expect((await messages.next()).value.message.content).toBe('second');
    inbox.close();
  });

  it('uses the latest background task list even without a notification', () => {
    const snapshot = (tasks: object[]) =>
      reader.read(sdk({ type: 'system', subtype: 'background_tasks_changed', tasks }));
    snapshot([{ task_id: 'shell', task_type: 'local_bash' }]);
    reader.read(result({}));
    expect(log.lead.status).toBe('working');
    snapshot([]);
    expect(log.lead.status).toBe('done');
    expect(log.isBusy).toBe(false);
  });

  it('can be stopped while only a command goes on', () => {
    const tasks = [{ task_id: 'shell' }];
    reader.read(sdk({ type: 'system', subtype: 'background_tasks_changed', tasks }));
    reader.read(result({}));
    expect(reader.background).toEqual(['shell']);
    log.interrupt();
    expect([log.lead.status, log.isBusy]).toEqual(['paused', false]);
    log.userSaid('Go on');
    reader.read(result({}));
    expect(log.lead.status).not.toBe('paused');
    reader.read(sdk({ type: 'system', subtype: 'background_tasks_changed', tasks: [] }));
    expect(log.lead.status).toBe('done');
  });

  it('stays busy across a background shell and tracks the next turn', () => {
    const snapshot = (tasks: object[]) =>
      reader.read(sdk({ type: 'system', subtype: 'background_tasks_changed', tasks }));
    snapshot([{ task_id: 'shell' }, { task_id: 'own', ambient: true }]);
    reader.read(result({}));
    expect(log.isBusy).toBe(true);
    snapshot([{ task_id: 'own', ambient: true }]);
    expect(log.isBusy).toBe(false);
    reader.read(
      sdk({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start' } }),
    );
    expect(log.isBusy).toBe(true);
    reader.read(result({}));
    expect(log.isBusy).toBe(false);
  });

  it('streams only the lead summary and ignores signatures and token counts', () => {
    const delta = (delta: object, parent: string | null = null) =>
      reader.read(
        sdk({
          type: 'stream_event',
          parent_tool_use_id: parent,
          event: { type: 'content_block_delta', index: 0, delta },
        }),
      );
    delta({ type: 'thinking_delta', thinking: 'Helper' }, 'helper');
    delta({ type: 'thinking_delta', thinking: '', estimated_tokens: 30 });
    expect(log.lead.activities).toHaveLength(0);
    delta({ type: 'thinking_delta', thinking: 'Checking' });
    delta({ type: 'thinking_delta', thinking: ' files' });
    delta({ type: 'signature_delta', signature: 'hidden' });
    expect(log.lead.activities).toMatchObject([
      { kind: 'think', title: '', lines: [{ text: 'Checking files' }], state: 'running' },
    ]);
    reader.read(
      sdk({
        type: 'stream_event',
        parent_tool_use_id: null,
        event: { type: 'content_block_stop', index: 0 },
      }),
    );
    expect(log.lead.activities[0]).toMatchObject({ state: 'ok', endedAt: 2 });
    expect(log.conversation.messages).toHaveLength(1);
  });

  it('shows a call to a teammate without adding a desk', () => {
    const input = { who: 'review', request: 'Check a.html' };
    reader.read(assistant([toolUse('t1', 'mcp__deskterity__ask_teammate', input)]));
    expect(log.conversation.agents).toHaveLength(1);
    expect(log.lead.activities.at(-1)).toMatchObject({
      kind: 'agent',
      title: 'review',
      lines: [{ text: 'Check a.html' }],
    });
  });

  it('shows the file being written and the outfit that goes with it', () => {
    reader.read(assistant([toolUse('t1', 'Write', { file_path: 'a.ts', content: 'x\ny' })]));
    expect(log.lead).toMatchObject({
      role: 'code',
      status: 'working',
      model: 'claude-sonnet-5-6',
    });
    expect(log.lead.activities[0]).toMatchObject({
      kind: 'write',
      state: 'running',
      lines: [
        { mark: '+', text: 'x' },
        { mark: '+', text: 'y' },
      ],
    });
    reader.read(toolResult('t1', 'File created'));
    expect(log.lead.activities[0]).toMatchObject({
      state: 'ok',
      lines: [{ text: 'x' }, { text: 'y' }],
    });
  });

  it('shows the output of a command, and its failure', () => {
    reader.read(assistant([toolUse('t1', 'Bash', { command: 'npm test' })]));
    expect(log.lead.role).toBe('test');
    reader.read(toolResult('t1', '2 failed', true));
    expect(log.lead.activities[0]).toMatchObject({
      state: 'error',
      lines: [{ text: '2 failed' }],
    });
  });

  it('streams the answer once, without repeating it at the end', () => {
    const event = (value: object): SDKMessage =>
      sdk({ type: 'stream_event', parent_tool_use_id: null, event: value });
    reader.read(
      event({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
    );
    reader.read(
      event({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Bon' } }),
    );
    expect(log.conversation.messages.at(-1)?.text).toBe('Bon');
    reader.read(assistant([{ type: 'text', text: 'Bonjour' }]));
    expect(log.conversation.messages.map(({ text }) => text)).toEqual(['Hi', 'Bonjour']);
  });

  it('gives a desk to each helper and keeps its work apart', () => {
    reader.read(
      assistant([toolUse('h1', 'Agent', { description: 'Review the code', prompt: 'Go' })]),
    );
    reader.read(assistant([toolUse('t2', 'Read', { file_path: 'a.ts' })], 'h1'));
    const helper = log.agent('h1');
    expect(helper).toMatchObject({
      parentId: LEAD,
      task: 'Review the code',
      role: 'review',
      status: 'working',
    });
    expect(helper?.activities).toHaveLength(1);
    expect(log.lead.activities).toHaveLength(1);
    reader.read(toolResult('h1', 'ok'));
    expect(helper?.status).toBe('done');
    log.userSaid('Next');
    expect(log.conversation.agents.map(({ id }) => id)).toEqual([LEAD]);
  });

  it('keeps a background helper at work until its own end', () => {
    reader.read(assistant([toolUse('h1', 'Agent', { description: 'Search', prompt: 'Go' })]));
    reader.read(sdk({ type: 'system', subtype: 'task_started', task_id: 'k', tool_use_id: 'h1' }));
    reader.read(toolResult('h1', 'started'));
    expect(log.agent('h1')?.status).toBe('working');
    expect(reader.agentForTask('k').id).toBe('h1');
    reader.read(
      sdk({
        type: 'system',
        subtype: 'task_notification',
        task_id: 'k',
        tool_use_id: 'h1',
        status: 'completed',
      }),
    );
    expect(log.agent('h1')?.status).toBe('done');
  });

  it('adds up the cost when Claude Code is started again', () => {
    reader = new ClaudeReader(log);
    reader.read(result({ total_cost_usd: 0.2 }));
    reader.read(result({ total_cost_usd: 0.3 }));
    reader = new ClaudeReader(log);
    reader.read(result({ total_cost_usd: 0.1 }));
    expect(log.conversation.cost).toBeCloseTo(0.4);
  });

  it('does not present a stop asked by the person as a failure', () => {
    const interrupted = result({
      subtype: 'error_during_execution',
      is_error: true,
      errors: ['x'],
    });
    log.interrupt();
    reader.read(assistant([{ type: 'text', text: 'late' }]));
    reader.read(interrupted);
    expect(log.lead.status).toBe('paused');
    log.userSaid('Go on');
    reader.read(interrupted);
    expect(log.lead.status).toBe('failed');
    expect(log.conversation.messages.at(-1)).toMatchObject({ from: 'error', text: 'x' });
  });

  it('does not repeat the text received before a stop', () => {
    const event = (value: object): SDKMessage =>
      sdk({ type: 'stream_event', parent_tool_use_id: null, event: value });
    reader.read(
      event({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
    );
    reader.read(
      event({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Once' } }),
    );
    log.interrupt();
    reader.read(assistant([{ type: 'text', text: 'Once upon' }]));
    expect(log.conversation.messages.map(({ text }) => text)).toEqual(['Hi', 'Once upon']);
  });

  it('puts the agent to sleep when the quota is used up', () => {
    reader.read(sdk({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected' } }));
    reader.read(result({}));
    expect(log.lead.status).toBe('sleeping');
  });
});
