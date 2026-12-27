import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '../shared/protocol.ts';
import { answerGuide } from '../server/answers.ts';
import { exchangesOf } from '../web/exchanges.ts';

let count = 0;
const say = (
  from: ChatMessage['from'],
  text: string,
  more: Partial<ChatMessage> = {},
): ChatMessage => ({ id: `m${count++}`, from, text, model: null, at: 0, ...more });

const LONG = 'The list is ready.\n\n- Add\n- Tick';

describe('the exchanges of a conversation', () => {
  it('puts each answer under its request', () => {
    const exchanges = exchangesOf([
      say('user', 'Make a list'),
      say('agent', LONG),
      say('user', 'Show me'),
      say('agent', 'Look at my screen.'),
    ]);
    expect(exchanges.map(({ request, parts }) => [request?.text, parts.length])).toEqual([
      ['Make a list', 1],
      ['Show me', 1],
    ]);
  });

  it('puts the short words on the way apart, and keeps the end', () => {
    const [exchange] = exchangesOf([
      say('user', 'Make a list'),
      say('agent', 'I read the files.'),
      say('agent', 'I write the page.'),
      say('agent', LONG),
    ]);
    const [answer] = exchange?.parts ?? [];
    if (answer?.kind !== 'answer') throw new Error('no answer');
    expect(answer.steps.map(({ text }) => text)).toEqual([
      'I read the files.',
      'I write the page.',
    ]);
    expect(answer.messages.map(({ text }) => text)).toEqual([LONG]);
  });

  it('never hides something long, nor a picture', () => {
    const media = [{ kind: 'image', name: 'logo.png', url: '/logo.png' }] as unknown as NonNullable<
      ChatMessage['media']
    >;
    const [exchange] = exchangesOf([
      say('user', 'Make a list'),
      say('agent', LONG),
      say('agent', '', { media }),
      say('agent', 'Done.'),
    ]);
    const [answer] = exchange?.parts ?? [];
    if (answer?.kind !== 'answer') throw new Error('no answer');
    expect(answer.steps).toEqual([]);
    expect(answer.messages).toHaveLength(3);
  });

  it('gives each author its own answer', () => {
    const [exchange] = exchangesOf([
      say('user', 'Check it', { teammate: 'review' }),
      say('agent', 'It works.', { teammate: 'review', provider: 'codex' }),
      say('agent', 'Thank you.'),
    ]);
    expect(exchange?.parts.map(({ kind }) => kind)).toEqual(['answer', 'answer']);
  });

  it('keeps problems, summaries and what came before the first request', () => {
    const exchanges = exchangesOf([
      say('agent', 'Welcome.'),
      say('user', 'Make a list'),
      say('agent', ''),
      say('error', 'No more quota.'),
      say('note', ''),
    ]);
    expect(exchanges.map(({ request }) => request?.text ?? null)).toEqual([null, 'Make a list']);
    expect(exchanges[1]?.parts.map(({ kind }) => kind)).toEqual(['error', 'note']);
  });
});

describe('how the AIs write', () => {
  it('leaves the technical names out, unless the person wants the details', () => {
    expect(answerGuide('balanced')).toContain('Leave out names of files');
    expect(answerGuide('short')).toContain('Leave out names of files');
    expect(answerGuide('detailed')).not.toContain('Leave out names of files');
  });
});
