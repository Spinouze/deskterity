import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import {
  abilityOf,
  hasSeveral,
  type Installable,
  MAIN_ACCOUNT,
  toLevels,
  type Account,
  type Approvals,
  type Level,
  type ModelInfo,
  type ProviderId,
  type ProviderInfo,
  type Quota,
} from '../shared/protocol.ts';
import { Accounts } from './accounts.ts';
import { findProgram } from './computer.ts';
import { claudeQuery, prepareClaudeSdk } from './claude-sdk.ts';
import { CLIENT } from './client.ts';
import type { StartDriver } from './driver.ts';
import { acpDriver } from './drivers/acp.ts';
import { askClaude, claudeDriver } from './drivers/claude.ts';
import { codexDriver } from './drivers/codex.ts';
import { LocalAi } from './local.ts';
import { commandFor } from './newcomers.ts';
import { parseAntigravityQuota, parseCodexPlan, parseCodexQuota } from './quota.ts';
import { RpcProcess } from './rpc.ts';

const DISCOVERY_MS = 30_000;
const run = promisify(execFile);

interface Discovery {
  models: ModelInfo[];
  usual?: string;
  quota: Quota | null;
  plan?: string | undefined;
  /** False when nobody is signed in. */
  isIn?: boolean | undefined;
  email?: string | undefined;
}

/** What surrounds the program of an AI decides which account it uses. */
type Around = (env: NodeJS.ProcessEnv) => NodeJS.ProcessEnv;

export interface Provider {
  info: ProviderInfo;
  /** With its main account. */
  start: StartDriver;
  /** Looks for the program, its accounts and their models. It never calls a model. */
  discover: (account?: string) => Promise<void>;
  /** With another account. */
  startAs?: (account: string) => StartDriver;
  /** An account came, left, or changed: tells it. */
  recount?: () => void;
  /** Where its program is. */
  find?: () => string | null;
}

/** What an account told. The usual one speaks for the AI itself. */
export function note(
  info: ProviderInfo,
  id: string,
  { isIn, email, ...news }: Partial<Omit<Account, 'id' | 'name'>>,
): void {
  const own = info.accounts?.find((one) => one.id === id);
  if (own) {
    Object.assign(own, news);
    if (isIn !== undefined) own.isIn = isIn;
    if (email !== undefined) own.email = email;
  }
  if (!own && isIn !== undefined) info.isOut = isIn === false;
  if (!own || id === info.account) Object.assign(info, news);
}
export interface LocalProvider extends Provider {
  ai: LocalAi;
}
/** They all run in the same programs of this computer. */
export const SAME_PROGRAMS = ['local', 'online'] as const;

export type Providers = Record<ProviderId, Provider> & {
  local: LocalProvider;
  online: LocalProvider;
};

/** For a Claude Code that does not tell its models: it always knows these names. */
const CLAUDE_LEVELS: Level[] = ['low', 'medium', 'high', 'xhigh', 'max'];
const CLAUDE_MODELS: ModelInfo[] = [
  { id: 'opus', name: 'Opus', efforts: CLAUDE_LEVELS },
  { id: 'sonnet', name: 'Sonnet', efforts: CLAUDE_LEVELS },
  { id: 'haiku', name: 'Haiku', efforts: CLAUDE_LEVELS },
];

const claudeModels = z.array(
  z.object({
    value: z.string(),
    resolvedModel: z.string().optional(),
    displayName: z.string(),
    supportedEffortLevels: z.array(z.string()).default([]),
    overflow: z.boolean().default(false),
  }),
);

/** The newest ones first, as Claude Code gives them. */
export function parseClaudeModels(answer: unknown): Pick<Discovery, 'models' | 'usual'> {
  const rows = claudeModels.safeParse(answer).data ?? [];
  const listed = rows.filter(({ value }) => value !== 'default');
  if (listed.length === 0) return { models: CLAUDE_MODELS };
  const standard = rows.find(({ value }) => value === 'default')?.resolvedModel;
  const usual = listed.find(({ resolvedModel }) => resolvedModel === standard)?.displayName;
  return {
    models: listed.map(({ value, displayName, supportedEffortLevels, overflow }) => ({
      id: value,
      name: displayName,
      efforts: toLevels(supportedEffortLevels),
      ...(overflow ? { isOlder: true as const } : {}),
    })),
    ...(standard !== undefined && usual !== undefined ? { usual } : {}),
  };
}

const codexModels = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      displayName: z.string(),
      hidden: z.boolean(),
      supportedReasoningEfforts: z.array(z.object({ reasoningEffort: z.string() })).optional(),
    }),
  ),
});

export const parseCodexModels = (answer: unknown): ModelInfo[] =>
  codexModels
    .parse(answer)
    .data.filter(({ hidden }) => !hidden)
    .map(({ id, displayName, supportedReasoningEfforts: efforts }) => ({
      id,
      name: displayName,
      ...(efforts
        ? { efforts: toLevels(efforts.map(({ reasoningEffort }) => reasoningEffort)) }
        : {}),
    }));

