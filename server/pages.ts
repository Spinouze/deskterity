import type { Conversation, News, Rest, ServerMessage } from '../shared/protocol.ts';

/** Where the news go: one open page. */
export interface Send {
  (message: ServerMessage): void;
  /** It still has much to receive: the next news can wait. */
  isLate?: () => boolean;
  /** It is on a phone: it may not ask for everything. */
  isPhone?: boolean;
}

/** For the list of a page that shows another one: a long conversation is heavy. */
export function briefOf(conversation: Conversation): Conversation {
  const last = conversation.messages.at(-1);
  return {
    ...conversation,
    isBrief: true,
    messages: last
      ? [{ id: last.id, from: last.from, model: last.model, at: last.at, text: '' }]
      : [],
    agents: conversation.agents.map((agent) => ({ ...agent, activities: [] })),
  };
}

/** The parts of a conversation, written as they are sent: two that are equal are the same. */
interface Written {
  id: string;
  messages: string[];
  agents: Map<string, string[]>;
}

const write = (parts: readonly unknown[]): string[] => parts.map((part) => JSON.stringify(part));
const writtenOf = ({ id, messages, agents }: Conversation): Written => ({
  id,
  messages: write(messages),
  agents: new Map(agents.map((agent) => [agent.id, write(agent.activities)])),
});

/** Work is added at the end: what comes before the first difference is already there. */
function restOf<Part>(parts: Part[], now: string[] = [], before: string[] = []): Rest<Part> {
  let kept = 0;
  while (kept < now.length && now[kept] === before[kept]) kept += 1;
  return { kept, rest: parts.slice(kept) };
}

const newsOf = (conversation: Conversation, now: Written, before: Written): News => ({
  ...conversation,
  messages: restOf(conversation.messages, now.messages, before.messages),
  agents: conversation.agents.map((agent) => ({
    ...agent,
    activities: restOf(agent.activities, now.agents.get(agent.id), before.agents.get(agent.id)),
  })),
});

/** `has` is what the page received of the conversation that it shows. */
interface Page {
  shown: string | null;
  has: Written | null;
}

/** The open pages: what each one shows, and what it already knows. */
export class Pages {
  private readonly pages = new Map<Send, Page>();

  get size(): number {
    return this.pages.size;
  }

  add(send: Send): void {
    this.pages.set(send, { shown: null, has: null });
  }

  remove(send: Send): void {
    this.pages.delete(send);
  }

  /** At least one of them has this conversation before the eyes of the person. */
  show(id: string): boolean {
    return [...this.pages.values()].some(({ shown }) => shown === id);
  }

  /** A page asked for this conversation: it receives all of it, then only what changes. */
  open(send: Send, conversation: Conversation, created = false): void {
    if (this.pages.has(send)) {
      this.pages.set(send, { shown: conversation.id, has: writtenOf(conversation) });
    }
    send({ type: 'conversation', conversation, created });
  }

  /** `onLate`: a page cannot keep up. Only the latest state counts: nothing piles up for it. */
  tell(conversation: Conversation, onLate: () => void): void {
    let brief: Conversation | undefined;
    let now: Written | undefined;
    for (const [send, page] of this.pages) {
      if (page.shown !== conversation.id || !page.has) {
        brief ??= briefOf(conversation);
        send({ type: 'conversation', conversation: brief, created: false });
      } else if (send.isLate?.()) onLate();
      else {
        now ??= writtenOf(conversation);
        send({ type: 'news', news: newsOf(conversation, now, page.has) });
        page.has = now;
      }
    }
  }

  broadcast(message: ServerMessage): void {
    for (const send of this.pages.keys()) send(message);
  }
}
