import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { isFaraway } from './computer.ts';
import { isDeepStrictEqual } from 'node:util';
import {
  accountIn,
  DEFAULT_MODEL,
  hasSeveral,
  MAIN_ACCOUNT,
  type AccountChoice,
  type Activity,
  type ActivityKind,
  type Approvals,
  type Attachment,
  type ClientMessage,
  type Billing,
  type Choice,
  type Context,
  type Conversation,
  type Effort,
  type Errand,
  type Media,
  type Pending,
  type ProviderId,
  type QuestionItem,
  type Quota,
  type QuotaWindow,
  type Task,
  type Teammate,
  type Untold,
  type Usage,
} from '../shared/protocol.ts';
import { listFiles, type Enclosure } from './attachments.ts';
import { BRANDS, introduce } from './crew.ts';
import type { Description } from './describe.ts';
import { isBorrowed, isForgotten } from './driver.ts';
import type {
  Decision,
  Driver,
  Endpoint,
  Host,
  NewPending,
  Picture,
  StartDriver,
  Work,
} from './driver.ts';
import { handover, sign } from './handover.ts';
import type { Team } from './team.ts';
import { Worklog } from './worklog.ts';

const IDLE_BEFORE_CLOSING_MS = 10 * 60_000;

type Reply = Extract<ClientMessage, { type: 'answer' | 'decide' }>;

/** What the person gives with a message: what the page shows, and what the AI receives. */
export interface Given {
  files: Attachment[];
  enclosures: Enclosure[];
  /** Deskterity writes in the place of the person: what else the AI must know, or nothing. */
  own?: string;
}

/** A message, as the AI receives it. */
interface Letter {
  text: string;
  pictures: Picture[];
  /** The words of the person alone. */
  said: string;
  /** How many messages came before it. */
  place: number;
}

const JUST_NOW_MS = 60_000;

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

interface Waiting {
  pending: Pending;
  /** Null when the question is cancelled. */
  resolve: (reply: Reply | null) => void;
}

export interface SessionOptions {
  start: StartDriver;
  /** The conversation that the person reads, when this one is only a desk of it. */
  main?: Conversation;
  /** The tools that are ready right now. */
  tools: () => Endpoint[];
  /** What the AI must know before the first message, and again when it changes. */
  guide?: () => string;
  /** How full a conversation gets, in percent, before its summary. Null when never. */
  summaryAt?: () => number | null;
  /** The level that the model really has, for the one that the person wants. */
  effort?: (conversation: Conversation) => Effort;
  /** A single question, outside of the conversations. */
  isOnce?: boolean;
  /** Finds the media that an action made or read. */
  collect: (activity: Activity, project: string) => Promise<Media[]>;
  /** Where a file of the person is kept. */
  pathOf?: (file: Attachment) => string;
  /** An action is over: the files may have changed. */
  onFinished?: (agentId: string, activity: Activity) => void;
  onChange: () => void;
  onQuota: (quota: Quota) => void;
  onBilling?: (billing: Billing) => void;
  /** Gives the price of some work, in US dollars. Null when nobody knows it. */
  onUsed?: (work: Work) => number | null;
}

/** The hour of a reset may move a little from one reading to the next. */
const RESET_MS = 10 * 60_000;

const REVIEW_REMINDER = `<reminder>
The teammate for "review" has not checked this work, and the user counts on it. Unless the user refused a check, ask it now, then have the problems fixed once.
Then tell the user in a few sentences what the check found and what changed. Do not repeat the rest, nor mention this reminder.
</reminder>`;
/** A word changed in a file needs no check. */
const MANY_EDITS = 3;

/** Files were made for the last request, or changed more than a little. */
function hasMadeWork({ agents, messages }: Conversation): boolean {
  const since = messages.findLast(({ from, teammate }) => from === 'user' && !teammate)?.at ?? 0;
  const done = agents
    .flatMap(({ activities }) => activities)
    .filter(
      ({ kind, state, endedAt }) => kind !== 'think' && state === 'ok' && (endedAt ?? 0) >= since,
    );
  const count = (wanted: ActivityKind): number => done.filter(({ kind }) => kind === wanted).length;
  return count('write') > 0 || count('edit') >= MANY_EDITS;
}

