import { fromRef, isAi, planOf, TASKS, toRef } from '../shared/config.ts';
import type { ChatMessage, Conversation, Crewmate, ProviderId, Task } from '../shared/protocol.ts';

/** The names that the person sees. */
export const BRANDS: Record<ProviderId, string> = {
  claude: 'Claude',
  codex: 'GPT',
  gemini: 'Gemini',
  local: 'local AI',
  online: 'Ollama Cloud',
};

const MAX_WORDS = 120;
/** More than anybody reads. */
const MAX_PARTS = 20;

/** The level of effort is not somebody else. */
const nameOf = (ref: string): string => {
  if (!isAi(ref)) return ref;
  const { provider, model } = fromRef(ref);
  return toRef({ provider, model });
};

const lastRequest = ({ messages }: Conversation): ChatMessage | undefined =>
  messages.findLast(({ from, teammate }) => from === 'user' && !teammate);

const isSame = (one: Crewmate[], other: Crewmate[]): boolean =>
  one.length === other.length &&
  one.every(({ seat, who }) => other.some((mate) => mate.seat === seat && mate.who === who));

/**
 * Writes under a request who is there for it: when Auto chose them, or when they
 * are not the same as before. A single AI that the person chose needs no words.
 */
export function introduce(conversation: Conversation, auto?: Task[]): void {
  const request = lastRequest(conversation);
  if (!request) return;
  const plan = planOf(conversation);
  const seats = (['lead', ...TASKS] as const).flatMap((seat): Crewmate[] => {
    const ref = plan[seat];
    return ref === undefined ? [] : [{ seat, who: nameOf(ref) }];
  });
  const [lead] = seats;
  const before = conversation.messages.findLast(
    (one) => one !== request && one.crew?.[0]?.seat === 'lead',
  )?.crew;
  // Guests only came for that request.
  const mates = before?.filter(({ isGuest }) => !isGuest);
  if (mates && isSame(mates, seats)) return;
  if (auto && lead) {
    const own = auto.filter((task) => plan[task] === undefined && task !== 'review');
    if (own.length > 0) lead.own = own;
    request.isAuto = true;
  } else if (!mates && seats.length === 1) return;
  request.crew = seats;
}

/** Writes under the request what somebody is asked to do for it. */
export function assign(conversation: Conversation, seat: Task, ref: string, words: string): void {
  const request = lastRequest(conversation);
  if (!request) return;
  const who = nameOf(ref);
  const crew = (request.crew ??= []);
  let mate = crew.find((one) => one.seat === seat && one.who === who);
  if (!mate) {
    mate = { seat, who, ...(crew[0]?.seat === 'lead' ? { isGuest: true } : {}) };
    crew.push(mate);
  }
  const line = (words.split('\n', 1)[0] ?? '').trim().slice(0, MAX_WORDS);
  if (line && (mate.asked?.length ?? 0) < MAX_PARTS) (mate.asked ??= []).push(line);
}
