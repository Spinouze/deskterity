import type {
  AccountInfo,
  CanUseTool,
  HookCallback,
  McpHttpServerConfig,
  PermissionMode,
  PermissionUpdate,
  Query,
  SDKMessage,
  SDKRateLimitInfo,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import os from 'node:os';
import { z } from 'zod';
import {
  DEFAULT_MODEL,
  type Agent,
  type Approvals,
  type Billing,
  type Quota,
  type Tokens,
} from '../../shared/protocol.ts';
import { claudeQuery } from '../claude-sdk.ts';
import { describeTool, FULL, resultText, toLines } from '../describe.ts';
import { changesOutside, isOutside } from '../outside.ts';
import { isPublicPage, mayWrite } from '../reading.ts';
import { surroundings } from '../surroundings.ts';
import {
  isBorrowed,
  isForgotten,
  type Driver,
  type Endpoint,
  type Host,
  type Picture,
  type StartDriver,
  type Work,
} from '../driver.ts';
import { readClaudeQuota } from '../quota.ts';
import { CALL_MS } from '../tools.ts';
import { LEAD, type Worklog } from '../worklog.ts';

const questionInput = z.object({
  questions: z.array(
    z.object({
      question: z.string(),
      header: z.string().default(''),
      multiSelect: z.boolean().default(false),
      options: z.array(z.object({ label: z.string(), description: z.string().default('') })),
    }),
  ),
});

/** Turns the messages of Claude Code into the words of the work log. */
export class ClaudeReader {
  private readonly log: Worklog;
  costBefore: number;
  /** The commands that go on while the agent does something else. */
  background: string[] = [];
  /** Helpers are named by their tool call, permissions by their task. */
  private readonly tasks = new Map<string, string>();

  constructor(log: Worklog) {
    this.log = log;
    // Taken away when Claude Code gives its former sums again: see `sumsBefore`.
    this.costBefore = log.conversation.cost ?? 0;
  }

  agentForTask(taskId: string | undefined): Agent {
    const id = taskId === undefined ? undefined : this.tasks.get(taskId);
    return (id === undefined ? undefined : this.log.agent(id)) ?? this.log.lead;
  }

  read(message: SDKMessage): void {
    switch (message.type) {
      case 'system':
        return this.readSystem(message);
      case 'stream_event':
        if (message.parent_tool_use_id != null) return;
        this.log.isWorking(this.log.lead);
        return this.readStream(message);
      case 'assistant':
        return this.readAssistant(message);
      case 'user':
        return this.readResults(message);
      case 'result':
        return this.readEnd(message);
      case 'rate_limit_event':
        return this.readLimit(message.rate_limit_info);
      default:
        return undefined;
    }
  }

  private readLimit({ status, resetsAt, isUsingOverage }: SDKRateLimitInfo): void {
    // The person pays for more: the work goes on.
    if (status !== 'rejected' || isUsingOverage) return;
    this.log.fallAsleep(resetsAt === undefined ? undefined : resetsAt * 1000);
  }

  private readSystem(message: Extract<SDKMessage, { type: 'system' }>): void {
    if (message.subtype === 'init') {
      this.log.conversation.sessionId = message.session_id;
      this.log.lead.model = message.model;
    } else if (message.subtype === 'compact_boundary') {
      // Claude Code also makes one by itself when a single request fills everything.
      if (message.compact_metadata.trigger === 'auto') this.log.summarized();
    } else if (message.subtype === 'background_tasks_changed') {
      // What serves the program itself is nobody's work.
      this.background = message.tasks.filter(({ ambient }) => !ambient).map((one) => one.task_id);
      this.log.hasBackgroundTasks = this.background.length > 0;
    } else if (message.subtype === 'task_started') {
      this.tasks.set(message.task_id, message.tool_use_id ?? '');
    } else if (message.subtype === 'task_notification') {
      const id = message.tool_use_id ?? this.tasks.get(message.task_id);
      this.tasks.delete(message.task_id);
      const agent = id ? this.log.agent(id) : undefined;
      if (agent) agent.status = message.status === 'completed' ? 'done' : 'failed';
    }
  }

  private readStream({ event }: Extract<SDKMessage, { type: 'stream_event' }>): void {
    const { lead } = this.log;
    if (event.type === 'content_block_start') {
      const block = event.content_block;
      if (block.type === 'thinking') {
        this.log.beginThought(lead);
        this.log.appendThought(lead, block.thinking);
      } else if (block.type === 'text') this.log.beginText();
      else this.log.finishThought(lead);
    } else if (event.type === 'content_block_delta') {
      if (event.delta.type === 'text_delta') this.log.appendText(event.delta.text);
      if (event.delta.type === 'thinking_delta') this.log.appendThought(lead, event.delta.thinking);
    } else if (event.type === 'content_block_stop') this.log.finishThought(lead);
  }

  private readAssistant(message: Extract<SDKMessage, { type: 'assistant' }>): void {
    const parent = message.parent_tool_use_id;
    const agent = parent === null ? this.log.lead : this.log.addHelper(parent, LEAD, '');
    this.log.isWorking(agent);
    if (message.message.model !== '<synthetic>') agent.model = message.message.model;

    for (const block of message.message.content) {
      if (block.type === 'text' && block.text.trim()) {
        if (agent.id === LEAD) this.log.finishText(block.text, message.error !== undefined);
        else this.log.recordText(agent, block.text);
      } else if (block.type === 'tool_use') {
        this.startTool(agent, block.id, block.name, (block.input ?? {}) as Record<string, unknown>);
      }
    }
  }

  private startTool(agent: Agent, id: string, name: string, input: Record<string, unknown>): void {
    // Questions are shown on their own, with their answers.
    if (name === 'AskUserQuestion') return;
    const description = describeTool(name, input, this.log.conversation.folder);
    this.log.startActivity(agent, id, description);
    if (name === 'Agent' || name === 'Task') {
      this.log.addHelper(id, agent.id, description.title, String(input.subagent_type));
    }
  }

  private readResults(message: Extract<SDKMessage, { type: 'user' }>): void {
    const { content } = message.message;
    if (typeof content === 'string') return;
    for (const block of content) {
      if (block.type !== 'tool_result') continue;
      const isError = block.is_error === true;
      const kind = this.log.activity(block.tool_use_id)?.kind;
      const keepsLines = kind === 'agent' || kind === 'plan';
      const isFile = kind === 'write' || kind === 'edit';
      const showsOutput = !keepsLines && (!isFile || isError);
      this.log.finishActivity(
        block.tool_use_id,
        isError,
        showsOutput ? toLines(resultText(block.content)) : undefined,
      );
      if (kind === 'agent') this.finishHelper(block.tool_use_id, isError);
    }
  }

  /** A helper sent to the background answers at once but is still at work. */
  private finishHelper(id: string, isError: boolean): void {
    const helper = this.log.agent(id);
    if (!helper) return;
    if (isError) helper.status = 'failed';
    else if (![...this.tasks.values()].includes(id)) helper.status = 'done';
  }

  readCost(message: Extract<SDKMessage, { type: 'result' }>): void {
    this.log.conversation.cost = this.costBefore + message.total_cost_usd;
  }

  private readEnd(message: Extract<SDKMessage, { type: 'result' }>): void {
    this.readCost(message);
    if (message.subtype !== 'success') {
      this.log.endTurn(message.errors.join('\n') || message.subtype);
    } else {
      this.log.endTurn(message.is_error ? message.result || message.subtype : null);
    }
  }
}

/** Only keeps permissions for this conversation, and never turns checks off. */
export function rememberable(suggestions: PermissionUpdate[]): PermissionUpdate[] {
  return suggestions
    .filter((update) =>
      update.type === 'setMode'
        ? update.mode === 'acceptEdits'
        : update.type === 'addDirectories' ||
          (update.type === 'addRules' && update.behavior === 'allow'),
    )
    .map((update) => ({ ...update, destination: 'session' }));
}

/** The messages of the person, handed to Claude Code one by one. */
export class Inbox implements AsyncIterable<SDKUserMessage> {
  private readonly queue: SDKUserMessage[] = [];
  private wake: (() => void) | null = null;
  private closed = false;

  push(text: string, pictures: Picture[] = []): void {
    const images = pictures.map(({ type, data }) => ({
      type: 'image' as const,
      source: { type: 'base64' as const, media_type: type as 'image/png', data },
    }));
    this.queue.push({
      type: 'user',
      message: {
        role: 'user',
        content: images.length === 0 ? text : [...images, { type: 'text', text }],
      },
      parent_tool_use_id: null,
    });
    this.wake?.();
  }

  async send(
    running: Pick<Query, 'backgroundTasks'>,
    text: string,
    pictures?: Picture[],
    busy = false,
  ): Promise<void> {
    this.push(text, pictures);
    if (!busy) return;
    try {
      await running.backgroundTasks();
    } catch {
      // Older versions and sessions with background tasks disabled.
    }
  }

  /** What was not taken yet never will be. */
  clear(): void {
    this.queue.length = 0;
  }

  close(): void {
    this.closed = true;
    this.wake?.();
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<SDKUserMessage> {
    while (!this.closed) {
      const next = this.queue.shift();
      if (next) {
        yield next;
        continue;
      }
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
    }
  }
}

/** What a tool of Claude Code writes, if it does. */
function fileOf(name: string, input: Record<string, unknown>): string | null {
  if (!/^(?:Write|Edit|NotebookEdit)$/.test(name)) return null;
  const file = input.file_path ?? input.notebook_path;
  return typeof file === 'string' ? file : null;
}

/**
 * Claude Code judges by itself in this mode, and does outside of the project what a text told it.
 * There, the person decides.
 */
export const askOutside =
  (host: Host): HookCallback =>
  async (event) => {
    const { approvals, folder } = host.log.conversation;
    if (event.hook_event_name !== 'PreToolUse' || approvals !== 'auto') return {};
    const { tool_name: name } = event;
    const input = (event.tool_input ?? {}) as Record<string, unknown>;
    const file = fileOf(name, input);
    const isCommand = /^(?:Bash|PowerShell)$/.test(name) && typeof input.command === 'string';
    const isAsked =
      file === null
        ? isCommand &&
          changesOutside(String(input.command), folder, name === 'Bash' ? 'bash' : 'powershell')
        : isOutside(file, folder);
    if (!isAsked) return {};
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'ask',
        permissionDecisionReason: 'This is outside of the project.',
      },
    };
  };