/** Runs one conversation: starts its AI when needed and holds its questions. */
export class Session {
  readonly log: Worklog;
  /** The other AIs of this conversation, if any. */
  team: Team | null = null;
  private readonly options: SessionOptions;
  private readonly waiting = new Map<string, Waiting>();
  private driver: Driver | null = null;
  private tools: Endpoint[] = [];
  /** The guide that this program already received. */
  private told: string | null = null;
  /** What waits for the end of a summary. Null when none is being made. */
  private outbox: Letter[] | null = null;
  /** What remained after the last summary: making another one at once would be useless. */
  private floor: number | 'unknown' = 0;
  private summaries = 0;
  /** The quota before the request, and what the former ones took. */
  private start5h: { window: QuotaWindow; energy: number } | null = null;
  /** Its mode changed while it worked: it starts again with the next message. */
  private isStale = false;
  /** What was sent and may never have been read, until the AI shows that it was. */
  private unheard: Letter[] = [];
  /** What the AI did last, before the first of them. */
  private lastDeed: Activity | undefined;
  /** The person pressed stop since the last message. */
  private isStopped = false;
  /** The news of the conversation went with a message. */
  private hasTold = false;
  /** This start takes up a conversation that the AI kept. */
  private hasResumed = false;
  private idleTimer: NodeJS.Timeout | undefined;

  constructor(conversation: Conversation, options: SessionOptions) {
    this.log = new Worklog(conversation);
    this.options = options;
    this.log.onFinished = (activity, agent) => {
      options.onFinished?.(agent.id, activity);
      options
        .collect(activity, conversation.folder)
        .then((media) => {
          if (media.length === 0) return;
          this.log.attach(activity, agent, media);
          this.changed();
        })
        .catch((error: unknown) => console.error('Deskterity:', error));
    };
  }

  /** `auto` is what Deskterity read in the request, when it chose who works. */
  send(text: string, auto?: Task[], given?: Given): void {
    clearTimeout(this.idleTimer);
    // Tools are given when an AI starts, so new ones need a new start.
    const isOutdated = !isDeepStrictEqual(this.tools, this.options.tools());
    if (this.driver && (isOutdated || this.isStale) && !this.log.isBusy) this.close();
    const isLong = this.isLong();
    const said = this.team?.news ?? '';
    if (this.hasReacted) this.unheard = [];
    const lost = this.log.isBusy ? '' : this.lost;
    if (lost !== '') this.unheard = [];
    this.isStopped = false;
    const news = this.hasTold ? '' : this.news;
    const place = this.log.conversation.messages.length;
    if (this.unheard.length === 0)
      this.lastDeed = this.log.lead.activities.findLast(({ kind }) => kind !== 'think');
    // Somebody speaks there again.
    delete this.log.conversation.isArchived;
    const busy = this.log.isBusy && !/^\/compact(?:\s|$)/.test(text);
    this.log.userSaid(text, given?.files, given?.own !== undefined);
    introduce(this.log.conversation, auto);
    this.team?.begin(busy);
    if (this.driver === null) this.told = null;
    const guide = [this.team?.briefing, this.options.guide?.()].filter(Boolean).join('\n\n');
    // A command of the program only works when it comes first.
    const isNew = guide !== '' && guide !== this.told && !text.startsWith('/');
    if (isNew) this.told = guide;
    const driver = this.ready();
    if (!driver) return;
    const isCommand = text.startsWith('/');
    const enclosures = given?.enclosures ?? [];
    const before = isCommand
      ? []
      : [isNew ? guide : '', news, said, lost, given?.own, listFiles(enclosures)].filter(Boolean);
    if (!isCommand) this.hasTold = true;
    const letter: Letter = {
      text: [...before, text].join('\n\n'),
      pictures: enclosures.flatMap(({ picture }) => picture ?? []),
      said: text,
      place,
    };
    this.unheard.push(letter);
    if (this.outbox) this.outbox.push(letter);
    else if (isLong && !isCommand) void this.summarize([letter]);
    else driver.send(letter.text, letter.pictures, busy);
    this.changed();
  }

  /** Starts the AI when it sleeps. Null when it cannot start: the person sees why. */
  private ready(): Driver | null {
    try {
      this.driver ??= this.start();
      return this.driver;
    } catch (error) {
      console.error('Deskterity:', error);
      this.log.failed(reasonOf(error));
      this.changed();
      return null;
    }
  }

