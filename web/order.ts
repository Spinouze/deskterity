import { projectOf, type Conversation, type Project } from '../shared/protocol.ts';

/** When somebody last spoke there. */
export function lastAt(conversation: Conversation): number;
export function lastAt(conversation: Conversation | undefined): number | undefined;
export function lastAt(conversation: Conversation | undefined): number | undefined {
  return conversation?.messages.at(-1)?.at ?? conversation?.createdAt;
}

/** The project of the latest conversation comes first. */
export function sortProjects(projects: Project[], conversations: Conversation[]): Project[] {
  const lastUse = ({ folder }: Project): number =>
    lastAt(conversations.find((conversation) => projectOf(conversation) === folder)) ?? Infinity;
  return projects.toSorted((a, b) => lastUse(b) - lastUse(a));
}
