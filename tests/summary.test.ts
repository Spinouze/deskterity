import type { ChildProcess } from 'node:child_process';
import { setImmediate } from 'node:timers/promises';
import { describe, expect, it, vi } from 'vitest';
import { Awake } from '../server/awake.ts';
import { claudeBilling, sumsBefore } from '../server/drivers/claude.ts';
import type { Host } from '../server/driver.ts';
import { Session } from '../server/session.ts';
import { readConfig } from '../server/settings.ts';
import { newConversation } from '../server/worklog.ts';
import type { Agent, AgentStatus, Conversation, Member } from '../shared/protocol.ts';
import { formatPart } from '../web/i18n.ts';
import { GROUPS, isIn, totalOf, usageOf } from '../web/model.ts';
import { noticeOf } from '../web/notices.ts';

/** An AI that only does what the test tells it. */
function setUp(limit: number | null = 70) {
  const received: string[] = [];
  const hosts: Host[] = [];
  let end: ((isMade: boolean) => void) | null = null;
  const conversation = newConversation({
    id: 'c',
    provider: 'claude',
    folder: 'D:\\x',
    model: 'opus',
    approvals: 'ask',
    effort: 'auto',
    text: '',
    now: 0,
  });
  conversation.sessionId = 's';
  const session = new Session(conversation, {
    start: (host) => {
      hosts.push(host);
      return {
        send: (text) => void received.push(text),
        judge: async () => undefined,
        interrupt: async () => undefined,
        compact: () => new Promise((resolve) => (end = resolve)),
        close: () => undefined,
      };
    },
    tools: () => [],
    summaryAt: () => limit,
    collect: async () => [],
    onChange: () => undefined,
    onQuota: () => undefined,
  });
  /** One answer, after which the conversation has this length. */
  const answer = (used: number): void => {
    const host = hosts.at(-1);
    host?.log.finishText('ok');
    host?.log.endTurn(null);
    host?.context({ used, size: 100 });
    host?.turnEnded();
  };
  const finish = async (isMade: boolean): Promise<void> => {
    end?.(isMade);
    end = null;
    await setImmediate();
  };
  return { session, conversation, received, hosts, answer, finish, isAsked: () => end !== null };
}
const froms = ({ messages }: Conversation) => messages.map(({ from }) => from);

describe('summary of a long conversation', () => {
  it('comes before the next message, at the level of the person', async () => {
    const { session, conversation, received, answer, finish, isAsked } = setUp();
    session.send('one');
    answer(69);
    session.send('two');
    expect(isAsked()).toBe(false);
    answer(70);
    session.send('three');
    expect(isAsked()).toBe(true);
    // What is written meanwhile waits too, in order.
    session.send('four');
    expect(received).toEqual(['one', 'two']);
    expect(conversation.agents[0]?.activities.at(-1)).toMatchObject({
      kind: 'compact',
      state: 'running',
    });
    await finish(true);
    expect(received).toEqual(['one', 'two', 'three', 'four']);
    expect(conversation.context).toBeUndefined();
    expect(froms(conversation).at(-1)).toBe('note');
    expect(conversation.agents[0]?.status).toBe('working');
    // A summary that frees little is not made again at each message.
    answer(75);
    session.send('five');
    expect(isAsked()).toBe(false);
    answer(86);
    session.send('six');
    expect(isAsked()).toBe(true);
  });

  it('never blocks the work when it fails, and leaves the AI alone when it is off', async () => {
    const { session, conversation, received, answer, finish } = setUp();
    session.send('one');
    answer(90);
    session.send('two');
    await finish(false);
    expect(received).toEqual(['one', 'two']);
    expect(froms(conversation)).not.toContain('note');
    const off = setUp(null);
    off.session.send('one');
    off.answer(99);
    off.session.send('two');
    expect(off.isAsked()).toBe(false);
  });

  it('can be asked, and stopped without losing the next answer', async () => {
    const { session, conversation, received, hosts, answer, finish } = setUp();
    session.send('one');
    expect(session.compact()).toBe(false);
    answer(10);
    expect(session.compact()).toBe(true);
    await finish(true);
    expect(conversation.agents[0]?.status).toBe('done');
    answer(90);
    answer(90);
    conversation.context = { used: 200, size: 100 };
    session.send('two');
    await session.stop();
    await finish(true);
    expect(conversation.agents[0]?.status).toBe('paused');
    expect(received).toEqual(['one']);
    conversation.context = { used: 1, size: 100 };
    session.send('three');
    expect(hosts).toHaveLength(2);
    answer(5);
    // It never read "two", and must not believe that it is still wanted.
    expect(received).toEqual(['one', expect.stringMatching(/pressed stop[\s\S]+two[\s\S]+three$/)]);
    expect(conversation.agents[0]?.status).toBe('done');
  });
});

