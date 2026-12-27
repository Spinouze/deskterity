import type { ModelChoice, Task } from '../shared/config.ts';
import {
  DEFAULT_MODEL,
  type Activity,
  type Agent,
  type Billing,
  type Conversation,
  type ModelSpent,
  type ProviderId,
  type ProviderInfo,
  type QuotaWindow,
  type Tokens,
} from '../shared/protocol.ts';
import { faceOf } from '../shared/services.ts';
import type { Pose } from './character.ts';
import { explain } from './explain.ts';
import { ACTIVITY, PROVIDER, PURPOSE, STATUS, TASK, type Language } from './i18n.ts';

interface Shades {
  /** From the most capable to the simplest: dark means capable and expensive. */
  models: [RegExp, string][];
  other: string;
}

const SHADES: Record<ProviderId, Shades> = {
  claude: {
    models: [
      [/fable|mythos/i, '#c9601f'],
      [/opus/i, '#e5722f'],
      [/sonnet/i, '#ee9560'],
      [/haiku/i, '#fbcfb5'],
    ],
    other: '#ee9560',
  },
  codex: {
    models: [
      [/astra/i, '#33a273'],
      [/sol/i, '#7ed6b2'],
      [/terra/i, '#a3e3ca'],
      [/luna/i, '#c9f2e2'],
    ],
    other: '#7ed6b2',
  },
  gemini: {
    models: [
      [/carbon|pro/i, '#4a8dff'],
      [/neon/i, '#6fa6ff'],
      [/helium/i, '#98c0ff'],
      [/hydrogen/i, '#c6dcff'],
    ],
    other: '#6fa6ff',
  },
  local: {
    // The number of parameters tells the size: 20b is larger than 4b.
    models: [
      [/(?<![\d.])\d{2,}b/i, '#e4709a'],
      [/(?<![\d.])[1-4](?:\.\d+)?b/i, '#fad3e0'],
    ],
    other: '#f0a0bd',
  },
  online: { models: [], other: '#b9a3e3' },
};

/** In a team, each agent and each message may have its own brand. */
export const brandOf = (
  conversation: { provider: ProviderId },
  { provider, by }: { provider?: ProviderId; by?: ProviderId },
): ProviderId => provider ?? by ?? conversation.provider;

/** How full the memory of the AI is, in percent. */
export const fullnessOf = ({ context }: Conversation): number | null =>
  context ? Math.min(100, Math.round((context.used / context.size) * 100)) : null;

export type Paying = Billing | 'free' | 'online' | 'unknown';

export const payingOf = ({ id, billing }: Pick<ProviderInfo, 'id' | 'billing'>): Paying =>
  id === 'local' ? 'free' : id === 'online' ? 'online' : (billing ?? 'unknown');

export interface UsageRow extends Tokens {
  provider: ProviderId;
  paying: Paying;
  /** At the public price. Null when nobody knows it. */
  cost: number | null;
  paid: number;
  energy: number | null;
  /** The dearest first. */
  models: ModelSpent[];
}

const tokensOf = ({ input, cached, output }: Tokens): number => input + cached + output;

function addTo(sum: Tokens & { cost: number | null }, one: Tokens & { cost: number | null }): void {
  sum.input += one.input;
  sum.cached += one.cached;
  sum.output += one.output;
  if (one.cost !== null) sum.cost = (sum.cost ?? 0) + one.cost;
}

type Worked = Pick<Conversation, 'cost' | 'usage'> & { model: string | null };

/** The work of each model. What an older conversation did not detail goes to its own model. */
function modelsOf({ usage, cost, model }: Worked): ModelSpent[] {
  const known = Object.entries(usage?.models ?? {}).map(([name, one]) => ({ model: name, ...one }));
  const sum = { input: 0, cached: 0, output: 0, cost: null };
  for (const one of known) addTo(sum, one);
  const { input = 0, cached = 0, output = 0 } = usage ?? {};
  const rest = {
    model: model ?? '',
    input: Math.max(0, input - sum.input),
    cached: Math.max(0, cached - sum.cached),
    output: Math.max(0, output - sum.output),
    cost: cost === null ? null : Math.max(0, cost - (sum.cost ?? 0)),
  };
  // The sums of dollars are not exact to the last digit.
  const hasRest = tokensOf(rest) > 0 || (rest.cost ?? 0) > 0.0001;
  return hasRest ? [...known, rest] : known;
}

