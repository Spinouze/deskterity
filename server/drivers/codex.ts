import path from 'node:path';
import { z } from 'zod';
import {
  DEFAULT_MODEL,
  type Agent,
  type Approvals,
  type Line,
  type QuestionItem,
} from '../../shared/protocol.ts';
import {
  describeTeamwork,
  diffLines,
  lookOf,
  resultText,
  shortPath,
  toLines,
  type Description,
  type Look,
  FULL,
} from '../describe.ts';
import { CLIENT } from '../client.ts';
import {
  isBorrowed,
  type Decision,
  type Driver,
  type Endpoint,
  type Host,
  type Picture,
  type StartDriver,
} from '../driver.ts';
import { parseCodexQuota } from '../quota.ts';
import { LOADING_MS, type LocalAi } from '../local.ts';
import { mayWrite, readsProject } from '../reading.ts';
import { RpcError, RpcProcess, TurnQueue, type RpcHandlers, type RpcId } from '../rpc.ts';
import { surroundings } from '../surroundings.ts';
import { CALL_MS } from '../tools.ts';
import { LEAD, type Worklog } from '../worklog.ts';

/** Only the parts of the Codex protocol that are used here, checked on arrival. */
const status = z.string();
const item = z.discriminatedUnion('type', [
  z.object({ type: z.literal('reasoning'), id: z.string(), summary: z.array(z.string()) }),
  z.object({ type: z.literal('agentMessage'), id: z.string(), text: z.string() }),
  z.object({
    type: z.literal('commandExecution'),
    id: z.string(),
    command: z.string(),
    status,
    aggregatedOutput: z.string().nullish(),
    commandActions: z
      .array(
        z.object({
          type: z.string(),
          command: z.string(),
          path: z.string().nullish(),
          query: z.string().nullish(),
        }),
      )
      .default([]),
  }),
  z.object({
    type: z.literal('fileChange'),
    id: z.string(),
    status,
    changes: z.array(
      z.object({
        path: z.string(),
        kind: z.object({ type: z.string(), move_path: z.string().nullish() }),
        diff: z.string(),
      }),
    ),
  }),
  z.object({
    type: z.literal('mcpToolCall'),
    id: z.string(),
    server: z.string(),
    tool: z.string(),
    status,
    arguments: z.unknown().optional(),
    result: z.object({ content: z.array(z.unknown()) }).nullish(),
    error: z.object({ message: z.string() }).nullish(),
  }),
  z.object({
    type: z.literal('imageGeneration'),
    id: z.string(),
    status,
    revisedPrompt: z.string().nullish(),
    savedPath: z.string().nullish(),
  }),
  z.object({ type: z.literal('imageView'), id: z.string(), path: z.string() }),
  z.object({ type: z.literal('webSearch'), id: z.string(), query: z.string() }),
  z.object({
    type: z.literal('collabAgentToolCall'),
    id: z.string(),
    tool: z.string(),
    prompt: z.string().nullish(),
    model: z.string().nullish(),
    receiverThreadIds: z.array(z.string()),
  }),
  z.object({
    type: z.literal('subAgentActivity'),
    id: z.string(),
    kind: z.string(),
    model: z.string().nullish(),
    agentThreadId: z.string(),
    agentPath: z.string(),
  }),
]);
type Item = z.infer<typeof item>;
type FileChanges = Extract<Item, { type: 'fileChange' }>['changes'];

const itemEvent = z.object({ threadId: z.string(), item });
const deltaEvent = z.object({ threadId: z.string(), itemId: z.string(), delta: z.string() });
const summaryDelta = deltaEvent.extend({ summaryIndex: z.number().optional() });
const planEvent = z.object({
  threadId: z.string(),
  turnId: z.string(),
  plan: z.array(z.object({ step: z.string(), status })),
});
const turnEvent = z.object({
  threadId: z.string(),
  turn: z.object({
    id: z.string(),
    status,
    error: z.object({ message: z.string(), codexErrorInfo: z.unknown().optional() }).nullish(),
  }),
});
const threadResult = z.object({ thread: z.object({ id: z.string() }), model: z.string() });
const turnResult = z.object({ turn: z.object({ id: z.string() }) });
const startedEvent = z.object({
  thread: z.object({
    id: z.string(),
    parentThreadId: z.string().nullish(),
    agentNickname: z.string().nullish(),
    model: z.string().nullish(),
  }),
});

const BOXES: Record<string, string> = { completed: '[x]', inProgress: '[>]' };
const isFailure = (value: string): boolean => value === 'failed' || value === 'declined';

