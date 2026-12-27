import { describe, expect, it } from 'vitest';
import { briefOf } from '../server/app.ts';
import type { ChatMessage, Conversation, ServerMessage } from '../shared/protocol.ts';
import { reduce, type ServerState } from '../web/server.ts';
import { share } from '../web/share.ts';

describe('what did not change', () => {
  it('keeps its place in memory', () => {
    const before = {
      list: [
        { id: 1, text: 'a' },
        { id: 2, text: 'b' },
      ],
      other: { x: [1] },
    };
    const next = structuredClone(before);
    expect(share(before, structuredClone(before))).toBe(before);
    next.list[1] = { id: 2, text: 'c' };
    const after = share(before, next);
    expect(after).toEqual({
      list: [
        { id: 1, text: 'a' },
        { id: 2, text: 'c' },
      ],
      other: { x: [1] },
    });
    expect(after).not.toBe(before);
    expect(after.list[0]).toBe(before.list[0]);
    expect(after.list[1]).not.toBe(before.list[1]);
    expect(after.other).toBe(before.other);
  });

  it('is never confused with what was removed or has another form', () => {
    expect(share({ a: 1, b: 2 }, { a: 1 })).toEqual({ a: 1 });
    expect(share([1, 2, 3], [1, 2])).toEqual([1, 2]);
    expect(share({ a: [] }, { a: {} })).toEqual({ a: {} });
    expect(share(null, { a: null })).toEqual({ a: null });
    expect(share({ a: undefined }, { b: undefined })).toEqual({ b: undefined });
  });
});

const say = (id: string, text: string): ChatMessage => ({
  id,
  from: 'user',
  text,
  at: 1,
  model: null,
});
const talk = (id: string, ...texts: string[]): Conversation => ({
  id,
  provider: 'claude',
  title: id,
  folder: '/a',
  model: 'opus',
  approvals: 'ask',
  effort: 'auto',
  createdAt: 1,
  updatedAt: 1,
  sessionId: null,
  cost: null,
  messages: texts.map((text, index) => say(`m${index}`, text)),
  agents: [
    {
      id: 'lead',
      parentId: null,
      model: null,
      role: 'plan',
      task: '',
      status: 'done',
      activities: [{ id: 'x', kind: 'edit', title: 'a', lines: [], at: 1, state: 'ok' }],
    },
  ],
  pending: [],
});
const news = (conversation: Conversation): ServerMessage => ({
  type: 'conversation',
  conversation: structuredClone(conversation),
  created: false,
});
const start = { conversations: [] } as unknown as ServerState;

describe('the list of a page', () => {
  it('only receives what it shows', () => {
    const brief = briefOf(talk('a', 'long '.repeat(9000), 'end'));
    expect(JSON.stringify(brief).length).toBeLessThan(800);
    expect(brief.messages).toEqual([{ id: 'm1', from: 'user', text: '', at: 1, model: null }]);
    expect(brief.agents[0]?.status).toBe('done');
  });

  it('keeps what was read in view until the rest comes', () => {
    const whole = talk('a', 'one');
    const open = reduce(start, news(whole));
    const late = reduce(open, news(briefOf({ ...talk('a', 'one', 'two'), title: 'New' })));
    expect(late.conversations[0]).toMatchObject({ title: 'New', isStale: true });
    expect(late.conversations[0]?.isBrief).toBeUndefined();
    expect(late.conversations[0]?.messages.map(({ text }) => text)).toEqual(['one']);
    expect(late.conversations[0]?.agents[0]?.activities).toHaveLength(1);
    const fresh = reduce(late, news(talk('a', 'one', 'two')));
    expect(fresh.conversations[0]?.isStale).toBeUndefined();
    expect(fresh.conversations[0]?.messages).toHaveLength(2);
  });

  it('keeps each conversation at its place, and those that did not change as they are', () => {
    let state = reduce(start, news(talk('a', 'one')));
    state = reduce(state, news(talk('b', 'one')));
    const [a, b] = state.conversations;
    state = reduce(state, news(talk('a', 'one', 'two')));
    expect(state.conversations.map(({ id }) => id)).toEqual(['a', 'b']);
    expect(state.conversations[1]).toBe(b);
    expect(state.conversations[0]?.messages[0]).toBe(a?.messages[0]);
    expect(state.conversations[0]?.agents).toBe(a?.agents);
  });
});