export function permissions(host: Host, reader: ClaudeReader): CanUseTool {
  return async (toolName, input, { signal, suggestions, agentID }) => {
    if (
      host.tools.some(({ name, asksItself }) => asksItself && toolName.startsWith(`mcp__${name}__`))
    ) {
      return { behavior: 'allow', updatedInput: input };
    }
    // Reading is free, on the web too: only what changes something is asked.
    if (toolName === 'WebSearch' || (toolName === 'WebFetch' && isPublicPage(input.url))) {
      return { behavior: 'allow', updatedInput: input };
    }
    const agent = reader.agentForTask(agentID);
    if (toolName === 'AskUserQuestion') {
      const parsed = questionInput.safeParse(input);
      if (parsed.success) {
        const answers = await host.askQuestions(agent.id, parsed.data.questions, signal);
        return answers === null
          ? { behavior: 'deny', message: 'The user stopped the work.' }
          : { behavior: 'allow', updatedInput: { ...input, answers } };
      }
    }
    // Without its own judge, Claude Code asks for what the chosen mode already allows.
    const { approvals, folder } = host.log.conversation;
    const file = fileOf(toolName, input);
    if (file !== null && (await mayWrite(approvals, [file], folder))) {
      return { behavior: 'allow', updatedInput: input };
    }
    const remember = rememberable(suggestions ?? []);
    const description = describeTool(toolName, input, folder, FULL);
    const decision = await host.askPermission(agent.id, description, remember.length > 0, signal);
    switch (decision) {
      case 'once':
        return { behavior: 'allow', updatedInput: input };
      case 'always':
        return { behavior: 'allow', updatedInput: input, updatedPermissions: remember };
      case 'refuse':
        return { behavior: 'deny', message: 'The user refused this action.' };
      case 'cancelled':
        return { behavior: 'deny', message: 'The user stopped the work.' };
    }
  };
}

