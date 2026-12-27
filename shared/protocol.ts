import { z } from 'zod';
import type { Config } from './config.ts';
import type { When } from './schedule.ts';
import type { MediaTask } from './services.ts';

/** What an agent is doing right now. It decides the outfit of the character. */
export type Role = 'plan' | 'code' | 'design' | 'search' | 'test' | 'review' | 'tool';

/** The kinds of work that may each have their own AI. */
export const TASKS = [
  'plan',
  'code',
  'design',
  'write',
  'image',
  'video',
  'sound',
  '3d',
  'search',
  'test',
  'review',
  'quick',
] as const;
export type Task = (typeof TASKS)[number];

/** Somebody with one job keeps the same outfit, whatever it does for it. */
export const JOB_ROLE: Record<Task, Role> = {
  plan: 'plan',
  code: 'code',
  design: 'design',
  write: 'review',
  image: 'design',
  video: 'tool',
  sound: 'tool',
  '3d': 'design',
  search: 'search',
  test: 'test',
  review: 'review',
  quick: 'code',
};

export type AgentStatus =
  'idle' | 'working' | 'waiting' | 'paused' | 'done' | 'failed' | 'sleeping';

export type ActivityKind =
  | 'think'
  | 'write'
  | 'edit'
  | 'run'
  | 'read'
  | 'search'
  | 'web'
  | 'plan'
  | 'agent'
  | 'tool'
  | 'setup'
  | 'load'
  | 'compact'
  | 'text';

export interface Line {
  mark: ' ' | '+' | '-';
  text: string;
}

/** Its number in each version. Without any, it stands for the lines that are left out. */
export interface DiffLine extends Line {
  old?: number;
  new?: number;
}

export interface FileChange {
  /** From the project folder, with "/". */
  path: string;
  kind: 'added' | 'changed' | 'removed';
}

export interface FileDiff extends FileChange {
  /** Its former content was kept. */
  canRestore: boolean;
  /** An image or a program has no lines to show. */
  isText: boolean;
  added: number;
  removed: number;
  lines: DiffLine[];
}

/** A conversation, or one of its messages, that has the words that the person looks for. */
export interface Found {
  conversationId: string;
  title: string;
  /** Null when the title has them. */
  messageId: string | null;
  /** The words around, on one line. */
  text: string;
  at: number;
}

/** Something to look at or listen to, kept by Deskterity under this file name. */
export interface Media {
  file: string;
  kind: 'image' | 'video' | 'audio' | 'model';
}

/** A file that the person gave with a message. Deskterity keeps a copy. */
export interface Attachment {
  id: string;
  name: string;
  /** In bytes. */
  size: number;
}
export const MAX_ATTACHMENTS = 10;

/** One real action of an agent: a file written, a command run, a search… */
export interface Activity {
  id: string;
  at: number;
  kind: ActivityKind;
  title: string;
  /** What it is for, in the words of the agent. */
  note?: string;
  lines: Line[];
  media?: Media[];
  /** When it was over. */
  endedAt?: number;
  state: 'running' | 'ok' | 'error';
}

export interface Agent {
  id: string;
  parentId: string | null;
  /** In a team, the brand of this agent when it is not the one of the lead. */
  provider?: ProviderId;
  /** What a teammate is there for. */
  job?: Task;
  /** The tool that this teammate works with: it is known by its name. */
  tool?: string;
  /** Model id reported by the provider, or null until it is known. */
  model: string | null;
  role: Role;
  task: string;
  status: AgentStatus;
  activities: Activity[];
}

/** Somebody who is there for a request. */
export interface Crewmate {
  seat: 'lead' | Task;
  /** As the configuration writes it. */
  who: string;
  /** What the lead does itself, when Auto read it in the request. */
  own?: Task[];
  /** What it was asked to do, in a few words each time. */
  asked?: string[];
  /** Called by the lead for this request only. */
  isGuest?: true;
}

export interface ChatMessage {
  id: string;
  /** A note only marks that the AI made a summary of what is above. */
  from: 'user' | 'agent' | 'error' | 'note';
  text: string;
  /** What the agents made, kept in the chat once the screens move on. */
  media?: Media[];
  /** What the person gave with it. */
  files?: Attachment[];
  /** In a team, the brand of the author when it is not the one of the lead. */
  provider?: ProviderId;
  /** The brand of the lead who said it, once another one leads. */
  by?: ProviderId;
  /** Said directly to this teammate, or by it, without the lead. */
  teammate?: Task;
  /** Who works for this request of the person, once there is something to tell. */
  crew?: Crewmate[];
  /** Auto chose them. */
  isAuto?: true;
  /** Deskterity wrote it, so that the work goes on. */
  isOwn?: true;
  /** The files that this request changed, once the work is over. */
  changes?: FileChange[];
  /** The files are as they were before it: the person went back to before this message. */
  undoneBy?: string;
  model: string | null;
  at: number;
}

export interface QuestionItem {
  question: string;
  header: string;
  multiSelect: boolean;
  /** A key: hidden while it is typed, and never given to the AI. */
  isSecret?: boolean;
  options: { label: string; description: string }[];
}

/** Something that the person makes in the Gemini app, for an agent. */
export interface Errand {
  task: MediaTask;
  /** The words to give to the app. */
  prompt: string;
  /** Where the result goes in the project. */
  file: string;
  /** Pictures to add to the request. */
  images: string[];
}

/** The agent is stopped until the person answers. */
export type Pending =
  | ({ id: string; agentId: string; type: 'errand' } & Errand)
  | { id: string; agentId: string; type: 'question'; items: QuestionItem[] }
  | {
      id: string;
      agentId: string;
      type: 'permission';
      kind: ActivityKind;
      title: string;
      note?: string;
      lines: Line[];
      /** What it costs with a key, in US dollars. */
      price?: number;
      /** It starts an app, to show it to the person. */
      isApp?: true;
      /** Deskterity checked it: the command only looks at the project. */
      isReading?: true;
      /** The file is already there: it will be lost. */
      replaces?: true;
      /** The programs of the project start for the first time: the next ones will not be asked. */
      isFirst?: true;
      canRemember: boolean;
    };

/** What an AI may judge by itself: never money, nor the settings of Deskterity. */
export const canJudge = ({ kind, price }: Extract<Pending, { type: 'permission' }>): boolean =>
  price === undefined && kind !== 'setup';

/** The settings, the tools and the keys only change in front of the computer. */
export const isForComputer = (pending: Pending): boolean =>
  pending.type === 'permission'
    ? pending.kind === 'setup'
    : pending.type === 'question' && pending.items.some(({ isSecret }) => isSecret === true);