  /** What changed since the AI last listened. */
  private get news(): string {
    const { untold = [], messages, folder } = this.log.conversation;
    return untold
      .map((one) => {
        switch (one.kind) {
          case 'lead':
            return handover(messages, one.heard, BRANDS[one.from], this.options.pathOf);
          case 'short':
            return handover(messages, 0, null, this.options.pathOf);
          case 'again':
            return handover(messages, 0, null, this.options.pathOf, true);
          case 'folder':
            return `The user moved this conversation to another project. Your work folder is now ${folder}. The files made before stay in ${one.from}: do not change them unless the user asks.`;
          case 'home':
            return one.branch === null
              ? `Your separate copy of the project is gone, and what was only there is lost, as the user wanted. You now work in the project itself, at ${folder}. Read the files again before you change them.`
              : `Your separate copy of the project is gone. You now work in the project itself, at ${folder}. What was added to it is there, and the rest is in the Git branch "${one.branch}", if it still exists. Read the files again before you change them.`;
          case 'files':
            return 'The user put some files of the project back as they were before one of their requests. Some of your changes are gone, on purpose: read the files again before you change them.';
          case 'versions':
            return 'The user changed the files of the project with Git: another branch, a former version, or the work of other people. Read the files again before you change them, and do not undo this.';
          case 'team':
            return 'The user changed your team. Only call the teammates that are listed now. The files made before are still there.';
        }
      })
      .filter(Boolean)
      .join('\n\n');
  }

  private tell(...news: Untold[]): void {
    this.log.conversation.untold = news;
    this.hasTold = false;
  }

  /** Messages that left before the program failed or was stopped, and that it never read. */
  private get lost(): string {
    if (this.unheard.length === 0) return '';
    const words = this.unheard.map(({ said }) => said).join('\n\n');
    const why = this.isStopped
      ? 'The user wrote this, then pressed stop before you read it. Only take it up if the message below asks for it:'
      : 'The user wrote this before, but it did not reach you:';
    return `<not_received>\n${why}\n${words}\n</not_received>`;
  }

  /** The AI answered: it knows everything that was sent. */
  private heard(): void {
    this.unheard = [];
    if (this.hasTold) delete this.log.conversation.untold;
    this.hasTold = false;
  }

  /** The AI did or said something since the last message of the person. */
  private get hasReacted(): boolean {
    const [first] = this.unheard;
    if (!first) return false;
    const { log, lastDeed } = this;
    const { activities } = log.lead;
    const since = lastDeed === undefined ? 0 : activities.indexOf(lastDeed) + 1;
    return (
      log.conversation.messages.slice(first.place).some(({ from }) => from === 'agent') ||
      activities
        .slice(since)
        .some(({ kind }) => kind !== 'think' && kind !== 'load' && kind !== 'compact')
    );
  }

  /**
   * An AI only keeps its conversations for some time. Then it starts a new one, and reads what
   * was said here. False when the problem is another one.
   */
  private startAnew(problem: string): boolean {
    const [first] = this.unheard;
    const { conversation } = this.log;
    if (!this.hasResumed || !first || !isForgotten(problem)) return false;
    conversation.sessionId = null;
    delete conversation.context;
    this.floor = 0;
    const before = conversation.messages.slice(0, first.place);
    const told = handover(before, 0, null, this.options.pathOf);
    const driver = this.ready();
    if (!driver) return true;
    this.hasTold = true;
    for (const { text, pictures } of this.unheard) {
      const isFirst = text === first.text;
      driver.send(isFirst ? [told, text].filter(Boolean).join('\n\n') : text, pictures);
    }
    return true;
  }

  /** The person asks for a summary now. */
  compact(): boolean {
    if (this.log.isBusy || this.log.conversation.sessionId === null) return false;
    clearTimeout(this.idleTimer);
    if (this.driver === null) this.told = null;
    if (!this.ready()) return true;
    this.log.lead.status = 'working';
    void this.summarize([]);
    this.changed();
    return true;
  }

  private isLong(): boolean {
    const { context, sessionId } = this.log.conversation;
    const limit = this.options.summaryAt?.() ?? null;
    if (limit === null || !context || sessionId === null || this.log.isBusy) return false;
    const { used, size } = context;
    if (used < (size * limit) / 100) return false;
    return this.floor !== 'unknown' && used >= this.floor + size * 0.1;
  }