/** What each AI used, teammates included. A key and a subscription are never mixed. */
export function usageOf(conversations: Conversation[], providers: ProviderInfo[]): UsageRow[] {
  const rows = new Map<string, UsageRow>();
  for (const { provider, cost, usage, agents, model, team = [] } of conversations) {
    const lead = { provider, cost, usage, model: agents[0]?.model ?? model };
    for (const one of [lead, ...team]) {
      if (!one.usage && one.cost === null) continue;
      const billing =
        one.usage?.billing ?? providers.find(({ id }) => id === one.provider)?.billing;
      const paying = payingOf({ id: one.provider, ...(billing ? { billing } : {}) });
      const key = `${one.provider} ${paying}`;
      const row = rows.get(key) ?? {
        provider: one.provider,
        paying,
        input: 0,
        cached: 0,
        output: 0,
        cost: null,
        paid: 0,
        energy: null,
        models: [],
      };
      const { paid = 0, energy } = one.usage ?? {};
      row.paid += paid;
      if (energy !== undefined) row.energy = (row.energy ?? 0) + energy;
      for (const part of modelsOf(one)) {
        addTo(row, part);
        // One program may name the same model in two ways.
        const name = modelName(one.provider, part.model || null);
        const known = row.models.find(
          (that) => modelName(one.provider, that.model || null) === name,
        );
        if (known) addTo(known, part);
        else row.models.push({ ...part });
      }
      rows.set(key, row);
    }
  }
  for (const row of rows.values()) row.models.sort((x, y) => (y.cost ?? 0) - (x.cost ?? 0));
  // An AI that was opened without working yet has nothing to show.
  return [...rows.values()]
    .filter((row) => tokensOf(row) > 0 || row.cost !== null)
    .toSorted((a, b) => (b.cost ?? 0) - (a.cost ?? 0) || tokensOf(b) - tokensOf(a));
}

export function totalOf(rows: UsageRow[]) {
  const sum = (value: (row: UsageRow) => number): number =>
    rows.reduce((total, row) => total + value(row), 0);
  const api = sum(({ cost }) => cost ?? 0);
  const paid = sum((row) => row.paid);
  return {
    tokens: sum(tokensOf),
    /** The whole work, at the public prices. */
    api,
    paid,
    covered: Math.max(0, api - paid),
    /** Without a known price: the total is not complete. */
    unpriced: rows
      .filter(({ paying }) => paying !== 'free')
      .flatMap(({ provider, models }) =>
        models
          .filter((one) => one.cost === null && tokensOf(one) > 0)
          .map(({ model }) => modelName(provider, model || null)),
      ),
  };
}

/** Under this part of a quota, in percent, its value would only be a guess. */
const TOO_LITTLE = 3;

/** What a whole quota is worth, and what is left of it, from what its used part gave. */
export function worthOf(
  { used }: QuotaWindow,
  spent: number | null,
): { whole: number; left: number } | null {
  if (used < TOO_LITTLE || !spent) return null;
  const whole = (spent / used) * 100;
  return { whole, left: Math.max(0, whole - spent) };
}

export function modelColor(provider: ProviderId, model: string | null): string {
  const { models, other } = SHADES[provider];
  return models.find(([name]) => name.test(model ?? ''))?.[1] ?? other;
}

/** From the simplest to the most capable. */
export const shadesOf = (provider: ProviderId): string[] => {
  const { models, other } = SHADES[provider];
  return models.length === 0 ? [other] : models.map(([, color]) => color).toReversed();
};

const capitalize = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