describe('energy taken by a conversation', () => {
  it('adds what each request took, even when the quota starts again', () => {
    const { session, conversation, hosts } = setUp();
    const read = (used: number, resetsAt: number, isStart: boolean): void =>
      hosts.at(-1)?.quota({ fiveHour: { used, resetsAt }, week: null }, isStart);
    session.send('one');
    read(40, 1e9, true);
    read(43, 1e9, false);
    read(44, 1e9, false);
    expect(conversation.usage?.energy).toBe(4);
    // Used elsewhere between two requests: not counted here.
    read(60, 1e9, true);
    read(60, 1e9, false);
    expect(conversation.usage?.energy).toBe(4);
    read(98, 1e9, true);
    read(2, 2e9, false);
    expect(conversation.usage?.energy).toBe(6);
  });

  it('never mixes what a key costs with what a subscription covers', () => {
    const { session, conversation, hosts } = setUp();
    session.send('one');
    const host = hosts.at(-1);
    host?.billing('api');
    host?.used({ model: null, input: 100, cached: 50, output: 10, dollars: 0.2 });
    // The person connects a subscription: what comes next is covered.
    host?.billing('subscription');
    host?.used({ model: null, input: 1, cached: 0, output: 1, dollars: 0.3 });
    expect(conversation.usage).toMatchObject({ input: 101, cached: 50, output: 11, paid: 0.2 });
    conversation.cost = 0.5;
    const mate = (provider: string, billing: string) => ({
      provider,
      cost: null,
      usage: { input: 5, cached: 0, output: 5, paid: 0, billing },
    });
    conversation.team = [mate('codex', 'api'), mate('local', '')] as unknown as Member[];
    const rows = usageOf([conversation], []);
    expect(rows.map(({ paying }) => paying)).toEqual(['subscription', 'api', 'free']);
    const total = totalOf(rows);
    expect(total).toMatchObject({ tokens: 182, paid: 0.2, unpriced: ['Codex'] });
    expect(total.covered).toBeCloseTo(0.3);
    expect(formatPart(0.4, 'en')).toBe('less than 1%');
  });

  it('does not count twice what an old conversation had', () => {
    const saved = { input: 10, cached: 5, output: 2, dollars: 0.1 };
    expect(sumsBefore(saved, { input: 12, cached: 5, output: 3, dollars: 0.2 })).toBe(saved);
    const small = { input: 12, cached: 0, output: 1, dollars: 0.01 };
    expect(sumsBefore(saved, small)).toMatchObject({ input: 0, dollars: 0 });
  });

  it('knows how Claude is paid, a key first', () => {
    expect(claudeBilling({ subscriptionType: 'Claude Max' })).toBe('subscription');
    expect(claudeBilling({ tokenSource: 'CLAUDE_CODE_OAUTH_TOKEN' })).toBe('subscription');
    expect(claudeBilling({ subscriptionType: 'x', apiKeySource: 'ANTHROPIC_API_KEY' })).toBe('api');
    expect(claudeBilling({ apiProvider: 'bedrock' })).toBe('api');
    expect(claudeBilling({})).toBeNull();
    // What it says when nobody is signed in.
    expect(claudeBilling({ tokenSource: 'none', apiProvider: 'firstParty' })).toBeNull();
  });
});

describe('settings of the work', () => {
  const text =
    'version: 1\nchoice: auto\napprovals: ask\neffort: auto\nfallbacks: []\nmodels:\n  default: claude/opus\n';
  it('gives a usual level to older files, and refuses useless ones', () => {
    expect(readConfig(text)).toMatchObject({ config: { summary: 70, awake: false } });
    expect(readConfig(`${text}summary: off\n`)).toMatchObject({ config: { summary: 'off' } });
    expect(readConfig(`${text}summary: 5\n`)).toHaveProperty('problem');
  });
  it('keeps the computer awake only while it is wanted', () => {
    const kill = vi.fn();
    const start = vi.fn(() => ({ on: vi.fn(), unref: vi.fn(), kill }) as unknown as ChildProcess);
    const awake = new Awake(start);
    for (const isWanted of [false, true, true, false, false]) awake.set(isWanted);
    expect(start).toHaveBeenCalledTimes(1);
    expect(kill).toHaveBeenCalledTimes(1);
  });
});

describe('the agents shown', () => {
  it('puts each agent in one group, besides all', () => {
    const all: AgentStatus[] = [
      'idle',
      'working',
      'waiting',
      'paused',
      'done',
      'failed',
      'sleeping',
    ];
    for (const status of all) {
      const groups = GROUPS.filter((group) => isIn(group, { status } as Agent));
      expect(groups).toHaveLength(2);
    }
  });
});

describe('noticeOf', () => {
  const at = (status: AgentStatus, pending = 0): Conversation =>
    ({ agents: [{ status }], pending: Array.from({ length: pending }) }) as unknown as Conversation;
  it('tells what matters, once', () => {
    expect(noticeOf(at('working'), at('done'))).toBe('noticeDone');
    expect(noticeOf(at('working'), at('waiting', 1))).toBe('noticeWaiting');
    expect(noticeOf(at('working'), at('sleeping'))).toBe('noticeAsleep');
    expect(noticeOf(at('working'), at('paused'))).toBeNull();
    expect(noticeOf(at('done'), at('done'))).toBeNull();
  });
});