export const PROVIDER_IDS = ['claude', 'codex', 'gemini', 'local', 'online'] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export interface ModelInfo {
  id: string;
  name: string;
  /** It cannot use tools: it answers, but cannot touch the files. */
  onlyTalks?: true;
  /** A newer version of it exists. */
  isOlder?: true;
  /** The levels of effort that it accepts, the lightest first. Absent when nobody knows. */
  efforts?: Level[];
}

/** A model advised for this computer. */
export interface Suggestion {
  model: string;
  /** To download, in GB. */
  size: number;
  /** Without a graphics card, answers take much longer. */
  isSlow: boolean;
}

/** An open model that can be added. */
export interface Offer {
  model: string;
  name: string;
  maker: string;
  /** To download, in GB. */
  size: number;
  isSlow: boolean;
}

/** What is there, and what is missing, to run an AI on this computer. */
export interface LocalState {
  /** The programs that answer, like Ollama. */
  servers: string[];
  /** Models that cannot answer in words, like those that only sort texts. */
  ignored: number;
  suggestion: Suggestion | null;
  /** Everything else that this computer can run. */
  offers: Offer[];
  download: { model: string; percent: number; problem: string | null } | null;
}

/** The large open models, that run at Ollama with an account of the person. */
export interface OnlineState {
  hasServer: boolean;
  offers: Omit<Offer, 'size' | 'isSlow'>[];
  /** Where the person signs in, when a model was added without an account. */
  signInUrl: string | null;
}

/** The AIs whose program can keep several accounts apart. Google only keeps one by computer. */
export const SEVERAL = ['claude', 'codex'] as const satisfies ProviderId[];
export type Several = (typeof SEVERAL)[number];
export const hasSeveral = (id: ProviderId): id is Several =>
  (SEVERAL as readonly ProviderId[]).includes(id);

/** The account that the program of an AI had without Deskterity. */
export const MAIN_ACCOUNT = 'main';
/** More than anybody has. */
export const MAX_ACCOUNTS = 8;

/** What an AI offers depends on the account that it works with. */
interface Ability {
  /** It can work now. */
  isFound: boolean;
  models: ModelInfo[];
  /** The name of the model that the program takes by itself, when it tells. */
  usual?: string;
  quota: Quota | null;
  /** The subscription, as the program names it. */
  plan?: string;
  /** How the person pays, once the program tells. */
  billing?: Billing;
}

/** One of the accounts of the person for the same AI. */
export interface Account extends Ability {
  id: string;
  /** Empty for the main one, until the person names it. */
  name: string;
  /** Somebody is signed in. Null while the program is asked. */
  isIn: boolean | null;
  /** To tell the accounts apart. It never leaves the computer. */
  email?: string;
  /** What the person pays for it each month, in US dollars. */
  price?: number;
}

/** The account that a conversation uses for each AI. The main one is not written. */
export type AccountChoice = Partial<Record<Several, string>>;

/** An AI program installed on this computer, or not. With several accounts, as its usual one. */
export interface ProviderInfo extends Ability {
  id: ProviderId;
  /** The main one first. Only for the AIs that can have several. */
  accounts?: Account[];
  /** The one of new conversations, unless the AI is seen by another one. */
  account?: string;
  /** Only for the AIs of this computer. */
  local?: LocalState & { hasEngine: boolean };
  /** Its program is here, but nobody is signed in. Only for an AI without a list of accounts. */
  isOut?: boolean;
  /** The official command that installs it, for this computer. */
  installs?: string;
  /** Only for the open models that are too large for a computer. */
  online?: OnlineState & { hasEngine: boolean };
}

export const accountIn = (chosen: AccountChoice | undefined, id: ProviderId): string =>
  (hasSeveral(id) ? chosen?.[id] : undefined) ?? MAIN_ACCOUNT;

/** An AI as one of its accounts sees it. An account that is gone leaves it as usual. */
export function seenBy(info: ProviderInfo, account: string): ProviderInfo {
  const own = info.accounts?.find(({ id }) => id === account);
  if (!own || account === info.account) return info;
  // It tells which one it shows: seen again by another one, it is not taken for the usual one.
  const { id, accounts = [] } = info;
  return { id, accounts, account, ...abilityOf(own) };
}

export const abilityOf = ({ isFound, models, usual, quota, plan, billing }: Ability): Ability => ({
  isFound,
  models,
  quota,
  ...(usual === undefined ? {} : { usual }),
  ...(plan === undefined ? {} : { plan }),
  ...(billing === undefined ? {} : { billing }),
});

/** Every AI, with the accounts of a conversation. */
export const seenIn = (infos: ProviderInfo[], chosen: AccountChoice | undefined): ProviderInfo[] =>
  infos.map((info) => seenBy(info, accountIn(chosen, info.id)));

/** Leaves the choice of the model to the program itself. */
export const DEFAULT_MODEL = 'default';

/** What an agent may do before asking. Each program has these modes of its own. */
/** How the AIs answer. Every style is structured. */
export const ANSWERS = ['balanced', 'short', 'detailed', 'steps'] as const;
export type Answers = (typeof ANSWERS)[number];

export const APPROVALS = ['auto', 'edits', 'ask', 'plan', 'all'] as const;
export type Approvals = (typeof APPROVALS)[number];

/** How long an agent thinks. "auto" leaves it to the program. */
export const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const;
export type Level = (typeof LEVELS)[number];
export const EFFORTS = ['auto', ...LEVELS] as const;
export type Effort = (typeof EFFORTS)[number];

/** Keeps the known levels, in order. */
export const toLevels = (names: string[]): Level[] =>
  LEVELS.filter((level) => names.includes(level));

const COMMON: Level[] = ['low', 'medium', 'high'];

/** The levels of a model. For a model chosen by the program, those that all its models share. */
export function levelsOf(models: ModelInfo[], id: string): Level[] {
  const model = models.find((one) => one.id === id);
  if (model) return model.efforts ?? COMMON;
  const newest = models.filter(({ isOlder }) => !isOlder);
  const all = newest.map(({ efforts }) => efforts ?? COMMON).filter(({ length }) => length > 0);
  if (all.length === 0) return models.length === 0 ? COMMON : [];
  return LEVELS.filter((level) => all.every((levels) => levels.includes(level)));
}

