import path from 'node:path';
import { z } from 'zod';
import {
  DEFAULT_MODEL,
  type ActivityKind,
  type Approvals,
  type Conversation,
  type Line,
  type QuestionItem,
  type Quota,
} from '../../shared/protocol.ts';
import {
  describeTeamwork,
  diffTexts,
  lookOf,
  resultText,
  shortPath,
  toLines,
  type Description,
  type Look,
  FULL,
} from '../describe.ts';
import { CLIENT } from '../client.ts';
import type { Driver, Endpoint, Host, Picture, StartDriver } from '../driver.ts';
import { RpcError, RpcProcess, TurnQueue } from '../rpc.ts';
import { isItsOwn } from '../outside.ts';
import { isPublicPage, mayWrite } from '../reading.ts';
import { surroundings } from '../surroundings.ts';
import type { Worklog } from '../worklog.ts';

/**
 * The Agent Client Protocol, an open standard: Antigravity speaks it, and so do
 * other agents. Only the parts used here are described.
 */
const toolContent = z.union([
  z.object({
    type: z.literal('content'),
    content: z.object({ type: z.string(), text: z.string().optional() }),
  }),
  z.object({
    type: z.literal('diff'),
    path: z.string(),
    oldText: z.string().nullish(),
    newText: z.string(),
  }),
  z.object({ type: z.string() }),
]);
const toolCall = z.object({
  toolCallId: z.string(),
  title: z.string().nullish(),
  kind: z.string().nullish(),
  status: z.string().nullish(),
  content: z.array(toolContent).nullish(),
  locations: z.array(z.object({ path: z.string() })).nullish(),
  rawInput: z.unknown().optional(),
  rawOutput: z.unknown().optional(),
});
type ToolCall = z.infer<typeof toolCall>;
type ToolContent = z.infer<typeof toolContent>;

const sessionUpdate = z.discriminatedUnion('sessionUpdate', [
  z.object({
    sessionUpdate: z.enum(['agent_message_chunk', 'agent_thought_chunk']),
    content: z.object({ type: z.string(), text: z.string().optional() }),
  }),
  toolCall.extend({ sessionUpdate: z.literal('tool_call') }),
  toolCall.extend({ sessionUpdate: z.literal('tool_call_update') }),
  z.object({
    sessionUpdate: z.literal('plan'),
    entries: z.array(z.object({ content: z.string(), status: z.string().nullish() })),
  }),
]);

const KINDS: Record<string, ActivityKind> = {
  read: 'read',
  edit: 'edit',
  delete: 'edit',
  move: 'edit',
  search: 'search',
  execute: 'run',
  fetch: 'web',
  think: 'plan',
};
const BOXES: Record<string, string> = { completed: '[x]', in_progress: '[>]' };

const isDiff = (content: ToolContent): content is Extract<ToolContent, { newText: string }> =>
  content.type === 'diff' && 'newText' in content;

const commandInput = z.object({ command: z.string(), cwd: z.string().optional() });
const upperCommandInput = z.object({ CommandLine: z.string(), Cwd: z.string().optional() });

/** The real command and its folder, when the program gives them apart from its title. */
function runOf(rawInput: unknown): { command: string; cwd: string | undefined } | undefined {
  const { data: lower } = commandInput.safeParse(rawInput);
  if (lower) return { command: lower.command, cwd: lower.cwd };
  const { data: upper } = upperCommandInput.safeParse(rawInput);
  return upper && { command: upper.CommandLine, cwd: upper.Cwd };
}
const commandOf = (rawInput: unknown): string | undefined => runOf(rawInput)?.command;

/** What Antigravity says that a command is for. */
const purpose = z.object({
  toolSummary: z.string().trim().min(1).max(200).optional().catch(undefined),
  toolAction: z.string().trim().min(1).max(200).optional().catch(undefined),
});

/** Only a command of the project folder itself can be checked. */
function lookOfRun(rawInput: unknown, folder: string): Look {
  const run = runOf(rawInput);
  if (!run || path.relative(folder, path.resolve(folder, run.cwd ?? '')) !== '') return {};
  return lookOf(run.command, process.platform === 'win32' ? 'powershell' : 'bash', folder);
}

/** Some programs write "/C:/folder" for "C:/folder". */
const plainPath = (file: string): string => file.replace(/^\/(?=[a-z]:[\\/])/i, '');

/** How Antigravity describes a call to an MCP tool. */
const mcpInput = z.object({
  ServerName: z.string(),
  ToolName: z.string(),
  Arguments: z.unknown().optional(),
});

