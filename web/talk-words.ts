import type { Conversation, ProviderId } from '../shared/protocol.ts';
import { ACTIVITY, PROVIDER, type Language } from './i18n.ts';

/** What a sentence asks for. Understood here, without any AI. */
export type Wish =
  | { type: 'close' }
  | { type: 'status'; provider: ProviderId | null }
  | { type: 'ask'; provider: ProviderId | null; text: string };

/** The names as they are said, and as browsers write them. */
const NAMES: [ProviderId, string][] = [
  ['claude', 'claude|clode|clôde'],
  ['codex', 'chat ?gpt|gpt|g p t|codex'],
  ['gemini', 'gemini|gémini|jemini|geminy'],
  ['local', "l[’' ]?ia locale|ia locale|(?:the )?local ai|(?:the )?local a i"],
];
const ANY = NAMES.map(([, names]) => names).join('|');
const END = '(?![\\p{L}\\p{N}])';
const whole = (pattern: string): RegExp => new RegExp(`^(?:${pattern})[\\s.!?…]*$`, 'iu');

const CLOSE = whole(
  '(?:arrête|arrêter|termine|terminer|stoppe|stop|ferme|fin de) (?:la |cette )?conversation|(?:stop|end|close) (?:the |this )?conversation',
);
const STATUS = whole(
  `(?:et )?(?:où en (?:est|sont)(?: les agents| (?:${ANY}))?|que (?:fait|font) (?:les agents|${ANY})|(?:what|how) (?:is|are) (?:the agents|everyone|${ANY})(?: doing)?|where (?:is|are) (?:the agents|${ANY})(?: at)?|status)`,
);
const ASK = new RegExp(
  `^(?:(?:demande|demander|dis|dire) à (${ANY})${END}(?:[\\s,:]+(?:(?:d|qu)[’']|(?:de|que)(?![\\p{L}])))?|(?:ask|tell) (${ANY})${END}(?:[\\s,:]+to${END})?|(${ANY})${END})[\\s,:]*`,
  'iu',
);

/** "Local" alone would sound strange in a sentence. */
export const spokenName = (provider: ProviderId, language: Language): string =>
  provider === 'local'
    ? { fr: 'L’IA locale', en: 'The local AI' }[language]
    : PROVIDER[provider].name;

const providerIn = (text: string): ProviderId | null =>
  NAMES.find(([, names]) => new RegExp(`(?<![\\p{L}])(?:${names})${END}`, 'iu').test(text))?.[0] ??
  null;

export function understand(said: string): Wish {
  const text = said.trim();
  if (CLOSE.test(text)) return { type: 'close' };
  if (STATUS.test(text)) return { type: 'status', provider: providerIn(text) };
  const [start, first, second, third] = ASK.exec(text) ?? [];
  const name = first ?? second ?? third;
  const rest = start === undefined ? '' : text.slice(start.length).trim();
  // Only a name, or nothing to do for it: the whole sentence is the message.
  if (name === undefined || rest === '') return { type: 'ask', provider: null, text };
  return {
    type: 'ask',
    provider: providerIn(name),
    text: rest.charAt(0).toUpperCase() + rest.slice(1),
  };
}

const MAX_SPOKEN = 600;

/** A long answer is read on the screen: its beginning is enough to hear. */
export function shorten(text: string, more: string): string {
  if (text.length <= MAX_SPOKEN) return text;
  const start = text.slice(0, MAX_SPOKEN);
  const end = Math.max(...['. ', '.\n', '! ', '? ', '\n'].map((mark) => start.lastIndexOf(mark)));
  return `${start.slice(0, end > 100 ? end + 1 : start.lastIndexOf(' '))}\n${more}`;
}

const SENTENCES: Record<Language, { works: string; waits: string; done: string; other: string }> = {
  fr: {
    works: 'travaille',
    waits: 'attend ta réponse, à l’écran',
    done: 'a terminé',
    other: 'est arrêté',
  },
  en: {
    works: 'is working',
    waits: 'waits for your answer, on the screen',
    done: 'is done',
    other: 'has stopped',
  },
};

/** Says who does what, from the real state of the agents. Empty when there is nobody. */
export function tellStatus(
  conversations: Conversation[],
  provider: ProviderId | null,
  language: Language,
): string {
  const words = SENTENCES[language];
  const latest = conversations.toSorted((a, b) => b.updatedAt - a.updatedAt);
  const isActive = ({ agents, pending }: Conversation): boolean =>
    pending.length > 0 || agents.some(({ status }) => status === 'working');
  const chosen =
    provider === null
      ? latest.filter(isActive)
      : latest.filter((one) => one.provider === provider).slice(0, 1);
  return chosen
    .map((conversation) => {
      const name = spokenName(conversation.provider, language);
      if (conversation.pending.length > 0) return `${name} ${words.waits}.`;
      const [lead] = conversation.agents;
      if (isActive(conversation)) {
        const last = lead?.activities.findLast(({ kind }) => kind !== 'think');
        const action =
          last?.state === 'running' && last.kind !== 'text'
            ? ` : ${ACTIVITY[last.kind][language].toLowerCase()} ${last.note ?? shortTitle(last.title)}`
            : '';
        return `${name} ${words.works}${action.trimEnd()}.`;
      }
      return `${name} ${lead?.status === 'done' ? words.done : words.other}.`;
    })
    .join(' ');
}

/** A whole command is not pleasant to hear. */
const shortTitle = (title: string): string => (/^[^\s\\/]{1,40}$/.test(title) ? title : '');