/** The level that a model can really do: the wanted one, or the closest below. */
export function effortFor(wanted: Effort, levels: Level[]): Effort {
  if (wanted === 'auto') return wanted;
  const rank = LEVELS.indexOf(wanted);
  return levels.findLast((level) => LEVELS.indexOf(level) <= rank) ?? levels[0] ?? 'auto';
}

/** The configuration file, or why it could not be used. */
export interface ConfigState {
  file: string;
  yaml: string;
  /** Null on the first start, or when the file has a problem. */
  config: Config | null;
  problem: string | null;
}

export type ToolStatus = 'off' | 'connecting' | 'ready' | 'login' | 'failed';

/** A tool as the page shows it, without its keys. */
export interface ToolInfo {
  name: string;
  /** The address or the command. */
  target: string;
  status: ToolStatus;
  /** What it can do. */
  tools: string[];
  problem: string | null;
  loginUrl: string | null;
}

/** A web page that the agents make, shown live. */
export interface Preview {
  /** The agent that changed it last. */
  agentId: string;
  page: string;
  pages: string[];
  /** The pages that ask for something on the internet. */
  needsInternet: string[];
  /** Changes with the files. */
  version: string;
  /** The secret local address of the project, without and with internet. */
  host: string;
  onlineHost: string;
}

/** A subscription, or a key that is paid by use. */
export type Billing = 'subscription' | 'api';

/** What an AI read and wrote, in tokens. What it reads again from its cache is apart. */
export interface Tokens {
  input: number;
  cached: number;
  output: number;
}

/** The work of one model. The cost is null when nobody knows its price. */
export interface ModelSpent extends Tokens {
  model: string;
  cost: number | null;
}

/** What the last month of work is worth at the public prices, on this computer. */
export interface Spent {
  provider: ProviderId;
  /** For the AIs that can have several accounts. */
  account?: string;
  /** Since each quota began, in US dollars. Null when it is not running, or not known. */
  fiveHour: number | null;
  week: number | null;
  /** The dearest model first. */
  month: ModelSpent[];
}

export interface Usage extends Tokens {
  /** The part of the cost that was made with a key, in US dollars. */
  paid: number;
  /** By the name of the model. Older conversations only have the sums. */
  models?: Record<string, Omit<ModelSpent, 'model'>>;
  /** The part of the five hour quota that this work took, in percent of the whole quota. */
  energy?: number;
  billing?: Billing;
}

/** An AI that the lead can call. */
export interface Member {
  task: Task;
  provider: ProviderId;
  model: string;
  /** The only tool that it uses, and that the others leave to it. */
  tool?: string;
  /** Its own level, instead of the one of the conversation. */
  effort?: Level;
  /** Only called to make media: the lead does not manage it. */
  isHelper?: true;
  /** Another one took its place. Only what it used is kept. */
  isFormer?: true;
  /** It led the conversation before another AI: it can take it back with what it remembers. */
  wasLead?: true;
  /** The messages that were there when it left. */
  heard?: number;
  /** The one that keeps its memory, when it is not the main one. */
  account?: string;
  sessionId: string | null;
  cost: number | null;
  usage?: Usage;
}

/** Who works with the lead. */
export type Teammate = Pick<Member, 'task' | 'provider' | 'model' | 'tool' | 'effort'>;

/** What the person changes in an open conversation. */
export interface Choice {
  provider?: ProviderId;
  model?: string;
  effort?: Effort;
  approvals?: Approvals;
  /** Deskterity chooses who works for each message. */
  isAuto?: boolean;
  staff?: { team: Teammate[]; makers: Partial<Record<MediaTask, string>> };
  /** All of them: the main one where there is nothing. */
  accounts?: AccountChoice;
}

/** How much of the conversation the AI keeps in mind, in tokens. */
export interface Context {
  used: number;
  size: number;
}

/** What a copy holds, that its project does not have yet. */
export interface Waiting {
  files: number;
  versions: number;
}

/** Whether a project can be copied, for a conversation that works apart. */
export type CopyCheck =
  /** How many changes the copy would not have, since no version has them. */
  { kind: 'ready'; unsaved: number } | { kind: 'no-versions' } | { kind: 'no-git' };

/** When a new conversation works in a copy of its project, unless the person chose. */
export const COPYING = ['busy', 'always', 'never'] as const;
export type Copying = (typeof COPYING)[number];

export interface Conversation {
  id: string;
  provider: ProviderId;
  title: string;
  /** Where the agents work: the project, or a copy of it. */
  folder: string;
  /** It works in a copy, on a branch of its own. */
  apart?: { project: string; branch: string; waiting?: Waiting };
  model: string;
  approvals: Approvals;
  effort: Effort;
  createdAt: number;
  updatedAt: number;
  sessionId: string | null;
  /** It left by itself. The person looked at it since it ended, or not. */
  scheduled?: { id: string; isSeen?: true };
  /** It began in another app. What that app keeps is never changed: the work goes on in a copy. */
  origin?: { sessionId: string; app: string };
  /** The title last given to the app of the AI, which lists the conversation too. */
  named?: string;
  /** Estimate in US dollars, when the provider gives one. Not an invoice. */
  cost: number | null;
  usage?: Usage;
  messages: ChatMessage[];
  /** How many messages were ever there, once the person went back: names are only given once. */
  said?: number;
  agents: Agent[];
  pending: Pending[];
  /** The teammates of the lead, when several AIs work together. */
  team?: Member[];
  /** Who makes media here, when it is not the choice of the settings. */
  makers?: Partial<Record<MediaTask, string>>;
  /** Written when it begins: it keeps them when the usual account changes. */
  accounts?: AccountChoice;
  preview?: Preview;
  app?: RunningApp;
  /** Unknown before the first answer, and right after a summary. */
  context?: Context;
  /** Deskterity chooses who works for each message. */
  isAuto?: true;
  /** Only what the list needs: the page asks for the rest when the person opens it. */
  isBrief?: true;
  /** The person let the programs of the project start: they may do all that the person can. */
  isTrusted?: true;
  /** It stays at the top of its project. */
  isPinned?: true;
  /** Put away: it is no longer in the list, but nothing is lost. */
  isArchived?: true;
  /** The quota ran out: when it comes back, as the AI said it. */
  emptyUntil?: number;
  /** When the work goes on by itself, because the person asked for it. */
  wakesAt?: number;
  /** How many times it did since the person last wrote. */
  wakes?: number;
  /** Deskterity stopped in the middle of the work, which did not go on since. */
  isCut?: true;
  /** Chosen while the agents work: it applies with the next message. */
  next?: Choice;
  /** What changed since the AI last listened: it is told with the next message. */
  untold?: Untold[];
}