  /** Makes room, then sends what the person wrote. A failure must not stop the work. */
  private async summarize(letters: Letter[]): Promise<void> {
    const { driver, log } = this;
    if (!driver) return;
    this.outbox = letters;
    const id = `compact-${log.conversation.createdAt}-${this.summaries++}-${Date.now()}`;
    log.startActivity(log.lead, id, { kind: 'compact', title: '', lines: [] });
    const isMade = await driver.compact().catch((error: unknown) => {
      console.error('Deskterity:', error);
      return false;
    });
    // Stopped or closed meanwhile.
    if (this.driver !== driver || !this.outbox) return;
    const waiting = this.outbox;
    this.outbox = null;
    log.finishActivity(id, !isMade);
    if (isMade) {
      log.summarized();
      this.floor = 'unknown';
      delete log.conversation.context;
    } else {
      this.floor = log.conversation.context?.used ?? 0;
    }
    for (const { text, pictures } of waiting) driver.send(text, pictures);
    if (waiting.length === 0) {
      log.endTurn(null);
      this.closeWhenIdle();
    }
    this.changed();
  }

  private get usage(): Usage {
    return (this.log.conversation.usage ??= { input: 0, cached: 0, output: 0, paid: 0 });
  }

  private count(work: Work): void {
    const { conversation } = this.log;
    const { usage } = this;
    const price = this.options.onUsed?.(work) ?? null;
    const cost = work.dollars ?? price;
    const models = (usage.models ??= {});
    const own = (models[work.model ?? ''] ??= { input: 0, cached: 0, output: 0, cost: null });
    for (const sum of [usage, own]) {
      sum.input += work.input;
      sum.cached += work.cached;
      sum.output += work.output;
    }
    if (cost !== null) {
      own.cost = (own.cost ?? 0) + cost;
      if (usage.billing === 'api') usage.paid += cost;
      // The programs that give their price also give the sum.
      if (work.dollars === undefined) conversation.cost = (conversation.cost ?? 0) + cost;
    }
    this.changed();
  }

  /** The difference between two readings. After a reset, it counts again from zero. */
  private spend(window: QuotaWindow | null, isStart: boolean): void {
    const { conversation } = this.log;
    if (isStart) {
      this.start5h = window && { window, energy: conversation.usage?.energy ?? 0 };
      return;
    }
    if (!window || !this.start5h) return;
    const { window: before, energy } = this.start5h;
    const isNew = (window.resetsAt ?? 0) - (before.resetsAt ?? 0) > RESET_MS;
    this.usage.energy = energy + Math.max(0, window.used - (isNew ? 0 : before.used));
    this.changed();
  }

  private measured(context: Context): void {
    // During a summary, the numbers are those of the summary itself.
    if (this.outbox) return;
    this.log.conversation.context = context;
    if (this.floor === 'unknown') this.floor = context.used;
    this.changed();
  }

  async stop(): Promise<void> {
    this.isStopped = true;
    // The end of a turn is only expected from an AI that is at work.
    const isLeading = this.log.conversation.agents.some(
      ({ provider, status }) =>
        provider === undefined && (status === 'working' || status === 'waiting'),
    );
    const team = this.team?.stop();
    if (this.outbox) {
      // A summary cannot be stopped halfway: the program starts again with the next message.
      this.log.stopAll('paused');
      this.close();
      this.changed();
      await team;
      return;
    }
    if (this.driver && isLeading) {
      this.log.interrupt();
      this.cancelAll();
      this.changed();
      await this.driver.interrupt();
    }
    await team;
  }

  /** The new mode applies from the next message, which starts the AI again. */
  adjust(approvals: Approvals, effort: Effort, model?: string): boolean {
    if (this.log.isBusy) return false;
    const { conversation } = this.log;
    Object.assign(conversation, { approvals, effort, model: model ?? conversation.model });
    this.close();
    this.changed();
    return true;
  }

  /** The person put files back: what the AI remembers of them is no longer true. */
  noteFiles(how: 'files' | 'versions' = 'files'): void {
    const { untold = [], sessionId } = this.log.conversation;
    if (sessionId !== null && !untold.some(({ kind }) => kind === how))
      this.tell(...untold, { kind: how });
    this.changed();
  }

  /** The person chose while the agents work: it applies with the next message. */
  plan(choice: Choice): void {
    const { conversation } = this.log;
    conversation.next = { ...conversation.next, ...choice };
    this.changed();
  }

