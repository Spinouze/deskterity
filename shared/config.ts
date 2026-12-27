import { z } from 'zod';
import { guessTask } from './guess.ts';
import {
  ANSWERS,
  APPROVALS,
  DEFAULT_MODEL,
  EDITORS,
  COPYING,
  WHEN_EMPTY,
  EFFORTS,
  LEVELS,
  MAX_WISHES,
  PROVIDER_IDS,
  TASKS,
  type Conversation,
  type Level,
  type ModelInfo,
  type ProviderId,
  type ProviderInfo,
  type Quota,
  type Task,
  type Teammate,
  type ToolInfo,
} from './protocol.ts';
import {
  canMake,
  DIRECT,
  GEMINI_APP,
  isDirect,
  isMedia,
  MEDIA,
  OWN_CARD,
  type MediaTask,
} from './services.ts';

export { TASKS, type Task };

/** The work that a request may be, as a whole. The rest is made for the other agents. */
export const ROUTED = TASKS.filter((task) => !isMedia(task) && task !== 'test') as Exclude<
  Task,
  MediaTask | 'test'
>[];

/** Enough room for long work, and a summary made before the AI starts to forget. */
export const SUMMARY = 70;

/** A model, and its own level of effort after "@". */
const MODEL_REF = new RegExp(
  `^(${PROVIDER_IDS.join('|')})/(\\S{1,100}?)(?:@(${LEVELS.join('|')}))?$`,
);
const modelRef = z
  .string()
  .regex(MODEL_REF, 'Use "provider/model", for example "claude/opus" or "codex/default".');

const isLocal = (host: string): boolean => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(host);
const isSafeUrl = (value: string): boolean => {
  if (!URL.canParse(value)) return false;
  const { protocol, hostname } = new URL(value);
  return protocol === 'https:' || (protocol === 'http:' && isLocal(hostname));
};

const TOOL_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const TOOL_REF = /^tool\/([a-z0-9]+(?:-[a-z0-9]+)*)$/;
const DIRECT_REFS = DIRECT.map(({ ref }) => `"${ref}"`).join(', ');
/** A seat of a team: an AI, or a tool that an AI uses for the others. */
const seatRef = z
  .string()
  .refine(
    (value) => MODEL_REF.test(value) || TOOL_REF.test(value) || isDirect(value),
    `Use "provider/model", "tool/name" for a connected tool, or ${DIRECT_REFS}.`,
  );
/** No AI makes videos or sounds by itself. */
const makerRef = seatRef.refine(
  (value) => !MODEL_REF.test(value),
  `Use "tool/name" for a connected tool, or ${DIRECT_REFS}.`,
);
const texts = z.record(z.string(), z.string());

/** The name of the tool that Deskterity itself lends to the AIs. */
export const OWN_TOOL = 'deskterity';

/** An MCP tool: a program of this computer, or a service with an address. */
export const toolSchema = z
  .strictObject({
    command: z.string().min(1).optional(),
    args: z.array(z.string()).optional(),
    env: texts.optional(),
    url: z.string().refine(isSafeUrl, 'Use an address that starts with https://.').optional(),
    headers: texts.optional(),
    enabled: z.boolean().optional(),
  })
  .refine(
    ({ command, url }) => (command === undefined) !== (url === undefined),
    'Give either "command" or "url".',
  );
export type Tool = z.infer<typeof toolSchema>;

/** A complete path of this computer: a program is started from there. */
export const FOLDER = /^(?:[a-z]:[\\/]|\/(?!\/))/i;

const monthly = z.number().min(0).max(10_000).optional();