/** The project of a conversation, wherever its agents work. */
export const projectOf = ({ apart, folder }: Pick<Conversation, 'apart' | 'folder'>): string =>
  apart?.project ?? folder;

/** `heard` is the number of messages that the AI already knows. */
export type Untold =
  | { kind: 'lead'; from: ProviderId; heard: number }
  /** It left its copy. Without a branch, what was only there is lost. */
  | { kind: 'home'; branch: string | null }
  | { kind: 'folder'; from: string }
  | { kind: 'team' }
  | { kind: 'files' }
  /** The same, with Git. */
  | { kind: 'versions' }
  /** The person went back to a former message. */
  | { kind: 'again' }
  /** The person prefers that it only reads the last messages. */
  | { kind: 'short' };

/** A conversation that another app keeps on this computer. */
export interface OldConversation {
  id: string;
  provider: ProviderId;
  title: string;
  folder: string;
  /** The app where it began. */
  app: string;
  at: number;
  /** It changed a moment ago: it may still go on over there. */
  isFresh: boolean;
  /** The name of its project here. Null when no agent can work where it began. */
  project: string | null;
  isArchived?: true;
}

/** An app of the project that must run to be seen, shown live. */
export interface RunningApp {
  /** The agent that started it. */
  agentId: string;
  command: string;
  /** From the project folder. Empty for the project itself. */
  folder: string;
  /** Where it should answer, when the agent said it. */
  port?: number | undefined;
  status: 'starting' | 'running' | 'stopped' | 'failed';
  /** Its last words, when it failed. */
  output: string;
  /** Changes when it must be shown again. */
  version: number;
  /** The secret local address of the app. */
  host: string;
}

/** The team that an AI proposes, and why. */
export interface Advice {
  by: ProviderId;
  team: NonNullable<Config['team']>;
  reasons: Partial<Record<'lead' | Task, string>>;
  summary: string;
}

export interface QuotaWindow {
  used: number;
  resetsAt: number | null;
}

export interface Quota {
  fiveHour: QuotaWindow | null;
  week: QuotaWindow | null;
}

export type PlaceKind = 'desktop' | 'documents' | 'downloads' | 'drive';

export interface FolderListing {
  path: string;
  parent: string | null;
  folders: string[];
  /** Where people usually keep their files. */
  places: { kind: PlaceKind; path: string }[];
  /** A whole disk or a whole account: too much to hand to an agent. */
  isTooWide: boolean;
}

/** A name for the person, a folder for the agents. */
export interface Project {
  name: string;
  folder: string;
  /** What the person wants from every AI that works there. */
  wishes?: string;
}

export const MAX_WISHES = 4000;

/** Where the person looks at the files: beside their neighbours, or in their editor. */
export const EDITORS = ['folder', 'vscode', 'cursor', 'windsurf', 'zed'] as const;
export type Editor = (typeof EDITORS)[number];

/** What happens when a quota runs out in the middle of the work. */
export const WHEN_EMPTY = ['ask', 'wait', 'relay'] as const;
export type WhenEmpty = (typeof WHEN_EMPTY)[number];

const id = z.string().min(1).max(100);
const messageId = id;
const folder = z.string().min(1).max(1000);
const name = z.string().trim().min(1).max(100);

/** The AIs that help the first one. */
const teammates = z
  .array(
    z.strictObject({
      task: z.enum(TASKS),
      provider: z.enum(PROVIDER_IDS),
      model: z.string().min(1).max(100),
      tool: z.string().min(1).max(40).optional(),
      effort: z.enum(LEVELS).optional(),
    }),
  )
  .max(TASKS.length);
/** Who makes media without being an agent. */
const makers = z.partialRecord(z.enum(['image', 'video', 'sound']), z.string().max(60));

/** What was given with a message, sent before it. */
const files = z.array(z.uuid()).max(MAX_ATTACHMENTS).optional();

const modelName = z
  .string()
  .max(100)
  .regex(/^[\w.-][\w./:-]*$/);

const words = z.string().trim().min(1).max(100_000);

const accountId = z.string().min(1).max(40);
const accountName = z.string().trim().min(1).max(40);
const accounts = z.partialRecord(z.enum(SEVERAL), accountId);
/** The accounts of the AIs. They only change in front of the computer. */
const accountMessages = [
  /** Makes a place for one more, and starts the program of the AI to sign in there. */
  z.strictObject({
    type: z.literal('account-add'),
    provider: z.enum(SEVERAL),
    name: accountName,
  }),
  z.strictObject({
    type: z.literal('account-sign-in'),
    provider: z.enum(SEVERAL),
    account: accountId,
  }),
  z.strictObject({
    type: z.literal('account-edit'),
    provider: z.enum(SEVERAL),
    account: accountId,
    name: accountName.optional(),
    price: z.number().min(0).max(10_000).optional(),
  }),
  /** New conversations take this one. */
  z.strictObject({
    type: z.literal('account-use'),
    provider: z.enum(SEVERAL),
    account: accountId,
  }),
  z.strictObject({
    type: z.literal('account-remove'),
    provider: z.enum(SEVERAL),
    account: accountId,
  }),
] as const;
export type AccountMessage = z.infer<(typeof accountMessages)[number]>;

/** The AIs whose maker gives one command to install them. */
export const INSTALLABLE = ['claude', 'codex', 'gemini'] as const;
export type Installable = (typeof INSTALLABLE)[number];
/** The first steps with an AI: its program, then the account of the person. */
const setUpMessage = z.strictObject({
  type: z.literal('set-up'),
  provider: z.enum(INSTALLABLE),
  step: z.enum(['install', 'sign-in']),
});
export type SetUpMessage = z.infer<typeof setUpMessage>;

/** What starts a conversation, now or later. */
export const requestSchema = z.strictObject({
  /** A known project, or the name of a new one, that may be left empty. */
  project: z.union([z.strictObject({ folder }), z.strictObject({ name: z.string().max(100) })]),
  provider: z.enum(PROVIDER_IDS),
  model: z.string().min(1).max(100),
  approvals: z.enum(APPROVALS),
  effort: z.enum(EFFORTS),
  text: words,
  files,
  team: teammates.optional(),
  makers: makers.optional(),
  /** What Auto read in the request, when it chose who works. */
  auto: z.array(z.enum(TASKS)).max(TASKS.length).optional(),
  /** In a copy of the project, or not. The settings decide when nobody chose. */
  isApart: z.boolean().optional(),
  /** Only what the person chose: the usual account of each AI does the rest. */
  accounts: accounts.optional(),
});
export type Request = z.infer<typeof requestSchema>;