  /**
   * Another AI takes the lead, or the same one with another account. It was not there: it
   * receives what was said.
   */
  changeLead(
    provider: ProviderId,
    model: string,
    options: Pick<SessionOptions, 'start' | 'effort' | 'onBilling' | 'onQuota' | 'onUsed'>,
    accounts = this.log.conversation.accounts,
  ): boolean {
    const { conversation } = this.log;
    if (!this.team || this.log.isBusy) return false;
    const account = accountIn(accounts, provider);
    const formerAccount = accountIn(conversation.accounts, conversation.provider);
    if (provider === conversation.provider && account === formerAccount) {
      this.useAccounts(accounts);
      return true;
    }
    this.close();
    const { messages, cost, usage } = conversation;
    const former = conversation.provider;
    sign(messages, former);
    const back = this.team.changeLead(
      {
        task: 'plan',
        provider: former,
        model: conversation.model,
        sessionId: conversation.sessionId,
        ...(formerAccount === MAIN_ACCOUNT ? {} : { account: formerAccount }),
        cost,
        ...(usage ? { usage } : {}),
        isFormer: true,
        wasLead: true,
        heard: messages.length,
      },
      provider,
      account,
    );
    Object.assign(conversation, {
      provider,
      model,
      sessionId: back?.sessionId ?? null,
      cost: back?.cost ?? null,
    });
    if (back?.usage) conversation.usage = back.usage;
    else delete conversation.usage;
    delete conversation.context;
    this.log.lead.model = model === DEFAULT_MODEL ? null : model;
    const heard = back?.sessionId ? (back.heard ?? 0) : 0;
    this.tell({ kind: 'lead', from: former, heard });
    this.floor = 0;
    this.start5h = null;
    Object.assign(this.options, options);
    this.useAccounts(accounts);
    this.changed();
    return true;
  }

  /** The teammates follow. The lead changes with `changeLead`. */
  private useAccounts(accounts: AccountChoice | undefined): void {
    const { conversation } = this.log;
    const others = Object.entries(accounts ?? {}).filter(([, id]) => id !== MAIN_ACCOUNT);
    if (others.length > 0) conversation.accounts = Object.fromEntries(others);
    else delete conversation.accounts;
    this.team?.followAccounts();
  }

  /** An account is gone, with all that it kept. Another one goes on from what is written here. */
  loseAccount(
    provider: ProviderId,
    gone: string,
    next: string,
    options: Pick<SessionOptions, 'start' | 'effort' | 'onBilling' | 'onQuota' | 'onUsed'>,
  ): void {
    const { conversation } = this.log;
    const { accounts, team = [], untold = [] } = conversation;
    // Those at work are hired again below. The former ones have nothing to come back to.
    for (const member of team)
      if (member.provider === provider && member.account === gone) member.sessionId = null;
    if (!hasSeveral(provider) || accountIn(accounts, provider) !== gone) return;
    if (conversation.provider === provider) {
      this.close();
      if (conversation.sessionId !== null) this.tell(...untold, { kind: 'short' });
      conversation.sessionId = null;
      delete conversation.context;
      this.floor = 0;
      this.start5h = null;
      Object.assign(this.options, options);
    }
    this.useAccounts({ ...accounts, [provider]: next });
    this.changed();
  }

  /** Another team, and maybe another model for the lead, from the next message. */
  staff(model: string, effort: Effort, team: Teammate[]): boolean {
    if (!this.team || this.log.isBusy) return false;
    const { conversation } = this.log;
    // The AI starts again with the next message: only then does it know the new names.
    this.close();
    Object.assign(conversation, { model, effort });
    this.team.staff(team);
    if (conversation.sessionId !== null && !conversation.untold) this.tell({ kind: 'team' });
    this.changed();
    return true;
  }

  /** Instead of all that it remembers of a conversation that began elsewhere. */
  readLess(): boolean {
    const { conversation } = this.log;
    if (this.log.isBusy || !isBorrowed(conversation)) return false;
    this.close();
    conversation.sessionId = null;
    this.tell(...(conversation.untold ?? []), { kind: 'short' });
    this.changed();
    return true;
  }