const codexAccount = z.object({
  account: z.object({ email: z.string().nullish() }).nullable(),
  /** False when the person works with the models of somebody else. */
  requiresOpenaiAuth: z.boolean().default(true),
});

async function discoverCodex(command: string, env?: NodeJS.ProcessEnv): Promise<Discovery> {
  const handlers = {
    onNotification: () => undefined,
    onRequest: () => Promise.reject(new Error('Not supported.')),
    onExit: () => undefined,
  };
  const rpc = new RpcProcess(command, ['app-server'], os.homedir(), handlers, env);
  const timer = setTimeout(() => rpc.close(), DISCOVERY_MS);
  try {
    await rpc.call('initialize', { clientInfo: CLIENT, capabilities: null });
    rpc.notify('initialized');
    const [models, limits, who] = await Promise.all([
      rpc.call('model/list', {}),
      rpc.call('account/rateLimits/read', {}).catch(() => null),
      rpc.call('account/read', {}).catch(() => null),
    ]);
    const { data } = codexAccount.safeParse(who);
    return {
      models: parseCodexModels(models),
      quota: parseCodexQuota(limits),
      plan: parseCodexPlan(limits),
      isIn: data && (data.account !== null || !data.requiresOpenaiAuth),
      email: data?.account?.email ?? undefined,
    };
  } finally {
    clearTimeout(timer);
    rpc.close();
  }
}

/** Antigravity lists each model once per level of effort: they are grouped. */
export function parseAntigravityModels(output: string): ModelInfo[] {
  const models = new Map<string, { name: string; efforts: string[] }>();
  for (const line of output.split(/\r?\n/)) {
    const [, id, name] = /^(gemini-\S+)\t(.+)$/.exec(line) ?? [];
    if (id === undefined || name === undefined) continue;
    const [, base = id, effort] = /^(.+)-(low|medium|high|xhigh)$/.exec(id) ?? [];
    const model = models.get(base) ?? {
      name: name.replace(/ \((X?High|Medium|Low)\)$/, ''),
      efforts: [],
    };
    if (effort) model.efforts.push(effort);
    models.set(base, model);
  }
  return [...models].map(([id, { name, efforts }]) => ({ id, name, efforts: toLevels(efforts) }));
}

async function ask(command: string, args: string[]): Promise<string> {
  return (await run(command, args, { timeout: DISCOVERY_MS, windowsHide: true })).stdout;
}

async function readAntigravityQuota(command: string): Promise<Quota | null> {
  try {
    return parseAntigravityQuota(JSON.parse(await ask(command, ['usage', '--json'])));
  } catch {
    return null; // An older version: the quota is simply not shown.
  }
}

/** An older version does not know this question: only a clear no counts. */
export const isSignedOut = (command: string, args = ['login', '--status']): Promise<boolean> =>
  ask(command, args).then(
    () => false,
    (error: { code?: unknown }) => error.code === 1,
  );

async function discoverAntigravity(command: string): Promise<Discovery> {
  if (await isSignedOut(command)) return { models: [], quota: null, isIn: false };
  const [models, quota] = await Promise.all([
    ask(command, ['models']),
    readAntigravityQuota(command),
  ]);
  return { models: parseAntigravityModels(models), quota };
}

interface Setup {
  id: Installable;
  program: string;
  start: (command: string, around: Around) => StartDriver;
  /** False when something else than the program is still missing. */
  isReady?: () => boolean;
  discover: (command: string, env?: NodeJS.ProcessEnv) => Promise<Discovery>;
  /** Only for the programs that can keep several of them apart. */
  accounts?: Accounts;
}