export const whenSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('once'), at: z.number().int().positive().max(8.64e15) }),
  z.strictObject({
    kind: z.literal('days'),
    days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    hour: z.number().int().min(0).max(23),
    minute: z.number().int().min(0).max(59),
  }),
  z.strictObject({ kind: z.literal('hours'), every: z.number().int().min(1).max(168) }),
]) satisfies z.ZodType<When>;

/** A request that leaves by itself. */
export interface Scheduled {
  id: string;
  request: Request;
  when: When;
  /** Null when it is paused, or over. */
  next: number | null;
  /** The computer was off for too long: it did not leave. */
  missed?: number;
  last?: { at: number; conversationId: string | null; problem?: ErrorCode };
}

/** By the Wi-Fi of the house, or from anywhere by the Tailscale account of the person. */
export const PLACES = ['home', 'anywhere'] as const;
export type Place = (typeof PLACES)[number];

/** Enough for anybody, and each one is a program at work. */
export const MAX_TERMINALS = 12;
/** A longer text goes in several messages. */
export const MAX_TYPED = 60_000;
const columns = z.int().min(2).max(500);
const rows = z.int().min(1).max(200);
const terminalId = z.uuid();
const terminalMessages = [
  z.strictObject({
    type: z.literal('terminal-open'),
    folder: z.string().min(1).max(1000),
    /** One of the shells. The usual one without it. */
    shell: z.string().max(40).optional(),
    columns,
    rows,
  }),
  /** The page shows this one: it needs all that was written there. */
  z.strictObject({ type: z.literal('terminal-see'), terminalId }),
  /** It has drawn what it received: the rest can come. */
  z.strictObject({ type: z.literal('terminal-read'), terminalId }),
  z.strictObject({
    type: z.literal('terminal-write'),
    terminalId,
    text: z.string().max(MAX_TYPED),
  }),
  z.strictObject({ type: z.literal('terminal-size'), terminalId, columns, rows }),
  z.strictObject({ type: z.literal('terminal-close'), terminalId }),
] as const;
export type TerminalMessage = z.infer<(typeof terminalMessages)[number]>;

export interface Shell {
  id: string;
  name: string;
}
/** A console that the person uses by themselves. */
export interface TerminalInfo {
  id: string;
  folder: string;
  /** Tells those of one folder apart. It never changes. */
  number: number;
  /** The name of its shell. */
  shell: string;
  /** A program runs there. */
  isBusy: boolean;
  /** The program of an AI signs in there. It is shown with its account. */
  signIn?: { provider: Several; account: string };
  /** An AI is installed there, or signs in for the first time. It stays readable once it is over. */
  setUp?: Pick<SetUpMessage, 'provider' | 'step'> & { hasWorked?: boolean };
}
export interface TerminalsState {
  /** The first one is the usual one. */
  shells: Shell[];
  list: TerminalInfo[];
}

/** More changes than this at once are not something that a person reads. */
export const MAX_GIT_FILES = 3000;
export const MAX_GIT_TEXT = 5000;
const gitFolder = z.string().min(1).max(1000);
const gitPath = z.string().min(1).max(2000);
const gitPaths = z.array(gitPath).min(1).max(MAX_GIT_FILES);
const gitVersion = z.string().regex(/^[0-9a-f]{40,64}$/);
/** What the person may do with the versions of a project. */
const gitActions = [
  /** Starts to keep versions of a folder. */
  z.strictObject({ type: z.literal('git-start'), folder: gitFolder }),
  z.strictObject({
    type: z.literal('git-save'),
    folder: gitFolder,
    paths: z.array(gitPath).max(MAX_GIT_FILES),
    text: z.string().trim().min(1).max(MAX_GIT_TEXT),
  }),
  /** Puts files back as in the last version. They are kept aside. */
  z.strictObject({ type: z.literal('git-discard'), folder: gitFolder, paths: gitPaths }),
  z.strictObject({ type: z.literal('git-bring-back'), folder: gitFolder }),
  z.strictObject({ type: z.literal('git-send'), folder: gitFolder }),
  z.strictObject({ type: z.literal('git-receive'), folder: gitFolder }),
  z.strictObject({
    type: z.literal('git-branch'),
    folder: gitFolder,
    name: z.string().trim().min(1).max(200),
    isNew: z.boolean(),
  }),
  /** Brings the work of this branch into the main one. */
  z.strictObject({ type: z.literal('git-join'), folder: gitFolder }),
  /** The files become as in this version again. Nothing is saved by itself. */
  z.strictObject({ type: z.literal('git-return'), folder: gitFolder, version: gitVersion }),
  /** The last version is no longer one. The files stay as they are. */
  z.strictObject({ type: z.literal('git-undo'), folder: gitFolder, version: gitVersion }),
  /** Where the versions are sent. */
  z.strictObject({
    type: z.literal('git-connect'),
    folder: gitFolder,
    address: z.string().trim().min(1).max(500),
  }),
  z.strictObject({ type: z.literal('git-ignore'), folder: gitFolder, path: gitPath }),
  /** Who signs the versions, in every project. */
  z.strictObject({
    type: z.literal('git-name'),
    folder: gitFolder,
    name: z.string().trim().min(1).max(100),
    email: z.union([z.literal(''), z.email().max(200)]),
  }),
] as const;
const gitMessages = [
  ...gitActions,
  z.strictObject({ type: z.literal('git-look'), folder: gitFolder }),
  /** One file line by line: as it is now, or in one version. */
  z.strictObject({
    type: z.literal('git-file'),
    folder: gitFolder,
    path: gitPath,
    version: gitVersion.nullable(),
  }),
  z.strictObject({ type: z.literal('git-version'), folder: gitFolder, version: gitVersion }),
  /** An AI writes what changed. */
  z.strictObject({
    type: z.literal('git-suggest'),
    folder: gitFolder,
    paths: gitPaths,
    language: z.enum(['fr', 'en']),
  }),
] as const;
export type GitAction = z.infer<(typeof gitActions)[number]>;
export type GitMessage = z.infer<(typeof gitMessages)[number]>;

export interface GitFile extends FileChange {
  added: number;
  removed: number;
  /** Two branches changed the same lines, and nobody chose yet. */
  isClash?: true;
  /** It seems to hold a key or a password. */
  isSecret?: true;
  /** Git does not follow it yet: it can still be left out for good. */
  isUnknown?: true;
}

