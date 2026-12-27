import type { ChatMessage } from '../shared/protocol.ts';

/** What one agent says in a row, for one request. */
export interface Answer {
  kind: 'answer';
  /** Its first message: it tells who speaks. */
  author: ChatMessage;
  /** The short words on the way: "I read the files". */
  steps: ChatMessage[];
  /** What is worth reading. */
  messages: ChatMessage[];
}

interface Notice<Kind> {
  kind: Kind;
  message: ChatMessage;
}

export type Part = Answer | Notice<'error'> | Notice<'note'>;

/** A request of the person, and all that came back. */
export interface Exchange {
  id: string;
  /** Null for what comes before the first request. */
  request: ChatMessage | null;
  parts: Part[];
}

const MAX_STEP = 240;

/** One short sentence, without a list, a title or a picture. */
const isShort = ({ text, media }: ChatMessage): boolean =>
  !media && text.trim().length <= MAX_STEP && !text.trim().includes('\n');

const isSameAuthor = (one: ChatMessage, other: ChatMessage): boolean =>
  one.teammate === other.teammate && one.provider === other.provider && one.by === other.by;

/** Puts each answer under its request, and the words on the way apart from the answer. */
export function exchangesOf(messages: ChatMessage[]): Exchange[] {
  const exchanges: Exchange[] = [];
  for (const message of messages) {
    if (message.from !== 'note' && !message.text.trim() && !message.media) continue;
    if (message.from === 'user' || exchanges.length === 0) {
      const request = message.from === 'user' ? message : null;
      exchanges.push({ id: message.id, request, parts: [] });
      if (request) continue;
    }
    const parts = exchanges.at(-1)?.parts ?? [];
    if (message.from !== 'agent') {
      parts.push({ kind: message.from === 'note' ? 'note' : 'error', message });
      continue;
    }
    const last = parts.at(-1);
    if (last?.kind !== 'answer' || !isSameAuthor(last.author, message)) {
      parts.push({ kind: 'answer', author: message, steps: [], messages: [message] });
      continue;
    }
    // What was the end of the answer was only a step, now that something follows.
    const before = last.messages.at(-1);
    if (before && isShort(before)) last.steps.push(...last.messages.splice(-1));
    last.messages.push(message);
  }
  return exchanges;
}