function createProvider(setup: Setup): Provider {
  const { id, program, start, isReady, discover, accounts } = setup;
  const find = (): string | null =>
    findProgram(program, process.env[`DESKTERITY_${id.toUpperCase()}`]);
  const info: ProviderInfo = {
    id,
    isFound: find() !== null && (isReady?.() ?? true),
    models: [],
    quota: null,
    installs: commandFor(id),
  };
  const startAs =
    (account: string): StartDriver =>
    (host) => {
      const around: Around = (env) =>
        accounts && hasSeveral(id) ? accounts.around(id, account, env) : env;
      return start(find() ?? program, around)(host);
    };

  const recount = (): void => {
    if (!accounts || !hasSeveral(id)) return;
    const known = info.accounts ?? [];
    const speaker = known.find((one) => one.id === info.account);
    if (speaker) Object.assign(speaker, abilityOf(info));
    info.accounts = accounts.of(id).map(({ id: account, name, price }): Account => {
      const isMain = account === MAIN_ACCOUNT;
      const fresh = isMain
        ? { ...abilityOf(info), isIn: true }
        : { isFound: false, models: [], quota: null, isIn: null };
      return {
        ...(known.find((one) => one.id === account) ?? fresh),
        id: account,
        name,
        ...(price === undefined ? {} : { price }),
      };
    });
    info.account = accounts.usual(id);
    const usual = info.accounts.find((one) => one.id === info.account);
    if (!usual) return;
    // What the former one had may be missing here.
    delete info.usual;
    delete info.plan;
    delete info.billing;
    Object.assign(info, abilityOf(usual));
  };
  recount();

  const look = async (command: string, account: string): Promise<void> => {
    const isMain = account === MAIN_ACCOUNT;
    const env =
      isMain || !accounts || !hasSeveral(id)
        ? undefined
        : accounts.around(id, account, process.env);
    const { models, usual, quota, plan, isIn = true, email } = await discover(command, env);
    const before = isMain && !info.accounts ? info : info.accounts?.find((a) => a.id === account);
    note(info, account, {
      isIn,
      email,
      // The main one may still sign in when it works. The others were asked for: they must be in.
      isFound: isMain || isIn,
      models,
      ...(usual === undefined ? {} : { usual }),
      ...(plan === undefined ? {} : { plan }),
      quota: isIn ? (quota ?? before?.quota ?? null) : null,
    });
  };
  const all = (): string[] => info.accounts?.map((one) => one.id) ?? [MAIN_ACCOUNT];

  return {
    info,
    start: startAs(MAIN_ACCOUNT),
    startAs,
    recount,
    find,
    discover: async (only) => {
      const command = find();
      if (command === null) {
        for (const account of all()) note(info, account, { isFound: false });
        return;
      }
      if (isReady === undefined) note(info, MAIN_ACCOUNT, { isFound: true });
      const wanted = only === undefined ? all() : [only];
      const ends = await Promise.allSettled(wanted.map((account) => look(command, account)));
      for (const [index, end] of ends.entries()) {
        const account = wanted[index] ?? MAIN_ACCOUNT;
        if (end.status === 'fulfilled') continue;
        if (account === MAIN_ACCOUNT) throw end.reason;
        console.error(`Deskterity: ${id}, another account:`, end.reason);
        const own = info.accounts?.find((one) => one.id === account);
        // It is not known to be out: the network may be missing.
        if (own?.isIn === null) note(info, account, { isIn: false });
      }
    },
  };
}

/**
 * Antigravity writes in the work folder without asking, even in its mode that asks. This setting
 * only lasts for the program started here. When it judges by itself, it does not follow this
 * rule: it asks before it changes or erases something outside of the project, but may add a new
 * file there.
 */
const ASK_BEFORE_WRITING = JSON.stringify({ permissions: { ask: ['write_file(*)'] } });

export const antigravityArgs = (approvals: Approvals): string[] =>
  approvals === 'ask' ? ['--settings', ASK_BEFORE_WRITING, 'acp'] : ['acp'];

/** Codex does the work, with an open model and without any account of OpenAI. */
export function createLocalProvider(ai: LocalAi, id: 'local' | 'online' = 'local'): LocalProvider {
  const find = (): string | null => findProgram('codex', process.env.DESKTERITY_CODEX);
  const refresh = (): void => {
    const hasEngine = find() !== null;
    info.isFound = hasEngine && info.models.length > 0;
    if (id === 'local') {
      info.local = { ...ai.state, hasEngine };
    } else {
      info.online = { ...ai.online, hasEngine };
      info.isFound &&= ai.online.signInUrl === null;
    }
  };
  const info: ProviderInfo = { id, isFound: false, models: [], quota: null };
  refresh();
  return {
    ai,
    // Read when it is sent, so that the page follows a download.
    get info() {
      refresh();
      return info;
    },
    start: (host) => codexDriver(find() ?? 'codex', { ai, isOnline: id === 'online' })(host),
    discover: async () => {
      info.models = (await ai.discover())[id];
    },
  };
}

export const findProviders = (
  home: string,
  maxBudgetUsd?: number,
  ai = new LocalAi(path.join(home, 'local')),
  accounts = new Accounts(home),
): Providers => ({
  claude: createProvider({
    id: 'claude',
    program: 'claude',
    accounts,
    start: (command, around) => claudeDriver(command, maxBudgetUsd, around),
    isReady: () => claudeQuery() !== null,
    discover: async (command, env) => {
      if (!(await prepareClaudeSdk())) throw new Error('The Claude library is missing.');
      const { models, ...account } = await askClaude(command, env);
      return { ...parseClaudeModels(models), ...account };
    },
  }),
  codex: createProvider({
    id: 'codex',
    program: 'codex',
    accounts,
    start: (command, around) => codexDriver(command, undefined, around),
    discover: discoverCodex,
  }),
  gemini: createProvider({
    id: 'gemini',
    program: 'agy',
    start: (command) => acpDriver(command, antigravityArgs, () => readAntigravityQuota(command)),
    discover: discoverAntigravity,
  }),
  local: createLocalProvider(ai),
  online: createLocalProvider(ai, 'online'),
});