/** What Git calls a commit. */
export interface GitVersion {
  id: string;
  title: string;
  /** What follows the first line. */
  text: string;
  author: string;
  at: number;
  isSent: boolean;
  /** It brings two branches together. */
  isJoin: boolean;
}

export interface GitRemote {
  name: string;
  /** Without the password that it may hold. */
  address: string;
  /** "GitHub", or the name of another site. */
  host: string | null;
  page: string | null;
}

export type GitState =
  /** Git is not on this computer. */
  | { kind: 'missing' }
  /** No version of this folder is kept. */
  | { kind: 'none' }
  | { kind: 'failed'; detail: string }
  | {
      kind: 'ready';
      /** Null when no branch is followed. */
      branch: string | null;
      /** The latest first. */
      branches: string[];
      main: string | null;
      files: GitFile[];
      /** How many changes there are, with those that are not in the list. */
      total: number;
      versions: GitVersion[];
      /** How many versions still have to be sent, and to be received as far as is known. */
      toSend: number;
      toReceive: number;
      remote: GitRemote | null;
      /** The page of the site where this branch is proposed to the others. */
      proposal: string | null;
      /** Git waits for the end of something that it started. */
      unfinished: 'join' | 'other' | null;
      /** The words that Git suggests for the version that ends it. */
      joinText: string | null;
      /** What was just put back can still be brought again. */
      canBringBack: boolean;
      author: { name: string; email: string } | null;
    };

export type GitProblem =
  /** An agent works on these files. */
  | 'at-work'
  /** Another program uses Git there. */
  | 'locked'
  /** Some changes must be saved first. */
  | 'unsaved'
  /** Both sides changed the same lines. Nothing was done. */
  | 'clash'
  /** Others sent versions that must be received first. */
  | 'behind'
  | 'login'
  | 'offline'
  | 'no-place'
  /** The site, or a check of the project, said no. */
  | 'refused'
  | 'bad-name'
  | 'name-taken'
  | 'bad-address'
  /** These files hold something that would be lost. */
  | 'in-the-way'
  /** This branch is open in a copy. */
  | 'in-use'
  /** The project follows no branch: what is added there could not be found again. */
  | 'no-branch'
  | 'no-room'
  | 'nothing'
  | 'failed';