/** `claude-opus-5-6` reads "Opus 5.6", `gpt-6.3-astra` "GPT-6.3 Astra". */
export function modelName(provider: ProviderId, model: string | null): string {
  if (model === null) return PROVIDER[provider].program;
  const claude = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?!\d)/i.exec(model);
  if (claude) {
    const [, family = '', major = '', minor] = claude;
    return `${capitalize(family)} ${major}${minor === undefined ? '' : `.${minor}`}`;
  }
  const gpt = /^gpt-([\d.]+)(?:-(.+))?$/i.exec(model);
  if (gpt) {
    const [, version = '', words = ''] = gpt;
    return [`GPT-${version}`, ...words.split('-').filter(Boolean).map(capitalize)].join(' ');
  }
  if (/^gemini-/i.test(model)) {
    const words = model.split('-').filter((word) => !/^(\d.*|low|medium|high|xhigh)$/i.test(word));
    return words.map(capitalize).join(' ');
  }
  return model;
}

/** The name and the color of an agent: those of its tool when it only works with one. */
export function faceOfAgent(
  conversation: { provider: ProviderId },
  { model, tool, ...who }: Pick<Agent, 'provider' | 'model' | 'tool'> & { by?: ProviderId },
): { name: string; color: string } {
  if (tool !== undefined) return faceOf(tool);
  const brand = brandOf(conversation, who);
  return { name: modelName(brand, model), color: modelColor(brand, model) };
}

export function poseOf(agent: Agent): Pose {
  switch (agent.status) {
    case 'waiting':
      return 'ask';
    case 'paused':
      return 'mug';
    case 'sleeping':
      return 'sleep';
    case 'done':
      return 'done';
    case 'idle':
    case 'failed':
      return 'idle';
    case 'working':
      return agent.role;
  }
}

/** A stable number from the id, so that an agent keeps its face. */
export function seedOf(id: string): number {
  let seed = 7;
  for (const char of id) seed = (seed * 31 + (char.codePointAt(0) ?? 0)) % 9973;
  return seed;
}

const isTask = (title: string): title is Task => Object.hasOwn(TASK, title);

/** Work for a teammate is named by its job. */
/** Where Deskterity keeps the files that the person gave: only their names say something. */
const GIVEN = /\S*[\\/]attachments[\\/][0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}[\\/]/gi;

export const titleOf = ({ kind, title }: Activity, language: Language): string =>
  kind === 'agent' && isTask(title)
    ? `: ${TASK[title][language].toLowerCase()}`
    : title.replace(GIVEN, '');

const ENGLISH =
  /^(add|build|check|clean|compare|count|create|delete|display|find|get|inspect|install|list|locate|look|make|move|open|print|read|remove|rename|run|search|see|show|start|stop|test|update|verify|view|write)\b|\b(and|the|its|with|from|files|for|if|all)\b/i;
const FRENCH = /[àâçéèêîôùû]|\b(le|la|les|des|du|de|et|un|une|dans|pour|sur|avec|mes|tes|ses)\b/i;

/** Some AIs describe their commands in English, whatever the language of the person. */
const isForeign = (note: string, language: Language): boolean =>
  language === 'fr' ? ENGLISH.test(note) && !FRENCH.test(note) : FRENCH.test(note);

/** In simple mode, the purpose of a command says more than the command. */
export function describe(activity: Activity, language: Language, expert: boolean): string {
  const { kind, title, note } = activity;
  const [purpose] = !expert && kind === 'run' ? explain(title).purposes : [];
  if (!expert && note && !(purpose && isForeign(note, language))) return note;
  if (purpose) return PURPOSE[purpose].does[language];
  if (!expert && kind === 'run') return ACTIVITY.command[language];
  return `${ACTIVITY[kind][language]} ${titleOf(activity, language)}`.trim();
}

export function sayOf(agent: Agent, language: Language, expert: boolean): string {
  const last = agent.activities.findLast(
    ({ kind, state }) => kind !== 'think' || state === 'running',
  );
  if (agent.status === 'working' && last?.state === 'running')
    return describe(last, language, expert);
  return STATUS[agent.status][language];
}