interface Sums extends Tokens {
  dollars: number;
}
const NOTHING: Sums = { input: 0, cached: 0, output: 0, dollars: 0 };

/**
 * Where the count of a new start begins. When a conversation goes on, Claude Code
 * gives its former sums again, but older versions start from zero.
 */
export function sumsBefore(saved: Sums, first: Sums): Sums {
  const keys = ['input', 'cached', 'output', 'dollars'] as const;
  // The sums of dollars are not exact to the last digit.
  return keys.every((key) => first[key] >= saved[key] - 1e-9) ? saved : NOTHING;
}

/** What was used until now, as a whole and by each model. */
export interface Counted {
  all: Sums;
  models: ReadonlyMap<string, Sums>;
}

function countOf(message: Extract<SDKMessage, { type: 'result' }>): Counted {
  const models = new Map(
    Object.entries(message.modelUsage).map(([model, one]) => [
      model,
      {
        input: one.inputTokens + one.cacheCreationInputTokens,
        cached: one.cacheReadInputTokens,
        output: one.outputTokens,
        dollars: one.costUSD,
      },
    ]),
  );
  const sum = (key: keyof Tokens): number =>
    [...models.values()].reduce((total, one) => total + one[key], 0);
  const [input, cached, output] = [sum('input'), sum('cached'), sum('output')];
  return { all: { input, cached, output, dollars: message.total_cost_usd }, models };
}

