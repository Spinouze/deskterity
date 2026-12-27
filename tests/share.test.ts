import { describe, expect, it } from 'vitest';
import { briefOf, Pages, type Send } from '../server/pages.ts';
import type { Activity, ChatMessage, Conversation, ServerMessage } from '../shared/protocol.ts';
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

describe('a page that shows a conversation', () => {
  /** The page as the browser holds it, with the size of the last message that it received. */
  const openPage = (pages: Pages) => {
    const page = { state: start, size: 0, count: 0, isLate: false };
    const send: Send = (message) => {
      const text = JSON.stringify(message);
      page.size = text.length;
      page.count += 1;
      page.state = reduce(page.state, JSON.parse(text) as ServerMessage);
    };
    send.isLate = () => page.isLate;
    pages.add(send);
    return { page, send };
  };
  const never = (): void => {
    throw new Error('Nobody is late.');
  };
  const act = (id: string, text: string): Activity => ({
    id,
    kind: 'edit',
    title: id,
    lines: [{ mark: '+', text }],
    at: 1,
    state: 'ok',
  });

  it('receives all of it once, then only what changes', () => {
    const pages = new Pages();
    const { page, send } = openPage(pages);
    const long = talk('a', ...Array.from({ length: 300 }, (_, index) => `${index} `.repeat(200)));
    pages.open(send, long);
    const whole = page.size;
    const [first] = page.state.conversations[0]?.messages ?? [];
    long.messages.push(say('new', 'Short'));
    pages.tell(long, never);
    expect(page.size).toBeLessThan(whole / 100);
    expect(page.state.conversations).toEqual([long]);
    expect(page.state.conversations[0]?.messages[0]).toBe(first);
  });

  it('always ends with the same conversation, whatever happens to it', () => {
    const pages = new Pages();
    const { page, send } = openPage(pages);
    const work = talk('a', 'one', 'two');
    pages.open(send, work);
    const lead = work.agents[0]!;
    const steps: (() => void)[] = [
      () => void (work.messages[0]!.text = 'changed at the beginning'),
      () => void lead.activities.push(act('y', 'one'), act('z', 'two')),
      () => void (lead.activities[1]!.lines = []),
      () => void (lead.status = 'working'),
      () => void work.agents.push({ ...lead, id: 'team:code', activities: [act('t', 'mate')] }),
      () => void (work.context = { used: 1, size: 2 }),
      () => void delete work.context,
      // The person went back: the end is no longer there.
      () => void work.messages.splice(1),
      () => void lead.activities.splice(0, 2),
      () => void work.agents.shift(),
      () => void (work.agents = []),
      () => void work.messages.splice(0),
      () => void work.messages.push(say('m', 'again')),
    ];
    for (const step of steps) {
      step();
      pages.tell(work, never);
      expect(page.state.conversations).toEqual([JSON.parse(JSON.stringify(work))]);
    }
  });

  it('catches up when it was late, and only looks at the others from afar', () => {
    const pages = new Pages();
    const { page, send } = openPage(pages);
    const { page: other } = openPage(pages);
    const work = talk('a', 'one');
    pages.open(send, work);
    page.isLate = true;
    const late: string[] = [];
    work.messages.push(say('m1', 'two'));
    pages.tell(work, () => late.push('late'));
    expect([page.count, late]).toEqual([1, ['late']]);
    expect(other.state.conversations[0]).toMatchObject({ isBrief: true });
    page.isLate = false;
    work.messages.push(say('m2', 'three'));
    pages.tell(work, never);
    expect(page.state.conversations).toEqual([work]);
    expect(pages.show('a')).toBe(true);
    pages.remove(send);
    expect(pages.show('a')).toBe(false);
  });

  it('asks again for what does not fit', () => {
    const open = reduce(start, news(talk('a', 'one')));
    const { messages: _, agents, ...rest } = talk('a');
    const lost = {
      ...rest,
      messages: { kept: 5, rest: [say('m5', 'six')] },
      agents: agents.map((agent) => ({ ...agent, activities: { kept: 0, rest: [] } })),
    };
    const after = reduce(open, { type: 'news', news: lost });
    expect(after.conversations[0]).toMatchObject({ isStale: true, messages: [{ text: 'one' }] });
    // Nothing is added to what is only known from afar.
    const brief = reduce(start, news(briefOf(talk('a', 'one'))));
    expect(reduce(brief, { type: 'news', news: lost }).conversations).toEqual(brief.conversations);
  });
});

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
