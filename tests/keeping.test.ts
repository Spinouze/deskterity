import { describe, expect, it } from 'vitest';
import { cutAt, copyUntil } from '../server/branch.ts';
import { nextId } from '../server/worklog.ts';
import type { ChatMessage, Conversation } from '../shared/protocol.ts';
import { fileNameOf, toMarkdown } from '../web/export.ts';

const say = (id: string, from: ChatMessage['from'], text: string, at: number): ChatMessage => ({
  id,
  from,
  text,
  at,
  model: from === 'agent' ? 'claude-opus-5-6' : null,
});
const talk = (): Conversation => ({
  id: 'a',
  provider: 'claude',
  title: 'Bake bread',
  folder: 'D:\\bakery',
  model: 'opus',
  approvals: 'ask',
  effort: 'auto',
  createdAt: 1,
  updatedAt: 1,
  sessionId: 's',
  cost: 2,
  isPinned: true,
  messages: [
    say('m1', 'user', 'Bake bread', 1),
    { ...say('m2', 'agent', 'Baked.', 2), changes: [{ path: 'a', kind: 'added' }] },
    say('m3', 'user', 'Red', 3),
    say('m4', 'agent', 'Painted.', 4),
  ],
  agents: [
    {
      id: 'lead',
      parentId: null,
      model: null,
      role: 'plan',
      task: '',
      status: 'done',
      activities: [
        { id: 'x', kind: 'edit', title: 'a', lines: [], at: 1, state: 'ok' },
        { id: 'y', kind: 'edit', title: 'b', lines: [], at: 3, state: 'ok' },
      ],
    },
    {
      id: 'helper',
      parentId: 'lead',
      model: null,
      role: 'plan',
      task: '',
      status: 'done',
      activities: [{ id: 'z', kind: 'edit', title: 'c', lines: [], at: 4, state: 'ok' }],
    },
  ],
  pending: [],
});

describe('going back in a conversation', () => {
  it('removes what followed, from the screens too', () => {
    const conversation = talk();
    cutAt(conversation, 2, 'Blue');
    expect(conversation.messages.map(({ id }) => id)).toEqual(['m1', 'm2']);
    expect(conversation.agents.map(({ id }) => id)).toEqual(['lead']);
    expect(conversation.agents[0]?.activities.map(({ id }) => id)).toEqual(['x']);
    expect(conversation).toMatchObject({ sessionId: null, title: 'Bake bread', said: 4 });
    expect(nextId(conversation)).toBe('m5');
  });

  it('keeps the name that the person gave', () => {
    const conversation = { ...talk(), title: 'My bakery' };
    cutAt(conversation, 0, 'Bake a cake');
    expect(conversation.title).toBe('My bakery');
  });

  it('makes a copy that owes nothing to the first one', () => {
    const conversation = talk();
    const copy = copyUntil(conversation, 4, { id: 'b', now: 9 });
    expect(copy).toMatchObject({ id: 'b', title: 'Bake bread (2)', cost: null, createdAt: 9 });
    expect(copy.isPinned).toBeUndefined();
    expect(copy.messages).toHaveLength(4);
    expect(copy.messages[1]?.changes).toBeUndefined();
    expect(conversation).toEqual(talk());
    expect(copyUntil(copy, 4, { id: 'c', now: 9 }).title).toBe('Bake bread (3)');
  });
});

describe('a conversation in a file', () => {
  it('has a name that any system accepts', () => {
    expect(fileNameOf('Site : "le four" ?')).toBe('Site le four.md');
    expect(fileNameOf('...')).toBe('conversation.md');
    expect(fileNameOf('x'.repeat(200))).toHaveLength(83);
  });

  it('says who spoke', () => {
    const text = toMarkdown(talk(), 'en');
    expect(text).toMatch(/^# Bake bread\n\nD:\\bakery\n\n## You, /);
    expect(text).toMatch(/## Opus 5\.6, .*\n\nPainted\.\n$/);
  });
});