/** The name shown for a choice, even before the program listed its models. */
export function modelLabel(
  providers: ProviderInfo[],
  { provider, model }: ModelChoice,
  defaultName: string,
): string {
  const [first] = providers.find(({ id }) => id === provider)?.models ?? [];
  if (model === DEFAULT_MODEL && (provider === 'local' || provider === 'online') && first)
    return first.name;
  if (model === DEFAULT_MODEL) return `${PROVIDER[provider].program}, ${defaultName.toLowerCase()}`;
  const known = providers
    .find(({ id }) => id === provider)
    ?.models.find(({ id }) => id === model)?.name;
  // Claude names are short: "Opus" alone does not tell the brand.
  if (known !== undefined && provider === 'claude') return `Claude ${known}`;
  // The same name everywhere: this program writes "GPT-6-Luna".
  if (known !== undefined && !/^gpt-/i.test(model)) return known;
  return modelName(provider, model.replace(/^(?:ollama|lmstudio|server)\//, ''));
}

/** How rested an AI is, from what remains of its quota. Null when nobody knows. */
export function moodOf({ quota }: ProviderInfo): 'fit' | 'tired' | 'exhausted' | null {
  const used = [quota?.fiveHour, quota?.week].flatMap((one) => (one ? [one.used] : []));
  if (used.length === 0) return null;
  const left = 100 - Math.max(...used);
  return left >= 40 ? 'fit' : left >= 10 ? 'tired' : 'exhausted';
}

/** An agent works, or waits for the person. */
export const isBusy = ({ agents }: Conversation): boolean =>
  agents.some(({ status }) => status === 'working' || status === 'waiting');

/** What the list says about a conversation, only when it is worth a look. */
/** Works, or waits for the person: it must stay in view. */
export const isActive = (conversation: Conversation): boolean =>
  isBusy(conversation) || conversation.pending.length > 0;

const LONG = 8;

/** The first ones of a long list, and those that must stay in view. */
export const firstOf = <T>(list: T[], mustShow: (one: T) => boolean = () => false): T[] =>
  // One click to see a single one more would be a waste.
  list.length <= LONG + 1 ? list : list.filter((one, index) => index < LONG || mustShow(one));

export function stateOf(
  conversation: Conversation,
  isNews: boolean,
): 'listWaiting' | 'listWorking' | 'listFailed' | 'listAsleep' | 'listDone' | null {
  if (conversation.pending.length > 0) return 'listWaiting';
  if (isBusy(conversation)) return 'listWorking';
  if (conversation.agents[0]?.status === 'failed') return 'listFailed';
  if (conversation.agents[0]?.status === 'sleeping') return 'listAsleep';
  return isNews ? 'listDone' : null;
}

/** What the person may want to see alone in the workshop. */
export const GROUPS = ['all', 'atWork', 'waiting', 'resting'] as const;
export type Group = (typeof GROUPS)[number];

export function isIn(group: Group, { status }: Agent): boolean {
  switch (group) {
    case 'all':
      return true;
    case 'atWork':
      return status === 'working';
    case 'waiting':
      return status === 'waiting';
    case 'resting':
      return status !== 'working' && status !== 'waiting';
  }
}

/** The steps that the agent wrote for itself: the only real measure of its progress. */
export function progressOf({ activities }: Agent): number | null {
  const steps = activities
    .findLast(({ kind, lines }) => kind === 'plan' && lines.length > 1)
    ?.lines.filter(({ text }) => /^\[[x> ]\]/.test(text));
  if (!steps || steps.length === 0) return null;
  return steps.filter(({ text }) => text.startsWith('[x]')).length / steps.length;
}

export interface Work {
  activity: Activity;
  from: number;
  to: number;
}

/** When each action began and ended. */
export const workOf = ({ activities }: Agent, now: number): Work[] =>
  activities
    .filter(({ kind }) => kind !== 'think')
    .map((activity) => ({
      activity,
      from: activity.at,
      to: activity.endedAt ?? (activity.state === 'running' ? now : activity.at),
    }));
