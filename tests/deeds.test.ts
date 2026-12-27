import { describe as group, expect, it } from 'vitest';
import type { Activity, Agent, ChatMessage, Conversation } from '../shared/protocol.ts';
import { actionsOf, deedsOf } from '../web/deeds.ts';
import { describe } from '../web/model.ts';

const activity = (at: number, more: Partial<Activity> = {}): Activity => ({
  id: `a${at}`,
  kind: 'run',
  title: 'git log',
  state: 'ok',
  lines: [],
  at,
  ...more,
});
const agent = (id: string, activities: Activity[], more: Partial<Agent> = {}): Agent => ({
  id,
  parentId: id === 'lead' ? null : 'lead',
  model: null,
  role: 'plan',
  task: '',
  status: 'done',
  activities,
  ...more,
});
const message = (id: string, at: number, more: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  from: 'user',
  text: id,
  model: null,
  at,
  ...more,
});
const say = (one: Activity): string => describe(one, 'fr', false);
const linesOf = (deeds: ReturnType<typeof deedsOf>): string[] =>
  deeds.map((deed) =>
    deed.kind === 'words'
      ? deed.message.text
      : `${deed.agent.id}: ${deed.activities.map(({ id }) => id).join(' ')}`,
  );

group('what was done for a request', () => {
  const conversation = {
    messages: [
      message('first', 10),
      message('second', 50),
      message('to the reviewer', 70, { teammate: 'review' }),
    ],
    agents: [
      agent('lead', [
        activity(12),
        activity(14, { kind: 'text', title: '' }),
        activity(16),
        activity(60),
        activity(80),
        activity(90, { state: 'running' }),
      ]),
      agent('mate', [activity(55, { kind: 'read', title: 'app.js' }), activity(75)], {
        job: 'review',
      }),
    ],
  } as Conversation;

  it('goes under this request, and not under the one that was given to a teammate', () => {
    const actions = actionsOf(conversation);
    const found = ['first', 'second', 'to the reviewer'].map((id) =>
      linesOf(deedsOf([], actions.get(id) ?? [], say)),
    );
    expect(found).toEqual([['lead: a12 a16'], ['mate: a55', 'lead: a60 a80'], ['mate: a75']]);
  });

  it('keeps the words in their place, and a failure apart', () => {
    const lead = agent('lead', [activity(12), activity(16), activity(18, { state: 'error' })]);
    const actions = actionsOf({ ...conversation, agents: [lead] }).get('first') ?? [];
    const words = message('I compare', 14, { from: 'agent' });
    expect(linesOf(deedsOf([words], actions, say))).toEqual([
      'lead: a12',
      'I compare',
      'lead: a16',
      'lead: a18',
    ]);
  });
});

group('the line of an action', () => {
  const run = (title: string, note?: string): Activity =>
    activity(1, { title, ...(note === undefined ? {} : { note }) });

  it('is plain in simple mode, and exact for experts', () => {
    expect(describe(run('git log -5'), 'fr', false)).toBe('Regarde l’historique du projet');
    expect(describe(run('git log -5'), 'fr', true)).toBe('Lance git log -5');
    expect(describe(run('strange'), 'en', false)).toBe('Runs a command');
  });

  it('is what the agent says of it, in the language of the person', () => {
    expect(describe(run('ls', 'Compte les pages du site'), 'fr', false)).toBe(
      'Compte les pages du site',
    );
    expect(describe(run('ls', 'List files in the project'), 'fr', false)).toBe(
      'Regarde tes fichiers',
    );
    expect(describe(run('ls', 'List files in the project'), 'en', false)).toBe(
      'List files in the project',
    );
    // Better than nothing.
    expect(describe(run('strange', 'Convert the pictures'), 'fr', false)).toBe(
      'Convert the pictures',
    );
  });
});
