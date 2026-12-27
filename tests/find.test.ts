import { describe, expect, it } from 'vitest';
import { findIn } from '../server/find.ts';
import type { ChatMessage, Conversation } from '../shared/protocol.ts';
import { flatten, placesOf, wordsOf } from '../shared/words.ts';
import { keysOf, pressed } from '../web/shortcuts.ts';
import { isSendKey } from '../web/writing.ts';

const talk = (id: string, title: string, texts: string[], at = 1): Conversation =>
  ({
    id,
    title,
    createdAt: at,
    messages: texts.map((text, index): ChatMessage => ({
      id: `m${index + 1}`,
      from: index % 2 === 0 ? 'user' : 'agent',
      text,
      model: null,
      at: at + index,
    })),
  }) as unknown as Conversation;

describe('words', () => {
  it('are compared without capitals nor accents, at the same place', () => {
    expect(flatten('ÉTÉ à Noël, œuf İstanbul')).toBe('ete a noel, œuf istanbul');
    expect(flatten('İ')).toHaveLength(1);
    expect(wordsOf('  Été  été Four ')).toEqual(['ete', 'four']);
    expect(placesOf('Le four à pain, le fournil', ['four', 'fourn'])).toEqual([
      [3, 7],
      [19, 24],
    ]);
  });
});

describe('a search', () => {
  const all = [
    talk('old', 'Site de la boulangerie', ['Fais un site', 'Voici le **four** à pain.'], 10),
    talk('new', 'Le four', ['Quel four choisir ?', 'Rien', 'four', 'four', 'four'], 100),
  ];

  it('finds titles first, then messages, the latest ones before', () => {
    const found = findIn(all, 'FOUR');
    expect(found[0]).toMatchObject({ conversationId: 'new', messageId: null });
    // One conversation does not hide the others.
    expect(found.slice(1).map((one) => `${one.conversationId} ${one.messageId}`)).toEqual([
      'new m5',
      'new m4',
      'new m3',
      'old m2',
    ]);
    expect(found.at(-1)?.text).toBe('Voici le four à pain.');
  });

  it('wants every word, and shows what is around', () => {
    expect(findIn(all, 'pain four')).toHaveLength(1);
    expect(findIn(all, 'pain vélo')).toEqual([]);
    expect(findIn(all, '   ')).toEqual([]);
    const text = `${'avant '.repeat(50)}tournesol ${'après '.repeat(50)}`;
    const [one] = findIn([talk('a', 'x', [text])], 'tournesol');
    expect(one?.text).toMatch(/^…avant .*tournesol.*…$/);
    expect(one?.text.length).toBeLessThan(200);
  });
});

describe('the keys', () => {
  const press = (more: object) => ({
    code: '',
    key: '',
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...more,
  });
  it('are told as they are written', () => {
    expect(keysOf('search', false)).toEqual(['Ctrl', 'K']);
    expect(keysOf('search', true)).toEqual(['⌘', 'K']);
    expect(keysOf('above', false)).toEqual(['Alt', '↑']);
  });
  it('do one thing each, and nothing else', () => {
    expect(pressed(press({ key: 'k', code: 'KeyK', ctrlKey: true }))).toBe('search');
    expect(pressed(press({ key: 'k', code: 'KeyK' }))).toBeNull();
    // Alt Gr writes signs: it is Ctrl and Alt at once.
    expect(pressed(press({ key: '~', code: 'KeyN', ctrlKey: true, altKey: true }))).toBeNull();
    expect(pressed(press({ key: '˜', code: 'KeyN', altKey: true }))).toBe('start');
    expect(pressed(press({ key: ',', code: 'KeyM', ctrlKey: true }))).toBe('settings');
  });
  it('send a message as the person chose', () => {
    const enter = { ...press({ key: 'Enter' }), nativeEvent: { isComposing: false } };
    expect(isSendKey(enter, 'enter')).toBe(true);
    expect(isSendKey(enter, 'ctrl')).toBe(false);
    expect(isSendKey({ ...enter, ctrlKey: true }, 'ctrl')).toBe(true);
    expect(isSendKey({ ...enter, shiftKey: true }, 'enter')).toBe(false);
    expect(isSendKey({ ...enter, nativeEvent: { isComposing: true } }, 'enter')).toBe(false);
  });
});
