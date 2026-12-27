import type { Agent, Conversation } from '../shared/protocol.ts';
import { titleFrom } from './worklog.ts';

/** What this agent did before a moment. It can work again. */
const before = (agent: Agent, moment: number): Agent => ({
  ...agent,
  status: 'idle',
  activities: agent.activities.filter(({ at }) => at < moment),
});

/**
 * Goes back to before one message: what follows is no longer there. The AIs keep a record of their
 * own, that cannot be cut: they start a new one, and read what remains. `text` is what the person
 * says instead.
 */
export function cutAt(conversation: Conversation, index: number, text = ''): void {
  const { messages, agents, team } = conversation;
  const cut = messages[index];
  const moment = cut?.at ?? Infinity;
  // The names of the messages that leave are not given again.
  conversation.said = Math.max(conversation.said ?? 0, messages.length);
  // Unless the person gave it a name of its own.
  if (index === 0 && cut && conversation.title === titleFrom(cut.text))
    conversation.title = titleFrom(text);
  conversation.messages = messages.slice(0, index);
  conversation.pending = [];
  conversation.sessionId = null;
  conversation.agents = agents
    .map((agent) => before(agent, moment))
    // Helpers that came for the part that leaves.
    .filter(({ parentId, job, activities }) => parentId === null || job || activities.length > 0);
  for (const member of team ?? []) {
    member.sessionId = null;
    delete member.heard;
  }
  delete conversation.context;
  delete conversation.untold;
  if (index > 0) conversation.untold = [{ kind: 'again' }];
}

/** Another conversation that starts from the same words. The first one stays as it is. */
export function copyUntil(
  conversation: Conversation,
  index: number,
  { id, now, text }: { id: string; now: number; text?: string },
): Conversation {
  const copy = structuredClone(conversation);
  const { title } = copy;
  cutAt(copy, index, text);
  const [, name = title, count = '1'] = /^(.*) \((\d{1,3})\)$/.exec(title) ?? [];
  Object.assign(copy, {
    id,
    title: copy.title === title ? `${name} (${Number(count) + 1})` : copy.title,
    createdAt: now,
    updatedAt: now,
    cost: null,
  });
  for (const member of copy.team ?? []) {
    member.cost = null;
    delete member.usage;
  }
  for (const message of copy.messages) {
    // The way back in the files belongs to the first conversation.
    delete message.changes;
    delete message.undoneBy;
  }
  delete copy.isPinned;
  delete copy.isArchived;
  delete copy.usage;
  delete copy.said;
  delete copy.next;
  delete copy.emptyUntil;
  delete copy.wakesAt;
  delete copy.wakes;
  delete copy.isCut;
  delete copy.app;
  delete copy.isTrusted;
  delete copy.origin;
  delete copy.scheduled;
  return copy;
}
