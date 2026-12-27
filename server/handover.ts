import type { Attachment, ChatMessage, ProviderId } from '../shared/protocol.ts';

/** What another AI must read to go on: enough to understand, not a second conversation to pay. */
const MAX_ALL = 24_000;
const MAX_ONE = 4000;

type PathOf = (file: Attachment) => string;

const lineOf = ({ from, teammate, text, files }: ChatMessage, pathOf?: PathOf): string => {
  const words = text.length > MAX_ONE ? `${text.slice(0, MAX_ONE)}…` : text;
  const who = from === 'user' ? (teammate ? `User to "${teammate}"` : 'User') : 'Assistant';
  const given = pathOf && files ? `\n(attached: ${files.map(pathOf).join(', ')})` : '';
  return `${who}: ${words}${given}`;
};

/**
 * Tells the AI that takes the lead what was said without it. `heard` is what it already knows,
 * when it comes back. The first request stays, whatever the length. Without a brand, it is the
 * same AI, which lost its own record, or whose record is left aside by the person.
 */
export function handover(
  messages: ChatMessage[],
  heard: number,
  brand: string | null,
  pathOf?: PathOf,
  isAgain = false,
): string {
  const said = messages
    .slice(heard)
    .filter(({ from, text }) => (from === 'user' || from === 'agent') && text.trim());
  const [first, ...others] = said.map((message) => lineOf(message, pathOf));
  if (first === undefined) return '';
  const kept: string[] = [];
  let length = first.length;
  for (const line of others.toReversed()) {
    length += line.length;
    if (length > MAX_ALL) break;
    kept.unshift(line);
  }
  if (kept.length < others.length) kept.unshift('(…)');
  const why = isAgain
    ? 'The user went back to this point of the conversation, to go on in another way. This is what was said until then. The files may hold more than what is said here.'
    : brand === null
      ? 'Your own record of this conversation is gone. This is what was said until now.'
      : heard > 0
        ? `While you were away, another AI (${brand}) answered in this conversation. You lead again.`
        : `Until now, another AI (${brand}) answered in this conversation. You take over.`;
  return `<said_before>
${why} The files are in the project folder: read them when you need them, and do not redo what is done. The user knows about the change: do not mention it.

${[first, ...kept].join('\n\n')}
</said_before>`;
}

/** Keeps the name of those who spoke, once somebody else leads. */
export function sign(messages: ChatMessage[], brand: ProviderId): void {
  for (const message of messages) {
    const isLead = message.provider === undefined && message.teammate === undefined;
    if (message.from === 'agent' && isLead) message.by ??= brand;
  }
}