  /**
   * The files stay where they are: only the place of the next work changes. `news` is what the AI
   * must know, when it is not only another project.
   */
  move(folder: string, news?: Untold): boolean {
    if (this.log.isBusy) return false;
    const { conversation } = this.log;
    const from = conversation.folder;
    if (from === folder) return true;
    this.close();
    conversation.folder = folder;
    delete conversation.apart;
    delete conversation.preview;
    delete conversation.app;
    // Moved twice before the next message: only the first place holds its work.
    const { untold = [] } = conversation;
    if (conversation.sessionId !== null && !untold.some(({ kind }) => kind === 'folder'))
      this.tell(...untold, news ?? { kind: 'folder', from });
    this.team?.move(folder);
    this.changed();
    return true;
  }

  rename(title: string): void {
    this.log.conversation.title = title;
    this.driver?.rename?.().catch(() => undefined);
    this.team?.rename(title);
    this.changed();
  }

  /** At the top of the list, or put away. */
  place({ isPinned, isArchived }: { isPinned?: boolean; isArchived?: boolean }): void {
    const { conversation } = this.log;
    if (isPinned === true) conversation.isPinned = true;
    else if (isPinned === false || isArchived === true) delete conversation.isPinned;
    if (isArchived === true) {
      conversation.isArchived = true;
      delete conversation.wakesAt;
    } else if (isArchived === false) delete conversation.isArchived;
    this.changed();
  }

  close(): void {
    clearTimeout(this.idleTimer);
    const { driver } = this;
    this.driver = null;
    this.outbox = null;
    this.cancelAll();
    driver?.close();
    this.team?.close();
    this.log.stopAll('idle');
  }

  reply(message: Reply): void {
    const waiting = this.waiting.get(message.pendingId);
    if (!waiting) return this.team?.reply(message);
    const { pending } = waiting;
    if ((message.type === 'answer') !== (pending.type === 'question')) return;
    const isJudge = message.type === 'decide' && message.decision === 'judge';
    this.settle(waiting, isJudge ? { ...message, decision: 'once' } : message);
    if (message.type === 'decide' && message.decision === 'refuse' && message.reason)
      this.send(message.reason);
  }

  /** The person no longer wants to be asked about each action. */
  letJudge(): void {
    this.log.conversation.approvals = 'auto';
    // "Stop asking me": the programs of the project are part of it.
    (this.options.main ?? this.log.conversation).isTrusted = true;
    this.isStale = true;
    this.driver?.judge().catch((error: unknown) => console.error('Deskterity:', error));
    this.team?.letJudge();
    this.changed();
  }

  private start(): Driver {
    // Messages of a program that was replaced or closed are ignored.
    let driver: Driver | null = null;
    const isCurrent = (): boolean => this.driver === null || this.driver === driver;
    this.tools = this.options.tools();
    this.isStale = false;
    this.hasResumed = this.log.conversation.sessionId !== null;
    const host: Host = {
      log: this.log,
      tools: this.tools,
      isOnce: this.options.isOnce === true,
      effort: this.options.effort?.(this.log.conversation) ?? this.log.conversation.effort,
      changed: () => {
        if (isCurrent()) this.changed();
      },
      quota: (quota, isStart = false) => {
        this.options.onQuota(quota);
        this.spend(quota.fiveHour, isStart);
      },
      billing: (billing) => {
        this.usage.billing = billing;
        this.options.onBilling?.(billing);
        this.changed();
      },
      used: (work) => this.count({ ...work, model: work.model ?? this.log.lead.model }),
      context: (context) => {
        if (isCurrent()) this.measured(context);
      },
      turnEnded: () => {
        if (isCurrent()) {
          this.heard();
          this.askForReview();
        }
        this.closeWhenIdle();
      },
      ended: (problem) => {
        if (driver !== null && this.driver !== driver) return;
        this.driver = null;
        this.outbox = null;
        if (this.hasReacted) this.heard();
        else this.hasTold = false;
        if (problem !== null && this.startAnew(problem)) return this.changed();
        if (problem === null) this.log.stopAll('idle');
        else this.log.failed(problem);
        this.cancelAll();
        this.changed();
      },
      askPermission: (agentId, description, canRemember, signal) =>
        this.askPermission(agentId, description, canRemember, signal),
      askQuestions: (agentId, items, signal) => this.askQuestions(agentId, items, signal),
    };
    driver = this.options.start(host);
    return driver;
  }