export const configSchema = z.strictObject({
  version: z.literal(1),
  /** "auto" picks the AI for each request, "default" always takes the same one. */
  choice: z.enum(['auto', 'default']),
  approvals: z.enum(APPROVALS),
  effort: z.enum(EFFORTS),
  answers: z.enum(ANSWERS).default('balanced'),
  /** How full a conversation gets, in percent, before the AI makes a summary of it. */
  summary: z.union([z.literal('off'), z.number().int().min(30).max(90)]).default(SUMMARY),
  /** The computer does not go to sleep while agents work. */
  awake: z.boolean().default(false),
  /** What was cut when Deskterity stopped goes on by itself when it starts. */
  resume: z.boolean().default(true),
  /** Keeps the files as they were before each request, to go back. */
  history: z.boolean().default(true),
  /** What the person wants from every AI, in every project. */
  wishes: z.string().max(MAX_WISHES).default(''),
  /** The AIs read the file AGENTS.md, CLAUDE.md or GEMINI.md of a project. */
  notes: z.boolean().default(true),
  /** What opens the files of a project. */
  editor: z.enum(EDITORS).default('folder'),
  /** A quota runs out: ask the person, wait for it, or go on with another AI. */
  whenEmpty: z.enum(WHEN_EMPTY).default('ask'),
  /** A new conversation works in a copy: when an agent is already at work there, always, or never. */
  copies: z.enum(COPYING).default('busy'),
  models: z.strictObject({
    default: modelRef,
    ...(Object.fromEntries(ROUTED.map((task) => [task, modelRef.optional()])) as Record<
      (typeof ROUTED)[number],
      z.ZodOptional<typeof modelRef>
    >),
    /** Who makes media, for every agent. */
    image: seatRef.optional(),
    video: makerRef.optional(),
    sound: makerRef.optional(),
  }),
  /** The team proposed when several AIs work together. */
  team: z
    .strictObject({
      lead: modelRef,
      ...(Object.fromEntries(TASKS.map((task) => [task, seatRef.optional()])) as Record<
        Task,
        z.ZodOptional<typeof seatRef>
      >),
    })
    .optional(),
  /** What the person pays for each subscription, in US dollars a month. */
  plans: z.strictObject({ claude: monthly, codex: monthly, gemini: monthly }).optional(),
  /** Who takes over when the chosen AI is missing or has no quota left. */
  fallbacks: z.array(z.enum(PROVIDER_IDS)).max(PROVIDER_IDS.length),
  /** The folder of ComfyUI, when Deskterity does not find it by itself. */
  comfyui: z.string().max(500).regex(FOLDER, 'Use a complete path of this computer.').optional(),
  /** Tools lent to every AI, by name. */
  tools: z
    .record(
      z
        .string()
        .max(40)
        .regex(TOOL_NAME, 'Use small letters, digits and "-".')
        .refine((name) => name !== OWN_TOOL, 'This name is taken by Deskterity.'),
      toolSchema,
    )
    .default({}),
});
export type Config = z.infer<typeof configSchema>;
export type TeamPlan = NonNullable<Config['team']>;

export interface ModelChoice {
  provider: ProviderId;
  model: string;
  /** Its own level, when the person chose one. */
  effort?: Level;
}

export const toRef = ({ provider, model, effort }: ModelChoice): string =>
  `${provider}/${model}${effort === undefined ? '' : `@${effort}`}`;

export const isAi = (ref: string): boolean => MODEL_REF.test(ref);
export const toolRef = (name: string): string => `tool/${name}`;
/** The name of the tool of a seat, if it is not an AI. */
export const toolOf = (ref: string | undefined): string | undefined =>
  ref === undefined ? undefined : TOOL_REF.exec(ref)?.[1];

export function fromRef(ref: string): ModelChoice {
  const [, provider, model, effort] = MODEL_REF.exec(ref) ?? [];
  if (provider === undefined || model === undefined) throw new Error(`Unknown model: ${ref}`);
  return {
    provider: provider as ProviderId,
    model,
    ...(effort === undefined ? {} : { effort: effort as Level }),
  };
}

/** The AIs that make pictures by themselves, with the subscription of the person. */
export const PAINTERS = ['codex', 'gemini'] as const satisfies ProviderId[];

type Strength = 'strong' | 'medium' | 'light';
/** Above the usual models: never chosen without the person. */
const TOP = /fable|mythos/i;