function describeChange(
  { path, kind, diff }: FileChanges[number],
  folder: string,
  limits?: typeof FULL,
): Description {
  const title = shortPath(path, folder);
  if (kind.type === 'add') return { kind: 'write', title, lines: toLines(diff, '+', limits) };
  if (kind.type === 'delete') return { kind: 'edit', title, lines: toLines(diff, '-', limits) };
  return { kind: 'edit', title, lines: diffLines(diff, limits) };
}

const SHELL =
  /^(?:"[^"]*[\\/]|[^\s"]*)(?:powershell|pwsh|bash|zsh|sh)(?:\.exe)?"?(?: -No\w+)* -(?:Command|l?c) (.+)$/is;
/** Parts of one word: between " where some characters are doubled, between ', or alone. */
const PARTS = /"((?:[^"\\]|\\.)*)"|'([^']*)'|([^\s"']+)/gsy;

/** Codex wraps each command in a shell, which only makes it harder to read. */
export function unwrapCommand(command: string): string {
  const inner = SHELL.exec(command)?.[1];
  if (inner === undefined) return command;
  const parts = [...inner.matchAll(PARTS)];
  // Several words: the command was not quoted as a whole.
  if (parts.reduce((length, [part]) => length + part.length, 0) !== inner.length) return inner;
  return parts
    .map(([, double, single, plain]) =>
      double === undefined ? (single ?? plain ?? '') : double.replace(/\\([\\"$`])/g, '$1'),
    )
    .join('');
}

/** Only when it says itself which shell runs the command. */
function lookOfCodex(command: string, folder: string): Look {
  if (!SHELL.test(command)) return {};
  const [program = ''] = command.split(/ -(?:No|Command|l?c)/, 1);
  const shell = /powershell|pwsh/i.test(program) ? 'powershell' : 'bash';
  return lookOf(unwrapCommand(command), shell, folder);
}

function describeCommand(
  command: Extract<Item, { type: 'commandExecution' }>,
  folder: string,
): Description {
  const [action] = command.commandActions;
  const title = unwrapCommand(command.command);
  if (action && command.commandActions.length === 1) {
    if (action.type === 'read')
      return {
        kind: 'read',
        title: action.path ? shortPath(action.path, folder) : title,
        lines: [],
      };
    if (action.type === 'search')
      return { kind: 'search', title: action.query ?? title, lines: [] };
  }
  return { kind: 'run', title, lines: [] };
}

/** Turns the messages of Codex into the words of the work log. */
export class CodexReader {
  /** Codex asks to change files without repeating them: they are kept here. */
  readonly changes = new Map<string, FileChanges>();
  /** Tools that the person always allows in this conversation. */
  readonly allowedTools = new Set<string>();
  private readonly summaries = new WeakMap<Agent, { id: string; index: number }>();
  mainThread = '';
  private readonly log: Worklog;

  constructor(log: Worklog) {
    this.log = log;
  }

  /** Returns the end of the main turn, when this message is one. */
  read(method: string, params: unknown): { turnId: string } | null {
    switch (method) {
      case 'thread/started':
        this.readThread(params);
        break;
      case 'item/started':
        this.onItem(params, (agent, value) => this.start(agent, value));
        break;
      case 'item/completed':
        this.onItem(params, (agent, value) => this.finish(agent, value));
        break;
      case 'item/reasoning/summaryTextDelta': {
        const { data } = summaryDelta.safeParse(params);
        if (!data?.delta) break;
        const agent = this.agentFor(data.threadId);
        const index = data.summaryIndex ?? 0;
        const previous = this.summaries.get(agent);
        if (previous?.id !== data.itemId) this.log.beginThought(agent);
        else if (previous.index !== index) this.log.appendThought(agent, '\n');
        this.summaries.set(agent, { id: data.itemId, index });
        this.log.appendThought(agent, data.delta);
        break;
      }
      case 'item/agentMessage/delta': {
        const { data } = deltaEvent.safeParse(params);
        if (data?.threadId === this.mainThread) this.log.appendText(data.delta);
        break;
      }
      case 'turn/plan/updated':
        this.readPlan(params);
        break;
      case 'turn/completed':
        return this.readEnd(params);
      default:
        break;
    }
    return null;
  }

  agentFor(threadId: string): Agent {
    return threadId === this.mainThread
      ? this.log.lead
      : (this.log.agent(threadId) ?? this.log.addHelper(threadId, LEAD, ''));
  }

  private onItem(params: unknown, use: (agent: Agent, value: Item) => void): void {
    const { data } = itemEvent.safeParse(params);
    if (!data) return; // A kind of item that has nothing to show.
    const agent = this.agentFor(data.threadId);
    this.log.isWorking(agent);
    use(agent, data.item);
  }

  private readThread(params: unknown): void {
    const { data } = startedEvent.safeParse(params);
    if (data?.thread.parentThreadId == null) return;
    const { id, parentThreadId, agentNickname, model } = data.thread;
    const helper = this.log.addHelper(id, this.agentFor(parentThreadId).id, agentNickname ?? '');
    helper.model = model ?? helper.model;
  }

  private start(agent: Agent, value: Item): void {
    const { folder } = this.log.conversation;
    switch (value.type) {
      case 'reasoning':
        this.log.beginThought(agent);
        break;
      case 'agentMessage':
        this.log.finishThought(agent);
        if (agent.id === LEAD) this.log.beginText();
        break;
      case 'commandExecution':
        this.log.startActivity(agent, value.id, describeCommand(value, folder));
        break;
      case 'fileChange':
        this.changes.set(value.id, value.changes);
        value.changes.forEach((change, index) =>
          this.log.startActivity(agent, `${value.id}:${index}`, describeChange(change, folder)),
        );
        break;
      case 'mcpToolCall':
        this.log.startActivity(
          agent,
          value.id,
          describeTeamwork(value.server, value.tool, value.arguments) ?? {
            kind: 'tool',
            title: `${value.server}: ${value.tool}`,
            lines: toLines(JSON.stringify(value.arguments, null, 2) ?? ''),
          },
        );
        break;
      case 'imageGeneration': {
        const lines = toLines(value.revisedPrompt ?? '');
        this.log.startActivity(agent, value.id, { kind: 'tool', title: 'GPT Image', lines });
        break;
      }
      case 'imageView': {
        const title = shortPath(value.path, folder);
        this.log.startActivity(agent, value.id, { kind: 'read', title, lines: [] });
        break;
      }
      case 'webSearch':
        this.log.startActivity(agent, value.id, { kind: 'web', title: value.query, lines: [] });
        break;
      case 'collabAgentToolCall':
      case 'subAgentActivity':
        this.readHelper(agent, value);
        break;
    }
  }

  private finish(agent: Agent, value: Item): void {
    switch (value.type) {
      case 'reasoning':
        if (this.summaries.get(agent)?.id !== value.id)
          this.log.appendThought(agent, value.summary.join('\n'));
        this.summaries.delete(agent);
        this.log.finishThought(agent);
        break;
      case 'agentMessage':
        if (agent.id === LEAD) this.log.finishText(value.text);
        else this.log.recordText(agent, value.text);
        break;
      case 'commandExecution':
        this.log.finishActivity(
          value.id,
          isFailure(value.status),
          toLines(value.aggregatedOutput ?? ''),
        );
        break;
      case 'fileChange':
        this.changes.delete(value.id);
        value.changes.forEach((_, index) =>
          this.log.finishActivity(`${value.id}:${index}`, isFailure(value.status)),
        );
        break;
      case 'mcpToolCall':
        this.log.finishActivity(
          value.id,
          isFailure(value.status),
          toLines(value.error?.message ?? resultText(value.result?.content)),
        );
        break;
      case 'imageGeneration': {
        const text = [value.savedPath, value.revisedPrompt].filter(Boolean).join('\n');
        this.log.finishActivity(value.id, isFailure(value.status), toLines(text));
        break;
      }
      case 'imageView':
        this.log.finishActivity(value.id, false);
        break;
      case 'webSearch': {
        // The words of the search are only known at the end.
        const activity = this.log.activity(value.id);
        if (activity) activity.title = value.query;
        this.log.finishActivity(value.id, false);
        break;
      }
      case 'collabAgentToolCall':
      case 'subAgentActivity':
        this.readHelper(agent, value);
        break;
    }
  }

  private readHelper(
    agent: Agent,
    value: Extract<Item, { type: 'collabAgentToolCall' | 'subAgentActivity' }>,
  ): void {
    if (value.type === 'subAgentActivity') {
      const task = value.agentPath.split('/').at(-1)?.replaceAll('_', ' ') ?? '';
      const helper = this.log.addHelper(value.agentThreadId, agent.id, task);
      helper.model = value.model ?? helper.model;
      if (value.kind === 'completed' || value.kind === 'interrupted')
        this.log.finishThought(helper);
      if (value.kind === 'completed') helper.status = 'done';
      if (value.kind === 'interrupted') helper.status = 'paused';
      return;
    }
    if (value.tool !== 'spawnAgent') return;
    const task = value.prompt?.split('\n', 1)[0]?.slice(0, 80) ?? '';
    for (const id of value.receiverThreadIds) {
      const helper = this.log.addHelper(id, agent.id, task);
      helper.model = value.model ?? helper.model;
    }
    if (!this.log.activity(value.id)) {
      const lines = toLines(value.prompt ?? '');
      this.log.startActivity(agent, value.id, { kind: 'agent', title: task, lines });
      this.log.finishActivity(value.id, false);
    }
  }

  private readPlan(params: unknown): void {
    const { data } = planEvent.safeParse(params);
    if (!data) return;
    const id = `plan-${data.turnId}`;
    const lines: Line[] = data.plan.map((step) => ({
      mark: ' ',
      text: `${BOXES[step.status] ?? '[ ]'} ${step.step}`,
    }));
    if (!this.log.activity(id)) {
      this.log.startActivity(this.agentFor(data.threadId), id, { kind: 'plan', title: '', lines });
    }
    this.log.finishActivity(id, false, lines);
  }

  private readEnd(params: unknown): { turnId: string } | null {
    const { data } = turnEvent.safeParse(params);
    if (!data) return null;
    const { threadId, turn } = data;
    if (threadId !== this.mainThread) {
      const helper = this.log.agent(threadId);
      if (helper) this.log.finishThought(helper);
      if (helper) helper.status = turn.status === 'failed' ? 'failed' : 'done';
      return null;
    }
    if (turn.error?.codexErrorInfo === 'usageLimitExceeded') this.log.fallAsleep();
    this.log.endTurn(turn.status === 'failed' ? (turn.error?.message ?? 'Codex') : null);
    return { turnId: turn.id };
  }
}

const breakdown = z.object({
  totalTokens: z.number(),
  inputTokens: z.number(),
  cachedInputTokens: z.number(),
  outputTokens: z.number(),
});
type Breakdown = z.infer<typeof breakdown>;
const accountResult = z.object({ account: z.object({ type: z.string() }).nullable() });

const usageEvent = z.object({
  threadId: z.string(),
  tokenUsage: z.object({
    last: breakdown,
    total: breakdown,
    modelContextWindow: z.number().nullable(),
  }),
});
const compactedEvent = z.object({
  threadId: z.string(),
  item: z.object({ type: z.literal('contextCompaction') }),
});

const commandRequest = z.object({
  cwd: z.string().nullish(),
  threadId: z.string(),
  command: z.string().nullish(),
  reason: z.string().nullish(),
  networkApprovalContext: z.object({ host: z.string(), protocol: z.string() }).nullish(),
});
const fileRequest = z.object({
  threadId: z.string(),
  itemId: z.string(),
  grantRoot: z.string().nullish(),
});
const accessRequest = z.object({ threadId: z.string(), permissions: z.unknown().optional() });
const questionRequest = z.object({
  threadId: z.string(),
  questions: z.array(
    z.object({
      id: z.string(),
      header: z.string(),
      question: z.string(),
      isSecret: z.boolean(),
      options: z.array(z.object({ label: z.string(), description: z.string() })).nullable(),
    }),
  ),
});

const toolRequest = z.object({
  threadId: z.string(),
  serverName: z.string(),
  _meta: z.object({
    codex_approval_kind: z.literal('mcp_tool_call'),
    tool_name: z.string(),
    tool_params: z.unknown().optional(),
  }),
});

const DECISIONS: Record<Decision, string> = {
  once: 'accept',
  always: 'acceptForSession',
  refuse: 'decline',
  cancelled: 'cancel',
};

async function allowsTool(
  { threadId, serverName, _meta }: z.infer<typeof toolRequest>,
  host: Host,
  reader: CodexReader,
  signal: AbortSignal,
): Promise<boolean> {
  const title = `${serverName}: ${_meta.tool_name}`;
  if (reader.allowedTools.has(title)) return true;
  const lines = toLines(JSON.stringify(_meta.tool_params ?? {}, null, 2), ' ', FULL);
  const agent = reader.agentFor(threadId);
  const decision = await host.askPermission(agent.id, { kind: 'tool', title, lines }, true, signal);
  if (decision === 'always') reader.allowedTools.add(title);
  return decision === 'once' || decision === 'always';
}

/** Answers the requests of Codex with the decisions of the person. */
export async function answerCodex(
  method: string,
  params: unknown,
  host: Host,
  reader: CodexReader,
  signal: AbortSignal,
): Promise<unknown> {
  const { folder, approvals } = host.log.conversation;
  switch (method) {
    case 'item/commandExecution/requestApproval': {
      const request = commandRequest.parse(params);
      const { threadId, command, cwd, reason, networkApprovalContext: network } = request;
      if (!network && command && cwd && (await readsProject(unwrapCommand(command), cwd, folder)))
        return { decision: DECISIONS.once };
      const note = reason ? { note: reason } : {};
      const description: Description = network
        ? {
            kind: 'web',
            title: `${network.protocol}://${network.host}`,
            ...note,
            lines: toLines(command ?? ''),
          }
        : {
            kind: 'run',
            title: unwrapCommand(command ?? ''),
            ...note,
            ...(cwd && path.relative(folder, cwd) === '' ? lookOfCodex(command ?? '', folder) : {}),
            lines: [],
          };
      const agent = reader.agentFor(threadId);
      const decision = await host.askPermission(agent.id, description, true, signal);
      return { decision: DECISIONS[decision] };
    }
    case 'item/fileChange/requestApproval': {
      const { threadId, itemId, grantRoot } = fileRequest.parse(params);
      const wanted = reader.changes.get(itemId) ?? [];
      // Without its sandbox, Codex asks again for what the chosen mode already allows.
      const isAllowed =
        grantRoot == null &&
        wanted.every(({ kind }) => /^(?:add|update)$/.test(kind.type) && kind.move_path == null);
      if (
        isAllowed &&
        (await mayWrite(
          approvals,
          wanted.map((change) => change.path),
          folder,
        ))
      ) {
        return { decision: DECISIONS.once };
      }
      const changes = wanted.map((change) => describeChange(change, folder, FULL));
      const [first] = changes;
      const description: Description = {
        kind: changes.length === 1 && first ? first.kind : 'edit',
        title: changes.map(({ title }) => title).join('\n') || (grantRoot ?? folder),
        lines: changes.flatMap(({ lines }) => lines),
      };
      const agent = reader.agentFor(threadId);
      const decision = await host.askPermission(agent.id, description, true, signal);
      return { decision: DECISIONS[decision] };
    }
    case 'item/permissions/requestApproval': {
      const { threadId, permissions } = accessRequest.parse(params);
      const description: Description = {
        kind: 'tool',
        title: 'Codex',
        lines: toLines(JSON.stringify(permissions, null, 2) ?? '', ' ', FULL),
      };
      const agent = reader.agentFor(threadId);
      const decision = await host.askPermission(agent.id, description, true, signal);
      const isGranted = decision === 'once' || decision === 'always';
      return {
        permissions: isGranted ? permissions : {},
        scope: decision === 'always' ? 'session' : 'turn',
      };
    }
    case 'item/tool/requestUserInput': {
      const { threadId, questions } = questionRequest.parse(params);
      // A password must be typed in the program of its owner, never here.
      if (questions.some(({ isSecret }) => isSecret)) return { answers: {} };
      const items: QuestionItem[] = questions.map(({ header, question, options }) => ({
        header,
        question,
        multiSelect: false,
        options: options ?? [],
      }));
      const answers = await host.askQuestions(reader.agentFor(threadId).id, items, signal);
      return {
        answers: Object.fromEntries(
          questions.flatMap(({ id, question }) => {
            const answer = answers?.[question];
            return answer === undefined ? [] : [[id, { answers: [answer] }]];
          }),
        ),
      };
    }
    case 'mcpServer/elicitation/request': {
      const { data } = toolRequest.safeParse(params);
      // Tools may also ask questions of their own: they are not shown yet.
      const isAllowed = data !== undefined && (await allowsTool(data, host, reader, signal));
      return isAllowed
        ? { action: 'accept', content: {}, _meta: null }
        : { action: 'decline', content: null, _meta: null };
    }
    default:
      throw new RpcError(-32601, `${method} is not supported.`);
  }
}

/** Which calls to a tool are asked. Codex knows the ones that only read. */
const TOOL_APPROVALS: Record<Approvals, 'prompt' | 'auto' | 'writes' | 'approve'> = {
  ask: 'prompt',
  edits: 'prompt',
  auto: 'auto',
  plan: 'writes',
  all: 'approve',
};

const toCodexServers = (tools: Endpoint[], approvals: Approvals): Record<string, object> =>
  Object.fromEntries(
    tools.map(({ name, url, headers, asksItself }) => [
      name,
      {
        url,
        http_headers: headers,
        tool_timeout_sec: CALL_MS / 1000,
        default_tools_approval_mode: asksItself ? 'approve' : TOOL_APPROVALS[approvals],
      },
    ]),
  );

const codexConfig = z.object({
  config: z.object({
    plugins: z.record(z.string(), z.unknown()).nullish(),
    developer_instructions: z.string().nullish(),
  }),
});

/** Agents work without taking the mouse and the keyboard of the person. */
function withoutComputerUse(value: unknown): Record<string, object> {
  const plugins = Object.keys(codexConfig.safeParse(value).data?.config.plugins ?? {});
  return Object.fromEntries(
    plugins
      .filter((name) => name.includes('computer-use'))
      .map((name) => [name, { enabled: false }]),
  );
}

interface CodexMode {
  sandbox: 'read-only' | 'workspace-write' | 'danger-full-access';
  approvalPolicy: 'on-request' | 'never';
  developerInstructions?: string;
  approvalsReviewer: 'user' | 'auto_review';
}

/** Small models take a read-only sandbox for a refusal and give up. */
const HOW_TO_ASK = `The sandbox is read-only so that the user approves each change, not to forbid changes.
To create or edit a file, call apply_patch: the user is then asked.
To run a command that needs more than reading, request escalated permissions: the user is then asked.
Do not say that the workspace is read-only before the user has refused.`;

/** What is outside the sandbox is asked, or refused when nothing may change. */
const MODES: Record<Approvals, CodexMode> = {
  ask: {
    sandbox: 'read-only',
    approvalPolicy: 'on-request',
    approvalsReviewer: 'user',
    developerInstructions: HOW_TO_ASK,
  },
  edits: { sandbox: 'workspace-write', approvalPolicy: 'on-request', approvalsReviewer: 'user' },
  auto: {
    sandbox: 'workspace-write',
    approvalPolicy: 'on-request',
    approvalsReviewer: 'auto_review',
  },
  plan: { sandbox: 'read-only', approvalPolicy: 'never', approvalsReviewer: 'user' },
  all: { sandbox: 'danger-full-access', approvalPolicy: 'never', approvalsReviewer: 'user' },
};

/** Otherwise it sees "Ã©" instead of "é", and reports or "repairs" files that are right. */
const WINDOWS_READING = `Windows PowerShell shows the accents of UTF-8 files wrongly ("Ã©" instead of "é") although the files are right.
Read text files with "Get-Content -Encoding UTF8", and never report nor repair such signs before you have read the file this way.`;

/**
 * The closed space protects ".git". On Windows, a repository made inside belongs to another user,
 * and then every command of the project fails.
 */
const GIT_OUTSIDE = `Run the git commands that write (init, add, commit, switch, config…) with escalated permissions from the first one, never in the sandbox, and without any other command on the same line. Those that only read need nothing.`;

/** What the person wrote in the settings of Codex still counts. */
export function guideCodex(
  approvals: Approvals,
  value: unknown,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const own = codexConfig.safeParse(value).data?.config.developer_instructions;
  const parts = [
    own,
    MODES[approvals].developerInstructions,
    platform === 'win32' ? WINDOWS_READING : null,
    platform === 'win32' && (approvals === 'edits' || approvals === 'auto') ? GIT_OUTSIDE : null,
  ];
  return parts.filter(Boolean).join('\n\n') || null;
}

const LOCAL_PROVIDER = 'deskterity-local';
const LOAD = 'load';

const LOCAL_HOW_TO_ASK = `The user approves each change: write_file, edit_file and commands ask them by themselves.
To run a command that writes, or that needs the internet, call exec_command with sandbox_permissions "require_escalated".
Never say that the folder is read-only before the user has refused.`;

/** How a local AI acts, in each mode. */
const LOCAL_HOW_TO_ACT: Partial<Record<Approvals, string>> = {
  ask: LOCAL_HOW_TO_ASK,
  edits: `For git init, git config, git add, git commit and git switch, always call exec_command with sandbox_permissions "require_escalated", and only git commands on the line. Otherwise they fail with "Permission denied".`,
  auto: 'Your commands already have the right to write in the folder, and git too. Put each git command on its own line.',
};

/** Much shorter than the usual ones: a local model has little room, and reads slowly. */
const LOCAL_INSTRUCTIONS = `You are a coding agent working in the folder of the user, on their own computer.
Do the work with your tools instead of describing it, then check that it works.
Write short, plain answers, in the language of the user. They see the files on their screen: never copy a file in your answer, say in a few lines what you did.

To read a file, call read_file, always before you change it. To look around and run programs, call exec_command.
To create a file or replace all of it, call write_file. To change a part of a file, call edit_file.
Never write files with a command.

Never claim that something is done or tested when it is not.`;

/** For the models that cannot use tools. */
const TALK_INSTRUCTIONS = `You talk with the user and write short, plain answers, in their language.
You cannot read or change files, nor run anything. When the user asks for that, write the text or the code in your answer and tell them to copy it.
Never claim that you did something on the computer.`;

/** With a local AI, Codex uses settings of its own and no account. */
export function codexDriver(
  command: string,
  engine?: { ai: LocalAi; isOnline: boolean },
  /** Leads the program to one of the accounts of the person. */
  around = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => env,
): StartDriver {
  return (host): Driver => {
    const { conversation } = host.log;
    const reader = new CodexReader(host.log);
    const requests = new Map<RpcId, AbortController>();
    let stops = 0;
    let turnId: string | null = null;
    let endTurn: (() => void) | null = null;

    let canThink = true;
    let endSummary: ((isMade: boolean) => void) | null = null;

    /** The sums of each thread, helpers included. An old one starts with what it had. */
    const sums = new Map<string, Breakdown>();
    const count = (id: string, { last, total }: { last: Breakdown; total: Breakdown }): void => {
      // An old conversation gives its former sums before any new work.
      if (!sums.has(id) && !endTurn && !endSummary) {
        sums.set(id, total);
        return;
      }
      const from = (key: keyof Breakdown): number =>
        total[key] - (sums.get(id)?.[key] ?? total[key] - last[key]);
      // Codex counts what comes from the cache in what it reads.
      const cached = from('cachedInputTokens');
      const input = from('inputTokens') - cached;
      const { model } = host.log.agent(id) ?? host.log.lead;
      host.used({ model, input, cached, output: from('outputTokens') });
      sums.set(id, total);
    };

    const handlers: RpcHandlers = {
      onNotification: (method, params) => {
        if (method === 'serverRequest/resolved') {
          const { data } = z
            .object({ requestId: z.union([z.string(), z.number()]) })
            .safeParse(params);
          if (data) requests.get(data.requestId)?.abort();
          return;
        }
        if (method === 'account/rateLimits/updated') {
          const quota = parseCodexQuota(params);
          if (quota) host.quota(quota);
          return;
        }
        if (method === 'thread/tokenUsage/updated') {
          const { data } = usageEvent.safeParse(params);
          const size = data?.tokenUsage.modelContextWindow;
          if (data) count(data.threadId, data.tokenUsage);
          if (data?.threadId === reader.mainThread && size) {
            host.context({ used: data.tokenUsage.last.totalTokens, size });
          }
          return;
        }
        if (method === 'turn/completed' && endSummary) {
          const { data } = turnEvent.safeParse(params);
          if (data?.threadId !== reader.mainThread) return;
          endSummary(data.turn.status === 'completed');
          endSummary = null;
          return;
        }
        if (!endSummary && method === 'item/completed') {
          // Codex also makes one by itself when a single request fills everything.
          const { data } = compactedEvent.safeParse(params);
          if (data?.threadId === reader.mainThread) host.log.summarized();
        }
        if (reader.read(method, params)) {
          turnId = null;
          endTurn?.();
          host.turnEnded();
        }
        host.changed();
      },
      onRequest: async (method, params, id) => {
        const controller = new AbortController();
        requests.set(id, controller);
        try {
          return await answerCodex(method, params, host, reader, controller.signal);
        } finally {
          requests.delete(id);
        }
      },
      onExit: (problem) => {
        endTurn?.();
        endSummary?.(false);
        host.ended(problem);
      },
    };
    const usual = around(surroundings(conversation.folder));
    const env = engine
      ? { ...usual, CODEX_HOME: engine.ai.configure(conversation.approvals) }
      : usual;
    const rpc = new RpcProcess(command, ['app-server'], conversation.folder, handlers, env);

    /** Otherwise ChatGPT shows the beginning of the first message: the instructions of Deskterity. */
    const name = async (): Promise<void> => {
      const { title } = conversation;
      // A local AI keeps its conversations apart: no other app lists them.
      if (engine || host.isOnce || title === '' || title === conversation.named) return;
      await rpc.call('thread/name/set', { threadId: reader.mainThread, name: title });
      conversation.named = title;
    };

    const open = async (): Promise<void> => {
      // Needed to change the settings of a running turn.
      const capabilities = { experimentalApi: true, requestAttestation: false };
      await rpc.call('initialize', { clientInfo: CLIENT, capabilities });
      rpc.notify('initialized');
      if (engine && !engine.isOnline) {
        host.log.startActivity(host.log.lead, LOAD, { kind: 'load', title: '', lines: [] });
        host.changed();
      }
      const ready = await engine?.ai.prepare(conversation.model, engine.isOnline);
      if (ready) host.log.finishActivity(LOAD, false);
      canThink = ready?.canThink ?? true;
      const mode = MODES[conversation.approvals];
      const codexSettings = await rpc.call('config/read', {}).catch(() => null);
      const settings = {
        cwd: conversation.folder,
        ...mode,
        developerInstructions: guideCodex(conversation.approvals, codexSettings),
        config: {
          mcp_servers: toCodexServers(host.tools, conversation.approvals),
          plugins: withoutComputerUse(codexSettings),
          // Deskterity gives the notes of the project to every AI: Codex would have them twice.
          project_doc_max_bytes: 0,
          ...(ready
            ? {
                model_context_window: ready.context,
                model_providers: {
                  [LOCAL_PROVIDER]: {
                    name: 'Deskterity',
                    base_url: ready.address,
                    wire_api: 'responses',
                    stream_idle_timeout_ms: LOADING_MS,
                  },
                },
              }
            : {}),
        },
        ...(ready
          ? {
              model: ready.model,
              modelProvider: LOCAL_PROVIDER,
              baseInstructions: ready.onlyTalks ? TALK_INSTRUCTIONS : LOCAL_INSTRUCTIONS,
              developerInstructions: ready.onlyTalks
                ? null
                : (LOCAL_HOW_TO_ACT[conversation.approvals] ?? null),
              // Only the models of OpenAI judge the risk: here the person does.
              approvalsReviewer: 'user',
            }
          : {}),
        ...(ready || conversation.model === DEFAULT_MODEL ? {} : { model: conversation.model }),
      };
      const result = threadResult.parse(
        conversation.sessionId === null
          ? await rpc.call('thread/start', { ...settings, ephemeral: host.isOnce === true })
          : await rpc.call(isBorrowed(conversation) ? 'thread/fork' : 'thread/resume', {
              ...settings,
              threadId: conversation.sessionId,
              excludeTurns: true,
            }),
      );
      reader.mainThread = result.thread.id;
      if (conversation.sessionId !== result.thread.id) delete conversation.named;
      conversation.sessionId = result.thread.id;
      // A title is worth no failure: an older Codex may not know how.
      await name().catch(() => undefined);
      host.log.lead.model = ready?.label ?? result.model;
      host.changed();
      if (ready) return;
      const { data } = accountResult.safeParse(
        await rpc.call('account/read', {}).catch(() => null),
      );
      if (data?.account) host.billing(data.account.type === 'chatgpt' ? 'subscription' : 'api');
    };
    const readQuota = async (): Promise<void> => {
      if (engine) return;
      const limits = await rpc.call('account/rateLimits/read', {}).catch(() => null);
      const quota = parseCodexQuota(limits);
      if (quota) host.quota(quota, true);
    };
    const opened = open();
    opened.catch((error: Error) => {
      host.ended(error.message);
      rpc.close();
    });

    const inputFor = (text: string, pictures: Picture[]) => {
      // The small open models are often blind: they would refuse the whole message.
      const seen = engine ? [] : pictures.map((one) => ({ type: 'localImage', path: one.path }));
      return [...seen, { type: 'text', text, text_elements: [] }];
    };
    const queue = new TurnQueue<{ text: string; pictures: Picture[] }>(async (turn, isWanted) => {
      const { text, pictures } = turn;
      host.log.isWorking(host.log.lead);
      try {
        await opened;
        await readQuota();
        if (!isWanted()) {
          host.log.endTurn(null);
          host.changed();
          return;
        }
        const ended = new Promise<void>((resolve) => {
          endTurn = resolve;
        });
        const result = await rpc.call('turn/start', {
          threadId: reader.mainThread,
          input: inputFor(text, pictures),
          ...(!engine && canThink ? { summary: 'auto' } : {}),
          ...(host.effort === 'auto' || !canThink ? {} : { effort: host.effort }),
        });
        // A very short turn may already be over.
        if (endTurn) turnId = turnResult.parse(result).turn.id;
        if (turnId !== null && !isWanted())
          await rpc.call('turn/interrupt', { threadId: reader.mainThread, turnId });
        await ended;
      } catch (error) {
        host.log.endTurn(error instanceof Error ? error.message : String(error));
        host.changed();
      } finally {
        endTurn = null;
        turnId = null;
      }
    });

    return {
      send: (text, pictures = [], busy) => {
        // What was said first is read first.
        if (!busy || turnId === null || queue.hasWaiting) return queue.push({ text, pictures });
        const before = stops;
        void rpc
          .call('turn/steer', {
            threadId: reader.mainThread,
            expectedTurnId: turnId,
            input: inputFor(text, pictures),
          })
          .catch((error) => {
            // The turn may have ended, or this server may predate steering.
            if (before === stops && error instanceof RpcError) queue.push({ text, pictures });
          });
      },
      interrupt: async () => {
        stops += 1;
        queue.clear();
        if (turnId !== null) {
          await rpc.call('turn/interrupt', { threadId: reader.mainThread, turnId });
        }
      },
      judge: async () => {
        // Only the models of OpenAI judge the risk.
        if (engine || turnId === null) return;
        await rpc.call('turn/settings/update', {
          threadId: reader.mainThread,
          turnId,
          approvalsReviewer: MODES.auto.approvalsReviewer,
        });
      },
      compact: async () => {
        await opened;
        const ended = new Promise<boolean>((resolve) => {
          endSummary = resolve;
        });
        try {
          await rpc.call('thread/compact/start', { threadId: reader.mainThread });
        } catch (error) {
          endSummary = null;
          throw error;
        }
        return ended;
      },
      rename: async () => {
        await opened;
        await name();
      },
      close: () => rpc.close(),
    };
  };
}