  async askPermission(
    agentId: string,
    description: Description,
    canRemember: boolean,
    signal?: AbortSignal,
  ): Promise<Decision> {
    const { usual, ...shown } = description;
    const { main = this.log.conversation } = this.options;
    const isFree = this.log.conversation.approvals === 'auto';
    // With this mode, looking at the project or working on it is not worth a question. Its programs
    // can do all that the person can: they are asked for once.
    const isFirst = isFree && usual === 'runs' && !main.isTrusted;
    if (isFree && (shown.isReading || (usual && !isFirst))) return 'once';
    // What the person gave is there to be read.
    if (description.kind === 'read' && this.isGiven(description.title)) return 'once';
    const { folder } = this.log.conversation;
    const replaces =
      description.kind === 'write' &&
      description.title
        .split('\n')
        .some((one) => !isFaraway(one, folder) && existsSync(path.resolve(folder, one)));
    const pending = {
      agentId,
      type: 'permission' as const,
      ...shown,
      ...(replaces ? { replaces: true as const } : {}),
      ...(isFirst ? { isFirst: true as const } : {}),
      // This answer already counts for all of them.
      canRemember: canRemember && !isFirst,
    };
    const reply = await this.ask(pending, signal);
    if (reply?.type !== 'decide' || reply.decision === 'judge') return 'cancelled';
    if (isFirst && reply.decision !== 'refuse') main.isTrusted = true;
    return reply.decision;
  }

  private isGiven(title: string): boolean {
    const { pathOf } = this.options;
    const { messages, folder } = this.log.conversation;
    if (!pathOf) return false;
    const wanted = path.resolve(folder, title);
    return messages.some(({ files }) => files?.some((file) => pathOf(file) === wanted));
  }

  async askQuestions(
    agentId: string,
    items: QuestionItem[],
    signal?: AbortSignal,
  ): Promise<Record<string, string> | null> {
    const reply = await this.ask({ agentId, type: 'question', items }, signal);
    return reply?.type === 'answer' ? reply.answers : null;
  }

  /** Asks the person for a hand. Null once they refuse, or when it is no longer needed. */
  async askErrand(agentId: string, errand: Errand, signal: AbortSignal): Promise<null> {
    await this.ask({ agentId, type: 'errand', ...errand }, signal);
    return null;
  }

  private ask(request: NewPending, signal?: AbortSignal): Promise<Reply | null> {
    if (signal?.aborted) return Promise.resolve(null);
    return new Promise((resolve) => {
      const waiting: Waiting = { pending: { ...request, id: randomUUID() }, resolve };
      this.waiting.set(waiting.pending.id, waiting);
      this.log.conversation.pending.push(waiting.pending);
      const agent = this.log.agent(request.agentId);
      if (agent) agent.status = 'waiting';
      signal?.addEventListener('abort', () => {
        if (this.waiting.has(waiting.pending.id)) this.settle(waiting, null);
      });
      this.changed();
    });
  }

  private settle({ pending, resolve }: Waiting, reply: Reply | null): void {
    const { conversation } = this.log;
    this.waiting.delete(pending.id);
    conversation.pending = conversation.pending.filter(({ id }) => id !== pending.id);
    const agent = this.log.agent(pending.agentId);
    const stillAsked = conversation.pending.some(({ agentId }) => agentId === pending.agentId);
    if (agent?.status === 'waiting' && !stillAsked) agent.status = 'working';
    resolve(reply);
    this.changed();
  }

  private cancelAll(): void {
    for (const waiting of [...this.waiting.values()]) this.settle(waiting, null);
  }

  /** Something changed at a desk that no AI of this session holds. */
  refresh(): void {
    this.changed();
  }

  /** The person counts on the check of the teammate who sits there: the lead must not skip it. */
  private askForReview(): void {
    const { conversation, isBusy, lead } = this.log;
    if (!this.driver || isBusy || lead.status !== 'done' || !hasMadeWork(conversation)) return;
    if (!this.team?.missesReview()) return;
    lead.status = 'working';
    this.driver.send(REVIEW_REMINDER);
    this.changed();
  }

  private closeWhenIdle(): void {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      // A command that just ended is about to wake the agent.
      const isRecent = Date.now() - this.log.conversation.updatedAt < JUST_NOW_MS;
      if (this.log.isBusy || isRecent) this.closeWhenIdle();
      else this.close();
    }, IDLE_BEFORE_CLOSING_MS);
    this.idleTimer.unref();
  }

  private changed(): void {
    this.log.touch();
    this.options.onChange();
  }
}