/** Families that keep their rank from one version to the next. */
const FAMILIES: Record<ProviderId, Record<Strength, RegExp>> = {
  claude: { strong: /opus/i, medium: /sonnet/i, light: /haiku/i },
  codex: { strong: /astra/i, medium: /sol/i, light: /luna/i },
  gemini: { strong: /carbon|pro/i, medium: /neon/i, light: /hydrogen|flash/i },
  // Their names tell nothing: the first of the list is the best for the computer.
  local: { strong: /(?!)/, medium: /(?!)/, light: /(?!)/ },
  online: { strong: /(?!)/, medium: /(?!)/, light: /(?!)/ },
};

/**
 * A starting point that the person can change, not a ranking of the brands. The
 * online models may cost money at each use: only the person chooses them.
 */
const ADVICE: Record<
  Exclude<Task, 'video' | 'sound'> | 'default',
  { strength: Strength; order: ProviderId[] }
> = {
  default: { strength: 'medium', order: ['claude', 'codex', 'gemini', 'local'] },
  plan: { strength: 'strong', order: ['claude', 'codex', 'gemini', 'local'] },
  code: { strength: 'medium', order: ['claude', 'codex', 'gemini', 'local'] },
  design: { strength: 'strong', order: ['claude', 'gemini', 'codex', 'local'] },
  write: { strength: 'medium', order: ['claude', 'codex', 'gemini', 'local'] },
  // Only these two make pictures by themselves.
  image: { strength: 'medium', order: [...PAINTERS] },
  '3d': { strength: 'strong', order: ['claude', 'codex', 'gemini', 'local'] },
  test: { strength: 'medium', order: ['codex', 'claude', 'gemini', 'local'] },
  // Another brand than the one that codes has other blind spots.
  review: { strength: 'strong', order: ['codex', 'gemini', 'claude', 'local'] },
  search: { strength: 'light', order: ['gemini', 'codex', 'claude', 'local'] },
  quick: { strength: 'light', order: ['gemini', 'codex', 'claude', 'local'] },
};

/** How capable a model is in its brand. Undefined when its name does not tell. */
export const strengthOf = (id: ProviderId, model: string): Strength | 'top' | undefined =>
  TOP.test(model)
    ? 'top'
    : (['strong', 'medium', 'light'] as const).find((one) => FAMILIES[id][one].test(model));

const findModel = (id: ProviderId, models: ModelInfo[], strength: Strength): string =>
  models.find((model) => FAMILIES[id][strength].test(model.id))?.id ?? DEFAULT_MODEL;

/** A model that only talks is used when the person chooses it, not for the work. */
const canWork = ({ isFound, models }: ProviderInfo): boolean =>
  isFound && (models.length === 0 || models.some(({ onlyTalks }) => !onlyTalks));

/** Writes the configuration from the programs found on this computer. */
export function suggestConfig(providers: ProviderInfo[]): Config {
  const found = providers.filter(canWork);
  const pick = (task: keyof typeof ADVICE): string => {
    const { strength, order } = ADVICE[task];
    for (const id of order) {
      const provider = found.find((one) => one.id === id);
      if (provider) return toRef({ provider: id, model: findModel(id, provider.models, strength) });
    }
    return toRef({ provider: 'claude', model: DEFAULT_MODEL });
  };
  return {
    version: 1,
    choice: 'auto',
    approvals: 'auto',
    effort: 'auto',
    answers: 'balanced',
    summary: SUMMARY,
    awake: false,
    resume: true,
    history: true,
    wishes: '',
    notes: true,
    editor: 'folder',
    whenEmpty: 'ask',
    copies: 'busy',
    models: {
      default: pick('default'),
      plan: pick('plan'),
      code: pick('code'),
      design: pick('design'),
      review: pick('review'),
      search: pick('search'),
      quick: pick('quick'),
      write: pick('write'),
      '3d': pick('3d'),
      ...(found.some(({ id }) => ADVICE.image.order.includes(id)) ? { image: pick('image') } : {}),
    },
    fallbacks: ADVICE.default.order.filter((id) => found.some((one) => one.id === id)),
    tools: {},
  };
}