const showInput = (input: unknown, limits?: typeof FULL): Line[] =>
  toLines(JSON.stringify(input ?? {}, null, 2), ' ', limits);

/** Every address in what the program tells about a call. */
const addressesIn = (input: unknown): string[] =>
  JSON.stringify(input ?? '').match(/https?:\/\/[^\s"'\\<>]+/g) ?? [];

/** Searching and reading public pages changes nothing: it is not asked. */
export function isReadingWeb({ kind, title, rawInput }: ToolCall): boolean {
  if (mcpInput.safeParse(rawInput).success || commandOf(rawInput) !== undefined) return false;
  const addresses = addressesIn([title, rawInput]);
  if (kind === 'search') return addresses.every(isPublicPage);
  return kind === 'fetch' && addresses.length > 0 && addresses.every(isPublicPage);
}

export function describeToolCall(
  call: ToolCall,
  folder: string,
  limits?: typeof FULL,
): Description {
  const { data: mcp } = mcpInput.safeParse(call.rawInput);
  if (mcp) {
    const teamwork = describeTeamwork(mcp.ServerName, mcp.ToolName, mcp.Arguments);
    if (teamwork) return { ...teamwork, lines: outputOf(call) ?? teamwork.lines };
    const title = `${mcp.ServerName}: ${mcp.ToolName}`;
    return { kind: 'tool', title, lines: outputOf(call) ?? showInput(mcp.Arguments, limits) };
  }
  const kind = KINDS[call.kind ?? ''] ?? 'tool';
  const diffs = (call.content ?? []).filter(isDiff);
  if (diffs.length > 0) {
    return {
      kind: diffs.every(({ oldText }) => oldText == null) ? 'write' : 'edit',
      title: diffs.map(({ path }) => shortPath(path, folder)).join('\n'),
      lines: diffs.flatMap(({ oldText, newText }) => diffTexts(oldText ?? '', newText, limits)),
    };
  }
  const file = call.locations?.[0]?.path;
  const isFile = kind === 'read' || kind === 'edit';
  const title =
    (kind === 'run' ? commandOf(call.rawInput) : undefined) ??
    (isFile && file !== undefined ? shortPath(file, folder) : (call.title ?? ''));
  // What cannot be read by its title alone is shown as it was given.
  const isUnclear = kind === 'tool' || (kind === 'run' && commandOf(call.rawInput) === undefined);
  const input = isUnclear && call.rawInput != null ? showInput(call.rawInput, limits) : [];
  const { data: why } = purpose.safeParse(call.rawInput);
  const note = why?.toolSummary ?? why?.toolAction;
  return {
    kind,
    title,
    ...(kind === 'run' && note !== undefined ? { note } : {}),
    ...(kind === 'run' ? lookOfRun(call.rawInput, folder) : {}),
    lines: outputOf(call) ?? input,
  };
}

function outputOf(call: ToolCall): Line[] | undefined {
  const text = (call.content ?? [])
    .map((part) => ('content' in part ? (part.content.text ?? '') : ''))
    .filter(Boolean)
    .join('\n');
  if (text) return toLines(resultText(text));
  return typeof call.rawOutput === 'string' ? toLines(call.rawOutput) : undefined;
}

/** Turns the messages of an ACP agent into the words of the work log. */
export class AcpReader {
  private readonly log: Worklog;
  /** Tools that the person always allows in this conversation. */
  readonly allowedTools = new Set<string>();
  private readonly calls = new Map<string, ToolCall>();
  private plans = 0;

  constructor(log: Worklog) {
    this.log = log;
  }

  read(update: unknown): void {
    const { data } = sessionUpdate.safeParse(update);
    if (!data) return; // A kind of update that has nothing to show.
    this.log.isWorking(this.log.lead);
    switch (data.sessionUpdate) {
      case 'agent_thought_chunk':
        if (data.content.type === 'text' && data.content.text) {
          this.log.finishText();
          this.log.appendThought(this.log.lead, data.content.text);
        }
        break;
      case 'agent_message_chunk':
        if (data.content.text) this.log.appendText(data.content.text);
        break;
      case 'tool_call':
      case 'tool_call_update':
        this.log.finishText();
        this.show(data);
        break;
      case 'plan': {
        this.log.finishText();
        const id = `plan-${++this.plans}`;
        const lines: Line[] = data.entries.map((entry) => ({
          mark: ' ',
          text: `${BOXES[entry.status ?? ''] ?? '[ ]'} ${entry.content}`,
        }));
        this.log.startActivity(this.log.lead, id, { kind: 'plan', title: '', lines });
        this.log.finishActivity(id, false);
        break;
      }
    }
  }

  /** Updates only repeat what changed: the rest comes from the messages before. */
  private merge(call: ToolCall): ToolCall {
    const before = this.calls.get(call.toolCallId);
    const known = Object.entries(call).filter(([, value]) => value != null);
    const merged = { ...before, ...Object.fromEntries(known) } as ToolCall;
    this.calls.set(call.toolCallId, merged);
    return merged;
  }

  /** What a call writes. Nothing when it could also do something else. */
  filesOf(update: ToolCall): string[] {
    const { kind, content, locations, rawInput } = this.merge(update);
    const isTool = mcpInput.safeParse(rawInput).success;
    if (kind !== 'edit' || isTool || commandOf(rawInput) !== undefined) return [];
    const files = [...(content ?? []).filter(isDiff), ...(locations ?? [])].map(({ path }) => path);
    return [...new Set(files.map(plainPath))];
  }

  show(update: ToolCall): Description {
    const call = this.merge(update);
    const id = call.toolCallId;
    const description = describeToolCall(call, this.log.conversation.folder);
    this.log.finishThought(this.log.lead);
    const activity = this.log.activity(id);
    if (activity) Object.assign(activity, description);
    else this.log.startActivity(this.log.lead, id, description);
    if (call.status === 'completed' || call.status === 'failed') {
      this.log.finishActivity(id, call.status === 'failed');
      this.calls.delete(id);
    }
    // The screen shows the start, a request shows everything.
    return describeToolCall(call, this.log.conversation.folder, FULL);
  }
}

/** News about the session itself, that is not work. */
const sessionNews = z.discriminatedUnion('sessionUpdate', [
  z.object({ sessionUpdate: z.literal('usage_update'), used: z.number(), size: z.number() }),
  z.object({
    sessionUpdate: z.literal('available_commands_update'),
    availableCommands: z.array(z.object({ name: z.string() })),
  }),
]);

const permissionRequest = z.object({
  toolCall,
  options: z.array(z.object({ optionId: z.string(), name: z.string(), kind: z.string() })),
});

const choice = z.object({ const: z.string(), title: z.string().optional() });
const field = z.object({
  type: z.string(),
  title: z.string().optional(),
  description: z.string().optional(),
  enum: z.array(z.string()).optional(),
  oneOf: z.array(choice).optional(),
  items: z
    .object({ enum: z.array(z.string()).optional(), anyOf: z.array(choice).optional() })
    .optional(),
});
type Field = z.infer<typeof field>;
const formRequest = z.object({
  mode: z.literal('form'),
  message: z.string(),
  requestedSchema: z.object({ properties: z.record(z.string(), field) }),
});

const choicesOf = ({ type, oneOf, items, enum: values }: Field): z.infer<typeof choice>[] => {
  if (type === 'boolean') return [{ const: 'true' }, { const: 'false' }];
  const found = oneOf ?? items?.anyOf;
  return found ?? (values ?? items?.enum ?? []).map((value) => ({ const: value }));
};

function toAnswer(property: Field, answer: string): unknown {
  const choices = choicesOf(property);
  const valueOf = (label: string): string =>
    choices.find((one) => (one.title ?? one.const) === label)?.const ?? label;
  switch (property.type) {
    case 'array':
      return answer.split(', ').map(valueOf);
    case 'boolean':
      return valueOf(answer) === 'true';
    case 'number':
    case 'integer':
      return Number(answer);
    default:
      return valueOf(answer);
  }
}

/** Files of the project, or its own notes, when the mode lets it write. */
async function isFree(files: string[], { approvals, folder }: Conversation): Promise<boolean> {
  const others = files.filter((file) => !path.isAbsolute(file) || !isItsOwn(file, 'gemini'));
  if (others.length > 0) return mayWrite(approvals, others, folder);
  return files.length > 0 && (approvals === 'edits' || approvals === 'auto');
}

/** Answers the requests of the agent with the decisions of the person. */
export async function answerAcp(
  method: string,
  params: unknown,
  host: Host,
  reader: AcpReader,
): Promise<unknown> {
  const { log } = host;
  if (method === 'session/request_permission') {
    const request = permissionRequest.parse(params);
    log.finishText();
    const description = reader.show(request.toolCall);
    // The protocol does not say how long its own "always" lasts. For MCP tools, it
    // is remembered here, for this conversation only.
    const { data: mcp } = mcpInput.safeParse(request.toolCall.rawInput);
    const isTool = mcp !== undefined;
    const asksItself = host.tools.some((tool) => tool.asksItself && tool.name === mcp?.ServerName);
    const decision =
      log.conversation.approvals === 'all' ||
      isReadingWeb(request.toolCall) ||
      (isTool && (asksItself || reader.allowedTools.has(description.title))) ||
      (await isFree(reader.filesOf(request.toolCall), log.conversation))
        ? 'once'
        : await host.askPermission(log.lead.id, description, isTool);
    if (isTool && decision === 'always') reader.allowedTools.add(description.title);
    if (decision === 'cancelled') return { outcome: { outcome: 'cancelled' } };
    const wanted = decision === 'refuse' ? 'reject_once' : 'allow_once';
    const option = request.options.find(({ kind }) => kind === wanted);
    return {
      outcome: option
        ? { outcome: 'selected', optionId: option.optionId }
        : { outcome: 'cancelled' },
    };
  }
  if (method === 'elicitation/create') {
    const { data } = formRequest.safeParse(params);
    if (!data) return { action: 'decline' };
    const fields = Object.entries(data.requestedSchema.properties);
    const questionOf = (property: Field): string =>
      property.description ?? property.title ?? data.message;
    const items: QuestionItem[] = fields.map(([, property]) => ({
      header: property.title ?? '',
      question: questionOf(property),
      multiSelect: property.type === 'array',
      options: choicesOf(property).map((one) => ({
        label: one.title ?? one.const,
        description: '',
      })),
    }));
    log.finishText();
    const answers = await host.askQuestions(log.lead.id, items);
    if (answers === null) return { action: 'cancel' };
    const content = fields.flatMap(([key, property]) => {
      const answer = answers[questionOf(property)];
      return answer === undefined ? [] : [[key, toAnswer(property, answer)]];
    });
    return { action: 'accept', content: Object.fromEntries(content) };
  }
  throw new RpcError(-32601, `${method} is not supported.`);
}

const capabilities = z.object({
  agentCapabilities: z.object({ promptCapabilities: z.object({ image: z.boolean().optional() }) }),
});
const sessionResult = z.object({
  sessionId: z.string().optional(),
  configOptions: z
    .array(
      z.object({
        id: z.string(),
        currentValue: z.union([z.string(), z.boolean()]),
        options: z
          .array(z.object({ value: z.string() }))
          .nullish()
          .catch(null),
      }),
    )
    .nullish(),
});
const promptResult = z.object({
  stopReason: z.string(),
  usage: z
    .object({
      inputTokens: z.number(),
      outputTokens: z.number(),
      cachedReadTokens: z.number().nullish(),
      cachedWriteTokens: z.number().nullish(),
    })
    .nullish()
    .catch(null),
});

const toAcpServer = ({ name, url, headers }: Endpoint): object => ({
  type: 'http',
  name,
  url,
  headers: Object.entries(headers).map(([key, value]) => ({ name: key, value })),
});

const MODES: Record<Approvals, string> = {
  ask: 'default',
  edits: 'accept-edits',
  auto: 'auto',
  plan: 'plan',
  // The protocol has no such mode: Deskterity answers yes in place of the person.
  all: 'accept-edits',
};

/** An older Windows has no closed space for Antigravity, that then cannot judge by itself. */
function modeAmong(
  options: z.infer<typeof sessionResult>['configOptions'],
  { approvals }: Conversation,
): string {
  const known = options?.find(({ id }) => id === 'mode')?.options;
  const isMissing = known?.length && !known.some(({ value }) => value === MODES[approvals]);
  return approvals === 'auto' && isMissing ? MODES.edits : MODES[approvals];
}

export function acpDriver(
  command: string,
  argsFor: (approvals: Approvals) => string[],
  readQuota: () => Promise<Quota | null>,
): StartDriver {
  return (host): Driver => {
    const { conversation } = host.log;
    /** The words of a summary are for the AI, not for the person. */
    let isMuted = false;
    let canCompact = true;
    let canSee = false;
    const reader = new AcpReader(host.log);
    const rpc = new RpcProcess(
      command,
      argsFor(conversation.approvals),
      conversation.folder,
      {
        onNotification: (method, params) => {
          if (method !== 'session/update') return;
          const update = (params as { update?: unknown } | null)?.update;
          const { data } = sessionNews.safeParse(update);
          if (data?.sessionUpdate === 'usage_update') {
            if (data.used > 0) host.context({ used: data.used, size: data.size });
          } else if (data) {
            canCompact = data.availableCommands.some(({ name }) => name === 'compact');
          } else if (!isMuted) {
            reader.read(update);
            host.changed();
          }
        },
        onRequest: (method, params) => answerAcp(method, params, host, reader),
        onExit: (problem) => host.ended(problem),
      },
      surroundings(conversation.folder),
    );

    const configure = async (configId: string, value: string): Promise<void> => {
      const { sessionId } = conversation;
      await rpc.call('session/set_config_option', { sessionId, configId, value });
    };
    const open = async (): Promise<void> => {
      const hello = await rpc.call('initialize', {
        protocolVersion: 1,
        clientInfo: CLIENT,
        clientCapabilities: { elicitation: { form: {} } },
      });
      canSee =
        capabilities.safeParse(hello).data?.agentCapabilities.promptCapabilities.image === true;
      const place = { cwd: conversation.folder, mcpServers: host.tools.map(toAcpServer) };
      const { sessionId } = conversation;
      const result = sessionResult.parse(
        sessionId === null
          ? await rpc.call('session/new', place)
          : await rpc.call('session/resume', { ...place, sessionId }),
      );
      conversation.sessionId = result.sessionId ?? sessionId;
      const has = (option: string): boolean =>
        result.configOptions?.some(({ id }) => id === option) ?? false;
      // Never works in a mode that the person did not choose.
      if (has('mode')) await configure('mode', modeAmong(result.configOptions, conversation));
      else if (conversation.approvals !== 'ask') throw new Error('This AI has no such mode.');
      const current = result.configOptions?.find(({ id }) => id === 'model')?.currentValue;
      if (conversation.model !== DEFAULT_MODEL) await configure('model', conversation.model);
      // The levels depend on the model, so they come after it.
      if (host.effort !== 'auto' && has('thought_level')) {
        await configure('thought_level', host.effort);
      }
      host.log.lead.model =
        conversation.model === DEFAULT_MODEL ? String(current ?? '') || null : conversation.model;
      host.changed();
    };
    const opened = open();
    opened.catch((error: Error) => {
      host.ended(error.message);
      rpc.close();
    });

    const ask = async (text: string, pictures: Picture[] = []): Promise<string> => {
      const { sessionId } = conversation;
      const seen = canSee ? pictures : [];
      const prompt = [
        ...seen.map(({ type, data }) => ({ type: 'image', mimeType: type, data })),
        { type: 'text', text },
      ];
      const result = await rpc.call('session/prompt', { sessionId, prompt });
      const { stopReason, usage } = promptResult.parse(result);
      if (usage) {
        host.used({
          model: null,
          input: usage.inputTokens + (usage.cachedWriteTokens ?? 0),
          cached: usage.cachedReadTokens ?? 0,
          output: usage.outputTokens,
        });
      }
      return stopReason;
    };

    let isAsking = false;
    const queue = new TurnQueue<{ text: string; pictures: Picture[] }>(async (turn, isWanted) => {
      try {
        await opened;
        const start = await readQuota();
        if (start) {
          host.quota(start, true);
          // The account of Google has a quota: it is not paid by use.
          host.billing('subscription');
        }
        if (!isWanted()) {
          host.log.endTurn(null);
          return;
        }
        isAsking = true;
        const stopReason = await ask(turn.text, turn.pictures);
        host.log.finishText();
        const isNormal = stopReason === 'end_turn' || stopReason === 'cancelled';
        host.log.endTurn(isNormal ? null : stopReason);
      } catch (error) {
        host.log.endTurn(error instanceof Error ? error.message : String(error));
      } finally {
        isAsking = false;
      }
      host.turnEnded();
      host.changed();
      void readQuota().then((quota) => quota && host.quota(quota));
    });

    return {
      send: (text, pictures = []) => queue.push({ text, pictures }),
      interrupt: async () => {
        queue.clear();
        if (isAsking) rpc.notify('session/cancel', { sessionId: conversation.sessionId });
      },
      judge: () => configure('mode', MODES.auto),
      compact: async () => {
        await opened;
        if (!canCompact) return false;
        isMuted = true;
        try {
          return (await ask('/compact')) === 'end_turn';
        } finally {
          isMuted = false;
        }
      },
      close: () => rpc.close(),
    };
  };
}
