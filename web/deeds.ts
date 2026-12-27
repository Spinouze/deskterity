import type { Activity, Agent, ChatMessage, Conversation } from '../shared/protocol.ts';

/** One line of what was done: short words, or the same action once or several times in a row. */
export type Deed =
  | { kind: 'words'; at: number; message: ChatMessage }
  | { kind: 'actions'; at: number; agent: Agent; activities: Activity[] };
export type Actions = Extract<Deed, { kind: 'actions' }>;

/** The words are in the answer, the steps on the board, and the rest is not work. */
const HIDDEN: ReadonlySet<Activity['kind']> = new Set(['text', 'plan', 'load', 'compact']);

/** What was done for each request, by its id. What still goes on is not there yet. */
export function actionsOf({ agents, messages }: Conversation): Map<string, Actions[]> {
  const requests = messages.filter(({ from }) => from === 'user');
  const actions = new Map<string, Actions[]>();
  for (const agent of agents) {
    // What is asked directly to a teammate is not the work of the others.
    // A helper works for the one who called it.
    const job = agent.job ?? agents.find(({ id }) => id === agent.parentId)?.job;
    const own = requests.filter(({ teammate }) => !teammate || teammate === job);
    for (const activity of agent.activities) {
      if (HIDDEN.has(activity.kind) || activity.state === 'running') continue;
      const request = own.findLast(({ at }) => at <= activity.at);
      if (!request) continue;
      const list = actions.get(request.id) ?? [];
      list.push({ kind: 'actions', at: activity.at, agent, activities: [activity] });
      actions.set(request.id, list);
    }
  }
  return actions;
}

/** Everything in its order. The same line several times is one line, that tells how many. */
export function deedsOf(
  steps: ChatMessage[],
  actions: Actions[],
  say: (activity: Activity) => string,
): Deed[] {
  const all = [
    ...steps.map((message): Deed => ({ kind: 'words', at: message.at, message })),
    ...actions,
  ].toSorted((a, b) => a.at - b.at);
  const deeds: Deed[] = [];
  for (const deed of all) {
    const last = deeds.at(-1);
    if (deed.kind === 'actions' && last?.kind === 'actions' && last.agent === deed.agent) {
      const [one] = deed.activities;
      const [other] = last.activities;
      if (one && other && one.state === other.state && say(one) === say(other)) {
        deeds[deeds.length - 1] = { ...last, activities: [...last.activities, one] };
        continue;
      }
    }
    deeds.push(deed);
  }
  return deeds;
}