const NEARLY_EMPTY = 97;
/** Enough for an answer, not for a whole work. */
const LOW = 90;

const isTired = (
  { quota }: Pick<ProviderInfo, 'quota'>,
  now: number,
  limit = NEARLY_EMPTY,
): boolean =>
  [quota?.fiveHour, quota?.week].some(
    (window) =>
      window != null && window.used >= limit && (window.resetsAt === null || window.resetsAt > now),
  );

/** When an AI that has no quota left can work again. Null when nobody knows. */
export function quotaBack(
  { emptyUntil }: Pick<Conversation, 'emptyUntil'>,
  quota: Quota | null,
): number | null {
  if (emptyUntil !== undefined) return emptyUntil;
  const known = [quota?.fiveHour, quota?.week].filter((one) => one?.resetsAt != null);
  const empty = known.filter((one) => one && one.used >= NEARLY_EMPTY);
  // The numbers may be a little late: the short period is the one that runs out the most.
  const hours = (empty.length > 0 ? empty : known.slice(0, 1)).map((one) => one?.resetsAt ?? 0);
  return hours.length === 0 ? null : Math.max(...hours);
}

/** Who can go on with the work of an AI that has no quota left. */
export function takeover(
  fallbacks: ProviderId[],
  providers: ProviderInfo[],
  tired: ProviderId,
  now = Date.now(),
): ProviderId | undefined {
  const free = providers.filter((one) => one.id !== tired && canJoin(one, now));
  const order = [...fallbacks, ...free.map(({ id }) => id)];
  return order.find((id) => free.some((one) => one.id === id));
}

export interface Selection extends ModelChoice {
  /** Null when the default AI is always used. */
  task: Task | null;
  /** The AI that was wanted, when another one takes over. */
  insteadOf: ProviderId | null;
}

/** Chooses who does the work. Null when no AI is installed. */
export function selectModel(
  config: Config,
  providers: ProviderInfo[],
  text: string,
  now = Date.now(),
): Selection | null {
  const task = config.choice === 'auto' ? guessTask(text) : null;
  const find = (id: ProviderId): ProviderInfo | undefined =>
    providers.find((provider) => provider.id === id && provider.isFound);

  const painter = PAINTERS.find((id) => find(id));
  // Who makes the pictures may not be an AI: then the usual one asks for them.
  const picked = (one: Task): string | undefined =>
    (config.models as Partial<Record<Task, string>>)[one] ??
    (one === 'image' && painter ? toRef({ provider: painter, model: DEFAULT_MODEL }) : undefined);
  const best = task === null ? undefined : picked(task);
  const wanted = fromRef(best !== undefined && isAi(best) ? best : config.models.default);

  const first = find(wanted.provider);
  if (first && !isTired(first, now)) {
    const { models } = first;
    // A model that was retired must not block the work.
    const isKnown = models.length === 0 || models.some(({ id }) => id === wanted.model);
    // Another online model could cost more: the person must choose it.
    if (isKnown || first.id !== 'online')
      return { ...wanted, model: isKnown ? wanted.model : DEFAULT_MODEL, task, insteadOf: null };
  }
  const next = config.fallbacks
    .map(find)
    .find((provider) => provider && canWork(provider) && !isTired(provider, now));
  if (next) return { provider: next.id, model: DEFAULT_MODEL, task, insteadOf: wanted.provider };
  return first ? { ...wanted, task, insteadOf: null } : null;
}

/** The brands that may join a team without the person choosing them. */
export const canJoin = (provider: ProviderInfo, now: number): boolean =>
  provider.id !== 'online' && canWork(provider) && !isTired(provider, now);

