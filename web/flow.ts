import type { Activity, Agent, ChatMessage, Conversation } from '../shared/protocol.ts';
import { deedsOf, type Actions, type Deed } from './deeds.ts';
import type { Bilingual, Language } from './i18n.ts';

/** What was done between two sentences. */
export interface Work {
  kind: 'work';
  id: string;
  deeds: Deed[];
  /** The pictures that were looked at. What was made has its own message. */
  pictures: string[];
}

/** A sentence, a thought, or what was done before the next one. */
export type Bit =
  | { kind: 'words'; at: number; message: ChatMessage }
  | { kind: 'thought'; at: number; activity: Activity }
  | Work;

/** Two programs may give the same name to two actions. */
export const keyOf = (agent: Agent, { id, at }: Activity): string => `${agent.id}/${id}/${at}`;

/** The part of the work that one answer tells. */
export interface Span {
  request: ChatMessage;
  actions: Actions[];
  from: number;
  until: number;
}

/**
 * All that happened, in its order: the words and the thoughts of this agent, and between them what
 * was done. Some AIs say what they are about to do as a thought.
 */
export function flowOf(
  agentId: string | undefined,
  words: ChatMessage[],
  { actions, from, until }: Pick<Span, 'actions' | 'from' | 'until'>,
  known: ReadonlySet<string>,
  say: (activity: Activity) => string,
): Bit[] {
  const seen = new Set(known);
  const here = actions.filter(({ at }) => at >= from && at < until);
  const isThought = ({ activities: [one] }: Actions): boolean => one?.kind === 'think';
  const own = here.filter((one) => !isThought(one));
  const bits: Bit[] = [];
  const between = (start: number, end: number): void => {
    const some = own.filter(({ at }) => at >= start && at < end);
    const [first] = some;
    if (!first) return;
    const pictures: string[] = [];
    for (const { file, kind } of some.flatMap((one) =>
      one.activities.flatMap(({ media }) => media ?? []),
    )) {
      if (kind !== 'image' || seen.has(file)) continue;
      seen.add(file);
      pictures.push(file);
    }
    const [one] = first.activities;
    const id = one ? keyOf(first.agent, one) : String(first.at);
    bits.push({ kind: 'work', id, deeds: deedsOf([], some, say), pictures });
  };
  let start = -Infinity;
  const said = [
    ...words.map((message): Bit & { at: number } => ({ kind: 'words', at: message.at, message })),
    ...here
      .filter((one) => isThought(one) && one.agent.id === agentId)
      .flatMap(({ activities }) => activities)
      .map((activity): Bit & { at: number } => ({ kind: 'thought', at: activity.at, activity })),
  ];
  for (const bit of said.toSorted((a, b) => a.at - b.at)) {
    between(start, bit.at);
    bits.push(bit);
    start = bit.at;
  }
  between(start, Infinity);
  return bits;
}

/** The media that the chat already shows. */
export const mediaIn = ({ messages }: Conversation): Set<string> =>
  new Set(messages.flatMap(({ media }) => media ?? []).map(({ file }) => file));

type Sort = 'run' | 'change' | 'read' | 'search' | 'web' | 'team' | 'tool';
const SORTS: Partial<Record<Activity['kind'], Sort>> = {
  run: 'run',
  write: 'change',
  edit: 'change',
  read: 'read',
  search: 'search',
  web: 'web',
  agent: 'team',
};
const NAMES: Record<Sort, { one: Bilingual; many: Bilingual }> = {
  change: {
    one: { fr: '1 fichier modifié', en: '1 file changed' },
    many: { fr: '{count} fichiers modifiés', en: '{count} files changed' },
  },
  run: {
    one: { fr: '1 commande', en: '1 command' },
    many: { fr: '{count} commandes', en: '{count} commands' },
  },
  read: {
    one: { fr: '1 fichier lu', en: '1 file read' },
    many: { fr: '{count} fichiers lus', en: '{count} files read' },
  },
  search: {
    one: { fr: '1 recherche', en: '1 search' },
    many: { fr: '{count} recherches', en: '{count} searches' },
  },
  web: {
    one: { fr: '1 recherche sur le web', en: '1 web search' },
    many: { fr: '{count} recherches sur le web', en: '{count} web searches' },
  },
  team: {
    one: { fr: '1 échange avec l’équipe', en: '1 exchange with the team' },
    many: { fr: '{count} échanges avec l’équipe', en: '{count} exchanges with the team' },
  },
  tool: {
    one: { fr: '1 outil', en: '1 tool' },
    many: { fr: '{count} outils', en: '{count} tools' },
  },
};

export const activitiesOf = (deeds: Deed[]): Activity[] =>
  deeds.flatMap((deed) => (deed.kind === 'actions' ? deed.activities : []));

/** "8 commands, 1 file read". The same file twice is one file. */
export function sumUp(activities: Activity[], language: Language): string {
  const found = new Map<Sort, Set<string>>();
  for (const { id, kind, title } of activities) {
    const sort = SORTS[kind] ?? 'tool';
    const isFile = sort === 'change' || sort === 'read';
    found.set(sort, (found.get(sort) ?? new Set()).add(isFile ? title : id));
  }
  return (Object.keys(NAMES) as Sort[])
    .flatMap((sort) => {
      const count = found.get(sort)?.size ?? 0;
      if (count === 0) return [];
      return [
        NAMES[sort][count === 1 ? 'one' : 'many'][language].replace('{count}', String(count)),
      ];
    })
    .join(', ');
}