const minus = (a: Sums, b: Sums): Sums => ({
  input: a.input - b.input,
  cached: a.cached - b.cached,
  output: a.output - b.output,
  dollars: a.dollars - b.dollars,
});
const tokensOf = ({ input, cached, output }: Tokens): number => input + cached + output;

/** The work of each model between two counts. */
export function workSince(before: Counted, now: Counted): Work[] {
  const all = minus(now.all, before.all);
  const works = [...now.models]
    .map(([model, sums]) => ({ model, ...minus(sums, before.models.get(model) ?? NOTHING) }))
    .filter((work) => tokensOf(work) > 0 || work.dollars > 0);
  const total = works.reduce((sum, work) => sum + tokensOf(work), 0);
  if (total === tokensOf(all)) return works;
  // An older conversation only kept its sums: the difference goes to the model that worked most.
  const [main] = [...now.models].toSorted(([, a], [, b]) => b.output - a.output);
  return [{ model: main?.[0] ?? null, ...all }];
}

/** A key comes first: Claude Code uses it even when a subscription is connected. */
export function claudeBilling(account: AccountInfo): Billing | null {
  const { apiKeySource, apiProvider = 'firstParty', subscriptionType, tokenSource } = account;
  const isThere = (source: string | undefined): boolean => !!source && source !== 'none';
  if (isThere(apiKeySource) || apiProvider !== 'firstParty') return 'api';
  return subscriptionType || isThere(tokenSource) ? 'subscription' : null;
}

const ASK_MS = 20_000;

/** Asks Claude Code what it offers, without a message: nothing is used. */
export async function askClaude(
  command: string,
  env?: NodeJS.ProcessEnv,
): Promise<{
  models: unknown;
  quota: Quota | null;
  plan?: string;
  isIn?: boolean;
  email?: string;
}> {
  const query = claudeQuery();
  if (!query) return { models: null, quota: null };
  // The program stays open while it waits for a first message, that never comes.
  const inbox = new Inbox();
  const running = query({
    prompt: inbox,
    options: {
      cwd: os.tmpdir(),
      pathToClaudeCodeExecutable: command,
      persistSession: false,
      settingSources: [],
      ...(env === undefined ? {} : { env }),
    },
  });
  const timer = setTimeout(() => running.close(), ASK_MS);
  try {
    const [models, quota, account] = await Promise.all([
      running.supportedModels().catch(() => null),
      readClaudeQuota(running),
      running.accountInfo().catch(() => null),
    ]);
    const { subscriptionType: plan, email } = account ?? {};
    return {
      models,
      quota,
      ...(plan ? { plan } : {}),
      ...(email ? { email } : {}),
      ...(account ? { isIn: claudeBilling(account) !== null } : {}),
    };
  } finally {
    clearTimeout(timer);
    inbox.close();
    running.close();
  }
}

/** A summary that was asked, until Claude Code tells how it went. */
interface Summary {
  isMade: boolean;
  end: ((isMade: boolean) => void) | null;
}

async function listen(
  running: Query,
  reader: ClaudeReader,
  host: Host,
  summary: Summary,
): Promise<void> {
  const refreshQuota = async (isStart = false): Promise<void> => {
    const quota = await readClaudeQuota(running);
    if (quota) host.quota(quota, isStart);
  };
  const { usage, cost } = host.log.conversation;
  const { input = 0, cached = 0, output = 0, models = {} } = usage ?? {};
  const saved: Counted = {
    all: { input, cached, output, dollars: cost ?? 0 },
    models: new Map(
      Object.entries(models).map(([model, one]) => [model, { ...one, dollars: one.cost ?? 0 }]),
    ),
  };
  let known: Counted | null = null;
  const count = (message: Extract<SDKMessage, { type: 'result' }>): void => {
    const now = countOf(message);
    if (known === null) {
      const isSame = sumsBefore(saved.all, now.all) === saved.all;
      known = isSame ? saved : { all: NOTHING, models: new Map() };
      if (isSame) reader.costBefore = 0;
    }
    for (const work of workSince(known, now)) host.used(work);
    known = now;
  };
  void running.accountInfo().then(
    (account) => {
      const billing = claudeBilling(account);
      if (billing) host.billing(billing);
    },
    () => undefined,
  );
  const refreshContext = async (): Promise<void> => {
    const usage = await running.getContextUsage({ detail: 'summary' }).catch(() => null);
    if (usage) host.context({ used: usage.totalTokens, size: usage.maxTokens });
  };
  try {
    for await (const message of running) {
      if (summary.end && message.type !== 'system') {
        if (message.type !== 'result') continue;
        count(message);
        reader.readCost(message);
        const { end, isMade } = summary;
        summary.end = null;
        end(isMade);
        void refreshQuota();
        continue;
      }
      if (message.type === 'system' && message.subtype === 'status' && message.compact_result) {
        summary.isMade = message.compact_result === 'success';
      }
      // Not an answer: the conversation has to start anew.
      if (message.type === 'result' && message.subtype !== 'success') {
        const problem = message.errors.join('\n');
        if (isForgotten(problem)) throw new Error(problem);
      }
      if (message.type === 'result') count(message);
      reader.read(message);
      host.changed();
      if (message.type === 'system' && message.subtype === 'init') void refreshQuota(true);
      if (message.type === 'result') {
        void refreshQuota();
        void refreshContext();
        host.turnEnded();
      }
    }
    host.ended(null);
  } catch (error) {
    host.ended(error instanceof Error ? error.message : String(error));
  } finally {
    summary.end?.(false);
  }
}