/** Another brand has other blind spots: each one gets a part of the work. */
export function suggestTeam(
  config: Config,
  providers: ProviderInfo[],
  now = Date.now(),
): TeamPlan | null {
  const free = providers.filter((provider) => canJoin(provider, now));
  const isFree = (ref: string | undefined): ref is string =>
    ref !== undefined && isAi(ref) && free.some(({ id }) => id === fromRef(ref).provider);
  // The person chose this team, even with models that may cost money.
  const canCome = (ref: string | undefined): boolean =>
    (ref !== undefined && !isAi(ref)) ||
    isFree(ref) ||
    (ref !== undefined &&
      fromRef(ref).provider === 'online' &&
      providers.some(({ id, isFound }) => id === 'online' && isFound));
  if (config.team && canCome(config.team.lead)) {
    const { lead, ...others } = config.team;
    const kept = Object.entries(others).filter(([, ref]) => canCome(ref));
    return { lead, ...Object.fromEntries(kept) };
  }
  const first = free.find(({ id }) => id === 'claude') ?? free[0];
  if (!first) return null;
  const lead = isFree(config.models.default)
    ? config.models.default
    : toRef({ provider: first.id, model: DEFAULT_MODEL });
  const team: TeamPlan = { lead };
  const used = new Set([fromRef(lead).provider]);
  const members = ['code', 'review', 'quick'] as const;
  for (const task of members) {
    // The computer of the person is free, but slower: small tasks suit it best.
    const order: ProviderId[] =
      task === 'quick' ? ['local'] : ADVICE[task].order.filter((id) => id !== 'local');
    const next = order.find((id) => !used.has(id) && free.some((one) => one.id === id));
    if (next === undefined) continue;
    used.add(next);
    const models = free.find(({ id }) => id === next)?.models ?? [];
    const wanted = config.models[task];
    team[task] =
      wanted !== undefined && fromRef(wanted).provider === next
        ? wanted
        : toRef({ provider: next, model: findModel(next, models, ADVICE[task].strength) });
  }
  // It only works when a picture is needed.
  const painter = PAINTERS.find((id) => free.some((one) => one.id === id));
  const { image } = config.models;
  if (isFree(image)) team.image = image;
  else if (painter && (image === undefined || isAi(image)))
    team.image = toRef({ provider: painter, model: DEFAULT_MODEL });
  return team;
}

/** Who could do this work, when the person adds it to the team. Undefined when nobody can. */
export function suggestSeat(
  task: Task,
  config: Config,
  providers: ProviderInfo[],
  now = Date.now(),
): string | undefined {
  if (task === 'video' || task === 'sound') return config.models[task];
  const free = providers.filter((provider) => canJoin(provider, now));
  const wanted = (config.models as Partial<Record<Task, string>>)[task];
  if (wanted !== undefined && !isAi(wanted)) return wanted;
  if (wanted !== undefined && free.some(({ id }) => id === fromRef(wanted).provider)) return wanted;
  const { order, strength } = ADVICE[task];
  const found = order.flatMap((id) => free.filter((one) => one.id === id))[0];
  return found && toRef({ provider: found.id, model: findModel(found.id, found.models, strength) });
}

/** What is ready to make media, besides the AIs. */
export interface Means {
  providers: ProviderInfo[];
  tools: ToolInfo[];
  /** Those that need neither, and can work now. */
  direct: string[];
}

/** Whether it can work now, without anything more from the person. */
export function isReady(ref: string, { providers, tools, direct }: Means): boolean {
  if (isAi(ref))
    return providers.some(({ id, isFound }) => id === fromRef(ref).provider && isFound);
  if (isDirect(ref)) return ref === GEMINI_APP || direct.includes(ref);
  return tools.some(({ name, status }) => name === toolOf(ref) && status === 'ready');
}