/** Everything the page may ask the local server. Anything else is refused. */
export const clientMessage = z.discriminatedUnion('type', [
  ...terminalMessages,
  ...gitMessages,
  ...accountMessages,
  setUpMessage,
  requestSchema.extend({ type: z.literal('create') }),
  /** The same request, but it leaves by itself later. */
  z.strictObject({ type: z.literal('schedule'), request: requestSchema, when: whenSchema }),
  z.strictObject({
    type: z.literal('reschedule'),
    id: z.uuid(),
    isOn: z.boolean().optional(),
    when: whenSchema.optional(),
    text: words.optional(),
    approvals: z.enum(APPROVALS).optional(),
  }),
  z.strictObject({ type: z.literal('unschedule'), id: z.uuid() }),
  /** Now, without changing when it leaves next. */
  z.strictObject({ type: z.literal('run-scheduled'), id: z.uuid() }),
  /** Changes who does what in an open conversation. The lead keeps its brand, and its memory. */
  z.strictObject({
    type: z.literal('staff'),
    conversationId: id,
    /** Another AI may take the lead. */
    provider: z.enum(PROVIDER_IDS).optional(),
    model: z.string().min(1).max(200),
    effort: z.enum(EFFORTS),
    team: teammates,
    makers,
  }),
  z.strictObject({
    type: z.literal('send'),
    conversationId: id,
    text: z.string().trim().min(1).max(100_000),
    files,
    /** A teammate, instead of the lead. */
    to: z.enum(TASKS).optional(),
    /** It takes the place of a former message, and of all that follows. */
    instead: z
      .strictObject({
        messageId,
        /** In another conversation: this one stays as it is. */
        isApart: z.boolean(),
        restoresFiles: z.boolean(),
      })
      .optional(),
  }),
  /** Another conversation that starts from the same words. */
  z.strictObject({ type: z.literal('duplicate'), conversationId: id }),
  /** Asks an AI who should take each role. Null when the person no longer waits. */
  z.strictObject({
    type: z.literal('advise'),
    ask: z
      .strictObject({
        provider: z.enum(PROVIDER_IDS),
        model: z.string().min(1).max(100),
        text: z.string().max(100_000),
        language: z.enum(['fr', 'en']),
        /** The team already works: its lead may only change its model. */
        lead: z.string().max(150).optional(),
      })
      .nullable(),
  }),
  z.strictObject({ type: z.literal('stop'), conversationId: id }),
  z.strictObject({ type: z.literal('compact'), conversationId: id }),
  /** Starts again, or stops, the app that an agent started. */
  z.strictObject({ type: z.literal('app'), conversationId: id, isOn: z.boolean() }),
  z.strictObject({ type: z.literal('delete'), conversationId: id }),
  z.strictObject({ type: z.literal('restore'), conversationId: id }),
  /** Shows what a request changed in the files. */
  z.strictObject({ type: z.literal('changes'), conversationId: id, messageId }),
  /** Puts the files back as they were before a request, or only some of them. */
  z.strictObject({
    type: z.literal('undo'),
    conversationId: id,
    messageId,
    files: z.array(z.string().min(1).max(2000)).min(1).max(1000).optional(),
  }),
  /** The person changes their mind about "undo". */
  z.strictObject({
    type: z.literal('redo'),
    conversationId: id,
    messageId,
  }),
  z.strictObject({
    type: z.literal('answer'),
    conversationId: id,
    pendingId: id,
    answers: z.record(z.string().max(5000), z.string().max(20_000)),
  }),
  z.strictObject({
    type: z.literal('decide'),
    conversationId: id,
    pendingId: id,
    /** "judge" also lets the AI judge by itself from now on. */
    decision: z.enum(['once', 'always', 'judge', 'refuse']),
    /** With a refusal: what the person wants instead. */
    reason: z.string().trim().min(1).max(2000).optional(),
  }),
  z.strictObject({
    type: z.literal('adjust'),
    conversationId: id,
    /** Another AI, with its model. */
    provider: z.enum(PROVIDER_IDS).optional(),
    model: z.string().min(1).max(200).optional(),
    isAuto: z.boolean().optional(),
    approvals: z.enum(APPROVALS),
    effort: z.enum(EFFORTS),
    accounts: accounts.optional(),
  }),
  // Checked against the configuration by the settings file itself.
  z.strictObject({ type: z.literal('configure'), config: z.unknown() }),
  z.strictObject({ type: z.literal('import'), yaml: z.string().max(50_000) }),
  z.strictObject({ type: z.literal('discover'), only: z.literal('local').optional() }),
  /** What the work of the month is worth. It also reads the quotas again. */
  z.strictObject({ type: z.literal('spending') }),
  z.strictObject({ type: z.literal('pull-model'), model: modelName }),
  z.strictObject({ type: z.literal('remove-model'), model: modelName }),
  z.strictObject({ type: z.literal('cancel-pull') }),
  z.strictObject({
    type: z.literal('voice'),
    language: z.enum(['fr', 'en']),
    action: z.enum(['download', 'cancel', 'remove']),
  }),
  z.strictObject({
    type: z.literal('add-tool'),
    text: z.string().min(1).max(20_000),
    name: z.string().max(100),
  }),
  /** Null forgets the key. */
  z.strictObject({
    type: z.literal('set-key'),
    service: z.literal('api/google'),
    key: z.string().trim().min(10).max(500).nullable(),
  }),
  /** Where the person put ComfyUI, to make videos on their own card. */
  z.strictObject({ type: z.literal('set-films'), folder }),
  /** Or the disk where Deskterity must put it. */
  z.strictObject({ type: z.literal('install-films'), disk: z.string().regex(/^[A-Z]$/) }),
  z.strictObject({ type: z.literal('films'), action: z.enum(['look', 'pause', 'remove']) }),
  z.strictObject({ type: z.literal('switch-tool'), name: id, isOn: z.boolean() }),
  z.strictObject({ type: z.literal('retry-tool'), name: id }),
  z.strictObject({ type: z.literal('remove-tool'), name: id }),
  z.strictObject({ type: z.literal('browse'), path: z.string().max(1000) }),
  /** Looks for words in every conversation. */
  z.strictObject({ type: z.literal('search'), text: z.string().trim().min(1).max(200) }),
  z.strictObject({ type: z.literal('create-folder'), path: folder, name }),
  z.strictObject({ type: z.literal('create-project'), name }),
  z.strictObject({ type: z.literal('add-project'), folder }),
  z.strictObject({ type: z.literal('rename-project'), folder, name }),
  z.strictObject({ type: z.literal('remove-project'), folder }),
  z.strictObject({ type: z.literal('open-folder'), folder }),
  z.strictObject({
    type: z.literal('project-wishes'),
    folder,
    wishes: z.string().max(MAX_WISHES),
  }),
  z.strictObject({ type: z.literal('files'), folder, text: z.string().max(100) }),
  /** Shows a file of the project in the editor of the person. */
  z.strictObject({ type: z.literal('open-file'), conversationId: id, path: folder }),
  /** Deskterity starts with the computer, or no longer. */
  z.strictObject({ type: z.literal('startup'), isOn: z.boolean() }),
  /** Lets phones come in, or no longer. "invite" makes a new code, "hide" forgets it. */
  z.strictObject({
    type: z.literal('phones'),
    /** "forget" also signs this computer out of the Tailscale account. */
    action: z.enum(['on', 'off', 'invite', 'hide', 'forget']),
  }),
  z.strictObject({ type: z.literal('phone-place'), place: z.enum(PLACES) }),
  z.strictObject({ type: z.literal('remove-phone'), id: z.uuid() }),
  /** Looks for the conversations of the other apps. */
  z.strictObject({ type: z.literal('list-old') }),
  /** Copies some of them. `place` names the project of those that have no folder. */
  z.strictObject({
    type: z.literal('take-old'),
    ids: z.array(z.uuid()).min(1).max(2000),
    place: name,
  }),
  /** The folder where Deskterity keeps everything. */
  z.strictObject({ type: z.literal('open-data') }),
  /** The conversation that this page shows. It gets it whole, and all that happens there. */
  z.strictObject({ type: z.literal('open'), conversationId: id }),
  z.strictObject({ type: z.literal('rename'), conversationId: id, name }),
  /** At the top of the list, or away from it. */
  z.strictObject({
    type: z.literal('place'),
    conversationId: id,
    isPinned: z.boolean().optional(),
    isArchived: z.boolean().optional(),
  }),
  /** After an empty quota: with another AI, with the same one now or later, or not by itself. */
  z.strictObject({
    type: z.literal('go-on'),
    conversationId: id,
    how: z.enum(['relay', 'again', 'wait', 'stay']),
  }),
  /** In a conversation that began elsewhere: only the last messages are read again. */
  z.strictObject({ type: z.literal('read-less'), conversationId: id }),
  /** To another project: the agents work there from the next message. */
  z.strictObject({ type: z.literal('move'), conversationId: id, folder }),
  /** Whether a conversation can work in a copy of this project. */
  z.strictObject({ type: z.literal('copy-look'), folder }),
  /** Adds the work of a copy to its project. */
  z.strictObject({ type: z.literal('copy-join'), conversationId: id }),
  /** Back to the project. Without `keeps`, what was only in the copy is lost for good. */
  z.strictObject({ type: z.literal('copy-leave'), conversationId: id, keeps: z.boolean() }),
]);
export type ClientMessage = z.infer<typeof clientMessage>;

export type VoiceLanguage = 'fr' | 'en';

/** Voices of one language that read without the internet, once downloaded. */
export interface VoicePack {
  language: VoiceLanguage;
  voices: string[];
  /** In bytes. */
  size: number;
  isReady: boolean;
  /** Of the download. Null when there is none. */
  percent: number | null;
  hasFailed: boolean;
}

/** A disk that has enough room for the video AI. */
export interface Disk {
  letter: string;
  /** In GB. */
  free: number;
  /** Null when Windows does not tell. */
  isFast: boolean | null;
}

/** What this computer has to make videos. Sizes in GB. */
export interface FilmsMachine {
  card: string | null;
  graphics: number;
  memory: number;
  /** It is at least as strong as the one it was tried on. */
  isTested: boolean;
  /** The best one first. */
  disks: Disk[];
  download: number;
  room: number;
  /** Why it cannot be installed here. */
  obstacle: 'system' | 'card' | 'driver' | 'room' | null;
}

export type InstallProblem = 'network' | 'room' | 'source' | 'unpack' | 'engine' | 'unknown';

export interface FilmsWork {
  folder: string;
  step: 'download' | 'unpack' | 'try' | 'remove';
  percent: number;
  /** Left, about. */
  minutes: number | null;
  isPaused: boolean;
  /** The internet is lost: it tries again by itself. */
  isCut: boolean;
  problem: InstallProblem | null;
  detail: string | null;
}