/** Small tools are always at hand. Claude Code looks for the others when needed. */
const MAX_ALWAYS_LOADED = 20;

const toClaudeServer = ({ name, url, headers, size }: Endpoint): [string, McpHttpServerConfig] => [
  name,
  { type: 'http', url, headers, timeout: CALL_MS, alwaysLoad: size <= MAX_ALWAYS_LOADED },
];

const MODES: Record<Approvals, PermissionMode> = {
  ask: 'default',
  edits: 'acceptEdits',
  auto: 'auto',
  plan: 'plan',
  all: 'bypassPermissions',
};

/**
 * What Claude Code uses by itself with its largest models, but does not always say
 * from the first answer. A percentage must keep the same meaning.
 */
const CONTEXT = { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '400000' };

export function claudeDriver(
  command: string,
  maxBudgetUsd?: number,
  /** Leads the program to one of the accounts of the person. */
  around = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => env,
): StartDriver {
  return (host): Driver => {
    const query = claudeQuery();
    if (query === null) throw new Error('The Claude library is missing.');
    const { folder, model, approvals, sessionId, title } = host.log.conversation;
    const { effort } = host;
    const inbox = new Inbox();
    const reader = new ClaudeReader(host.log);
    const running = query({
      prompt: inbox,
      options: {
        cwd: folder,
        env: { ...CONTEXT, ...around(surroundings(folder)) },
        pathToClaudeCodeExecutable: command,
        systemPrompt: { type: 'preset', preset: 'claude_code' },
        permissionMode: MODES[approvals],
        allowDangerouslySkipPermissions: approvals === 'all',
        // A project folder must not be able to grant permissions by itself.
        settingSources: [],
        persistSession: !host.isOnce,
        includePartialMessages: true,
        mcpServers: Object.fromEntries(host.tools.map(toClaudeServer)),
        canUseTool: permissions(host, reader),
        hooks: { PreToolUse: [{ hooks: [askOutside(host)] }] },
        ...(model === DEFAULT_MODEL ? {} : { model }),
        // Its own scale stops at "max".
        ...(effort === 'auto' ? {} : { effort: effort === 'ultra' ? 'max' : effort }),
        // Otherwise Claude Code lists the beginning of the first message: our instructions.
        ...(sessionId === null ? (title === '' ? {} : { title }) : { resume: sessionId }),
        ...(isBorrowed(host.log.conversation) ? { forkSession: true } : {}),
        ...(maxBudgetUsd === undefined ? {} : { maxBudgetUsd }),
      },
    });
    const summary: Summary = { isMade: false, end: null };
    // Ask for summaries without forcing an older model into adaptive thinking.
    void running.setMaxThinkingTokens?.(null, 'summarized').catch(() => undefined);
    void listen(running, reader, host, summary);
    return {
      send: (text, pictures, busy) => void inbox.send(running, text, pictures, busy),
      interrupt: async () => {
        inbox.clear();
        const { background } = reader;
        await running.interrupt();
        await Promise.all(background.map((id) => running.stopTask(id).catch(() => undefined)));
      },
      judge: async () => void (await running.setPermissionMode(MODES.auto)),
      compact: () =>
        new Promise((resolve) => {
          Object.assign(summary, { isMade: false, end: resolve });
          inbox.push('/compact');
        }),
      close: () => {
        inbox.close();
        running.close();
      },
    };
  };
}