/** Those who can make this now, the cheapest and simplest first. */
export function makersFor(
  task: MediaTask,
  { providers, tools, direct }: Means,
  now = Date.now(),
): string[] {
  const painters = PAINTERS.flatMap((id) =>
    providers.filter((one) => one.id === id && one.isFound),
  );
  const known = DIRECT.filter(({ makes }) => makes.includes(task)).map(({ ref }) => ref);
  return [
    ...(task === 'image' ? painters : [])
      .toSorted((a, b) => Number(isTired(a, now)) - Number(isTired(b, now)))
      .map(({ id }) => toRef({ provider: id, model: DEFAULT_MODEL })),
    ...known.filter((ref) => direct.includes(ref)),
    ...tools
      .filter((one) => one.status === 'ready' && canMake(task, one))
      .map(({ name }) => toolRef(name)),
    // It needs a hand of the person: only when nothing else can.
    ...known.filter((ref) => ref.startsWith('app/')),
  ];
}

/** One proposal for each brand that is ready, the most suitable first. */
export function candidatesFor(seat: 'lead' | Task, means: Means, now = Date.now()): string[] {
  if (isMedia(seat)) return makersFor(seat, means, now);
  const { order, strength } = ADVICE[seat === 'lead' ? 'default' : seat];
  return order.flatMap((id) => {
    const found = means.providers.find((one) => one.id === id && canJoin(one, now));
    return found ? [toRef({ provider: id, model: findModel(id, found.models, strength) })] : [];
  });
}

/** The brand that a seat uses, even when it is not an agent. */
export function brandOfRef(ref: string): ProviderId | undefined {
  if (isAi(ref)) return fromRef(ref).provider;
  if (ref === OWN_CARD) return 'local';
  return isDirect(ref) ? 'gemini' : undefined;
}

/** A model that was retired must not block the work. */
function stillThere(ref: string, providers: ProviderInfo[]): string {
  if (!isAi(ref)) return ref;
  const { provider, model } = fromRef(ref);
  const models = providers.find(({ id }) => id === provider)?.models ?? [];
  const isKnown = models.length === 0 || models.some(({ id }) => id === model);
  return isKnown ? ref : toRef({ provider, model: DEFAULT_MODEL });
}

/** Those who can do this work now: the usual one, then the most suitable. */
function ableFor(task: Task, config: Config, means: Means, now: number): string[] {
  const wanted = suggestSeat(task, config, means.providers, now);
  const usual = wanted === undefined ? undefined : stillThere(wanted, means.providers);
  const isLow = (ref: string): boolean =>
    isAi(ref) &&
    means.providers.some(
      ({ id, quota }) => id === fromRef(ref).provider && isTired({ quota }, now, LOW),
    );
  return [...new Set([...(usual === undefined ? [] : [usual]), ...candidatesFor(task, means, now)])]
    .filter((ref) => isReady(ref, means))
    .toSorted((a, b) => Number(isLow(a)) - Number(isLow(b)));
}

/** Who takes a seat first. When nobody is ready, the choice of the person stays. */
export const seatFor = (
  task: Task,
  config: Config,
  means: Means,
  now = Date.now(),
): string | undefined =>
  ableFor(task, config, means, now)[0] ?? suggestSeat(task, config, means.providers, now);

/** What each brand is asked for first with these settings. */
export const talentsOf = (id: ProviderId, config: Config, means: Means, now = Date.now()): Task[] =>
  TASKS.filter((task) => {
    const ref = seatFor(task, config, means, now);
    return ref !== undefined && brandOfRef(ref) === id;
  });

/** Who Auto calls for a request. */
export interface AutoTeam {
  team: TeamPlan;
  /** What the lead does itself, because it is the best at it too. */
  own: Task[];
  /** Nobody here can do it yet. */
  missing: Task[];
}

const RANKS: (Strength | 'top' | undefined)[] = ['light', 'medium', 'strong', 'top'];
const rankOf = (ref: string): number => {
  const { provider, model } = fromRef(ref);
  return RANKS.indexOf(strengthOf(provider, model));
};

/**
 * Gives each part of a request to the best AI for it, without asking any of them.
 * The one that does the main part leads: nobody only passes the work on.
 */
