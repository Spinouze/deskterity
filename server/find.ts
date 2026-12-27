import type { ChatMessage, Conversation, Found } from '../shared/protocol.ts';
import { flatten, wordsOf } from '../shared/words.ts';

const MAX_FOUND = 40;
/** One talkative conversation must not hide the others. */
const MAX_EACH = 3;
const BEFORE = 40;
const AFTER = 140;

/** The text of a message never changes once it is said: it is only prepared once. */
const flats = new WeakMap<ChatMessage, { text: string; flat: string }>();

function flatOf(message: ChatMessage): string {
  const known = flats.get(message);
  if (known?.text === message.text) return known.flat;
  const flat = flatten(message.text);
  flats.set(message, { text: message.text, flat });
  return flat;
}

/** Some words around a place, on one line and without the marks of the layout. */
function around(text: string, at: number): string {
  let start = Math.max(0, at - BEFORE);
  if (start > 0) start = Math.max(start, text.indexOf(' ', start) + 1);
  if (start > at) start = at;
  const part = text.slice(start, at + AFTER);
  const words = part
    .replace(/\*{1,3}|`+/g, '')
    .replace(/[#|]+|^[>-] /gm, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return `${start > 0 ? '…' : ''}${words}${at + AFTER < text.length ? '…' : ''}`;
}

export const lastAt = ({ messages, createdAt }: Conversation): number =>
  messages.at(-1)?.at ?? createdAt;

/** Every conversation and message that has all the words, the latest ones first. */
export function findIn(conversations: Conversation[], wanted: string): Found[] {
  const words = wordsOf(wanted);
  if (words.length === 0) return [];
  const has = (flat: string): boolean => words.every((word) => flat.includes(word));
  const titles: Found[] = [];
  const said: Found[] = [];
  for (const conversation of conversations.toSorted((a, b) => lastAt(b) - lastAt(a))) {
    const { id: conversationId, title, messages } = conversation;
    if (has(flatten(title)))
      titles.push({ conversationId, title, messageId: null, text: '', at: lastAt(conversation) });
    let count = 0;
    for (const message of messages.toReversed()) {
      if (said.length === MAX_FOUND || count === MAX_EACH) break;
      if (message.from === 'note') continue;
      const flat = flatOf(message);
      if (!has(flat)) continue;
      count += 1;
      const at = Math.min(...words.map((word) => flat.indexOf(word)));
      said.push({
        conversationId,
        title,
        messageId: message.id,
        text: around(message.text, at),
        at: message.at,
      });
    }
  }
  return [...titles.slice(0, MAX_FOUND), ...said];
}
