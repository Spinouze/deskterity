import type { ChatMessage } from '../shared/protocol.ts';

export const fileName = (path: string): string => path.split('/').at(-1) ?? path;

/** Going back to before a request also removes what the next ones changed. */
export function laterChanges(messages: ChatMessage[], messageId: string): boolean {
  const from = messages.findIndex(({ id }) => id === messageId);
  return messages.slice(from + 1).some((one) => one.changes && one.undoneBy === undefined);
}