export function teamFor(
  tasks: Task[],
  config: Config,
  means: Means,
  now = Date.now(),
): AutoTeam | null {
  const usual = selectModel({ ...config, choice: 'default' }, means.providers, '', now);
  if (!usual) return null;
  const main = tasks.find((task) => !isMedia(task));
  const [first] = main === undefined ? [] : ableFor(main, config, means, now).filter(isAi);
  let lead = first ?? toRef({ provider: usual.provider, model: usual.model });
  const brand = fromRef(lead).provider;

  const others: Partial<Record<Task, string>> = {};
  const own: Task[] = [];
  const missing: Task[] = [];
  for (const task of tasks) {
    const able = ableFor(task, config, means, now);
    if (task === 'review' && main !== task) {
      // Another brand has other blind spots. Alone, an AI already reads itself again.
      const maker = main === undefined ? brand : brandOfRef(others[main] ?? lead);
      const other = able.find((ref) => brandOfRef(ref) !== maker);
      if (other !== undefined) others.review = other;
      continue;
    }
    const [best] = able;
    if (best === undefined) missing.push(task);
    else if (isMedia(task) || brandOfRef(best) !== brand) others[task] = best;
    else {
      own.push(task);
      // The hardest part decides which model leads.
      if (rankOf(best) > rankOf(lead)) lead = best;
    }
  }
  return { team: { lead, ...others }, own, missing };
}

/** The team that works in a conversation, as the person would choose it. */
export function planOf({ provider, model, effort, team, makers }: Conversation): TeamPlan {
  const seats = (team ?? [])
    .filter(({ isHelper, isFormer }) => !isHelper && !isFormer)
    .map((one): [Task, string] => [
      one.task,
      one.tool === undefined ? toRef(one) : toolRef(one.tool),
    ]);
  return {
    lead: toRef({ provider, model, ...(effort === 'auto' ? {} : { effort }) }),
    ...makers,
    ...Object.fromEntries(seats),
  };
}

/** The AI that uses a tool for the team: a light model of the lead is enough. */
export function driverOf(lead: string, providers: ProviderInfo[]): ModelChoice {
  const { provider, model } = fromRef(lead);
  if (provider === 'local' || provider === 'online') return { provider, model };
  const models = providers.find(({ id }) => id === provider)?.models ?? [];
  return { provider, model: findModel(provider, models, 'light') };
}

/** Those who can start now. A tool that is not connected leaves its seat empty. */
export const teammatesOf = (
  team: TeamPlan,
  providers: ProviderInfo[],
  tools: ToolInfo[],
): Teammate[] =>
  TASKS.flatMap((task): Teammate[] => {
    const ref = team[task];
    if (ref === undefined || isDirect(ref)) return [];
    const tool = toolOf(ref);
    if (tool === undefined) return [{ task, ...fromRef(ref) }];
    const isReady = tools.some(({ name, status }) => name === tool && status === 'ready');
    const { provider, model } = driverOf(team.lead, providers);
    return isReady ? [{ task, provider, model, tool }] : [];
  });

/** Those who make media without being an agent. */
export const makersOf = (team: TeamPlan): Partial<Record<MediaTask, string>> =>
  Object.fromEntries(
    MEDIA.flatMap((task) => {
      const ref = team[task];
      return ref !== undefined && isDirect(ref) ? [[task, ref]] : [];
    }),
  );

/**
 * With Auto, who works for the next message of a conversation. Null when nothing changes: few
 * words, like "yes, go on", stay with those who are there. Nobody leaves: they may be useful later.
 */
export function nextTeam(
  conversation: Conversation,
  tasks: Task[],
  config: Config,
  means: Means,
  now = Date.now(),
): AutoTeam | null {
  const lead = means.providers.find(({ id }) => id === conversation.provider);
  const isThere = lead !== undefined && canJoin(lead, now);
  if (tasks.length === 0 && isThere) return null;
  const auto = teamFor(tasks, config, means, now);
  if (!auto) return null;
  const { lead: _, ...mates } = planOf(conversation);
  const kept = Object.entries(mates).filter(([task]) => !auto.own.includes(task as Task));
  return { ...auto, team: { ...Object.fromEntries(kept), ...auto.team } };
}