/** The installation of ComfyUI and LTX-2.5 by Deskterity. */
export interface FilmsInstall {
  /** Null until a page asks. */
  machine: FilmsMachine | null;
  work: FilmsWork | null;
  /** Where Deskterity put it: it can take it away. */
  folder: string | null;
}

export const PHONE_KINDS = ['iphone', 'ipad', 'android', 'other'] as const;
export type PhoneKind = (typeof PHONE_KINDS)[number];

/** A phone that may come in. */
export interface Phone {
  id: string;
  kind: PhoneKind;
  addedAt: number;
  seenAt: number;
  isHere: boolean;
}

/** Where the private access is. "failed" tries again by itself. */
export type Tunnel =
  | { state: 'off' | 'starting' | 'approve' | 'failed' }
  /** The person signs in on this page of Tailscale. */
  | { state: 'sign-in'; url: string }
  /** The phone needs the same account. */
  | { state: 'ready'; account: string };

export interface PhoneAccess {
  isOn: boolean;
  /** Only one is open at a time. */
  place: Place;
  /** Null where this Deskterity cannot be reached from anywhere. */
  tunnel: Tunnel | null;
  phones: Phone[];
  /** A code waits for a new phone. */
  isInviting: boolean;
  /** With the code, that works once. Null when this computer is on no network. */
  door: string | null;
}

export type ErrorCode =
  | 'invalid-request'
  | 'folder-not-found'
  | 'folder-refused'
  | 'agent-missing'
  | 'agent-busy'
  /** An agent works with this account. */
  | 'account-busy'
  | 'account-refused'
  | 'not-a-tool'
  | 'tool-exists'
  | 'key-refused'
  | 'service-unreachable'
  | 'films-not-found'
  | 'file-lost'
  | 'too-old'
  | 'too-early'
  | 'startup-refused'
  | 'phones-refused'
  | 'not-from-phone'
  | 'terminal-refused'
  | 'copy-refused'
  | 'no-room'
  | 'file-gone'
  | 'unknown';

/** A list that the page has: its first parts are as before, and the rest follows them. */
export interface Rest<Part> {
  kept: number;
  rest: Part[];
}

/** What changed in the conversation that a page shows. */
export interface News extends Omit<Conversation, 'messages' | 'agents'> {
  messages: Rest<ChatMessage>;
  agents: (Omit<Agent, 'activities'> & { activities: Rest<Activity> })[];
}

export type ServerMessage =
  | {
      type: 'hello';
      /** When the test version was made. Null for the usual application. */
      build: number | null;
      conversations: Conversation[];
      providers: ProviderInfo[];
      projects: Project[];
      /** Where new projects are created. */
      projectsHome: string;
      settings: ConfigState;
      tools: ToolInfo[];
      voices: VoicePack[];
      /** The direct makers of media that can work now. Never their keys. */
      direct: string[];
      films: FilmsInstall | null;
      scheduled: Scheduled[];
      /** Whether Deskterity starts with the computer. Null where it cannot be done. */
      startup: boolean | null;
      /** This page is on a phone: it may only work with the agents. */
      isPhone: boolean;
      /** Null where phones cannot come in. */
      phones: PhoneAccess | null;
      /** Null on a phone: they are only used in front of the computer. */
      terminals: TerminalsState | null;
      /** The files that could not be read. They are kept there, under another name. */
      damaged: string[];
    }
  | { type: 'scheduled'; scheduled: Scheduled[] }
  | { type: 'startup'; isOn: boolean | null }
  | { type: 'phones'; phones: PhoneAccess }
  | { type: 'conversation'; conversation: Conversation; created: boolean }
  | { type: 'news'; news: News }
  | { type: 'deleted'; conversationId: string }
  /** Null when what was before is no longer known. */
  | { type: 'changes'; conversationId: string; messageId: string; files: FileDiff[] | null }
  | {
      type: 'undone';
      conversationId: string;
      messageId: string;
      /** How many files are as they were, and those that could not be. */
      files: number;
      kept: string[];
      /** The person changed their mind: the files are again as before the return. */
      isRedo: boolean;
    }
  | { type: 'provider'; provider: ProviderInfo }
  | { type: 'spending'; spent: Spent[] }
  | { type: 'settings'; settings: ConfigState }
  | { type: 'tools'; tools: ToolInfo[] }
  | { type: 'direct'; direct: string[] }
  | { type: 'films'; films: FilmsInstall }
  /** Only for the page that asked. */
  | { type: 'advice'; advice: Advice | 'working' | 'failed' | null }
  | { type: 'voices'; voices: VoicePack[] }
  | { type: 'projects'; projects: Project[] }
  | { type: 'folder'; listing: FolderListing }
  | { type: 'found'; text: string; results: Found[] }
  /** The files of a project whose name answers to some letters. */
  | { type: 'files'; folder: string; text: string; files: string[] }
  | { type: 'old'; conversations: OldConversation[] }
  | { type: 'taking'; done: number; total: number }
  /** The titles of those that could not be read. */
  | { type: 'taken'; count: number; missed: string[] }
  | { type: 'git'; folder: string; git: GitState }
  /** The end of what the person asked. Without a problem, it is done. */
  | {
      type: 'git-done';
      folder: string;
      action: GitAction['type'];
      problem: GitProblem | null;
      /** The words of Git, for those who want them. */
      detail: string;
      /** Those that are in question. */
      files: string[];
      /** The words of a version that is no longer one. */
      text?: string;
    }
  /** Null when it is no longer there. */
  | {
      type: 'git-file';
      folder: string;
      path: string;
      version: string | null;
      file: FileDiff | null;
    }
  | { type: 'git-version'; folder: string; version: string; files: FileChange[] | null }
  /** The text of an AI. Null when it could not write it. */
  | { type: 'git-text'; folder: string; text: string | null }
  /** Only for the page that asked. */
  | { type: 'copy'; folder: string; check: CopyCheck }
  /** The end of what joins a project. `files` are in question, or stayed out of it. */
  | {
      type: 'copy-joined';
      conversationId: string;
      problem: GitProblem | null;
      detail: string;
      files: string[];
      /** The branch of the project. */
      into: string | null;
    }
  | { type: 'terminals'; terminals: TerminalsState }
  /** Only for the page that asked. */
  | { type: 'terminal-opened'; terminalId: string }
  /** `isWhole`: it takes the place of what the page shows. */
  | { type: 'terminal-output'; terminalId: string; text: string; isWhole: boolean }
  | { type: 'error'; code: ErrorCode };
