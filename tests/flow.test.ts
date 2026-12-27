import { describe, expect, it } from 'vitest';
import type { Activity, Agent, ChatMessage } from '../shared/protocol.ts';
import type { Actions } from '../web/deeds.ts';
import { activitiesOf, flowOf, sumUp } from '../web/flow.ts';

const agent = { id: 'lead' } as Agent;
const act = (at: number, more: Partial<Activity> = {}): Actions => ({
  kind: 'actions',
  at,
  agent,
  activities: [{ id: `a${at}`, at, kind: 'run', title: `t${at}`, lines: [], state: 'ok', ...more }],
});
const say = (at: number): ChatMessage => ({
  id: `m${at}`,
  from: 'agent',
  text: 'Words',
  model: null,
  at,
});
const all = { from: 0, until: Infinity };
const flow = (words: ChatMessage[], actions: Actions[], span = all, known = new Set<string>()) =>
  flowOf('lead', words, { ...span, actions }, known, ({ title }) => title);
const media = (file: string): Pick<Activity, 'media'> => ({ media: [{ kind: 'image', file }] });

describe('the work in its order', () => {
  it('puts what was done between the sentences', () => {
    const bits = flow(
      [say(10), say(30)],
      [
        act(5),
        act(12),
        act(14),
        act(20, { kind: 'think' }),
        act(22),
        { ...act(23, { kind: 'think' }), agent: { id: 'mate' } as Agent },
        act(40),
      ],
    );
    expect(
      bits.map((bit) =>
        bit.kind === 'words'
          ? bit.message.id
          : bit.kind === 'thought'
            ? 'thought'
            : activitiesOf(bit.deeds).map(({ id }) => id),
      ),
    ).toEqual([['a5'], 'm10', ['a12', 'a14'], 'thought', ['a22'], 'm30', ['a40']]);
  });

  it('only tells the part of this answer', () => {
    const bits = flow([say(10)], [act(5), act(12), act(40)], { from: 10, until: 40 });
    expect(bits.map((bit) => (bit.kind === 'work' ? bit.id : ''))).toEqual(['', 'lead/a12/12']);
  });

  it('shows a picture once, and not when a message shows it', () => {
    const actions = [
      act(1, media('a')),
      act(2, media('a')),
      act(12, media('a')),
      act(13, media('b')),
    ];
    const seen = (known: string[]) =>
      flow([say(10)], actions, all, new Set(known)).flatMap((bit) =>
        bit.kind === 'work' ? [bit.pictures] : [],
      );
    expect(seen([])).toEqual([['a'], ['b']]);
    expect(seen(['b'])).toEqual([['a'], []]);
  });

  it('is told in a few words', () => {
    const list = [
      act(1),
      act(2),
      act(3, { kind: 'read', title: 'a.ts' }),
      act(4, { kind: 'read', title: 'a.ts' }),
      act(5, { kind: 'edit', title: 'a.ts' }),
    ].flatMap(({ activities }) => activities);
    expect(sumUp(list, 'fr')).toBe('1 fichier modifié, 2 commandes, 1 fichier lu');
  });
});
