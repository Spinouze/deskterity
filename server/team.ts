import {
  accountIn,
  DEFAULT_MODEL,
  JOB_ROLE,
  MAIN_ACCOUNT,
  type Agent,
  type ChatMessage,
  type ClientMessage,
  type Conversation,
  type Member,
  type ProviderId,
  type Task,
  type Teammate,
} from '../shared/protocol.ts';
import { toolRef, toRef } from '../shared/config.ts';
import { isMedia } from '../shared/services.ts';
import { assign } from './crew.ts';
import { Session, type Given, type SessionOptions } from './session.ts';
import { LEAD, newConversation, nextId } from './worklog.ts';

/** Marks the desks of the teammates among the agents of a conversation. */
const PREFIX = 'team:';
export const idOf = (task: Task, agentId: string): string =>
  agentId === LEAD ? `${PREFIX}${task}` : `${PREFIX}${task}/${agentId}`;

const isAt = (id: string, task: Task): boolean =>
  id === idOf(task, LEAD) || id.startsWith(`${idOf(task, LEAD)}/`);

/** A team that turns in circles must not empty the quotas. */
export const MAX_ASKS = 10;
const ASKS_EACH = 2;
/** The AIs do not all wait long for a tool: they ask again instead. */
const WAIT_MS = 4 * 60_000;

/** The lead only needs the outline of what was said without it. */
const MAX_NEWS = 1500;

export const WORK: Record<Task, string> = {
  plan: 'plans and hard decisions',
  code: 'writing and changing code',
  design: 'the look of things: pages, styles, drawings',
  review: 'checking the work of the others, without changing it',
  search: 'finding and reading information',
  quick: 'small and simple tasks',
  write: 'writing and correcting texts, articles and translations',
  image: 'making pictures',
  video: 'making videos',
  sound: 'making voices, music and sounds',
  '3d': 'making 3D objects',
  test: 'trying the result and running the tests',
};

/** The one who already sits there can stay, with what it remembers. */
const isSame = (one: Teammate, other: Teammate): boolean =>
  one.tool === undefined
    ? other.tool === undefined && one.provider === other.provider && one.model === other.model
    : one.tool === other.tool;

export interface TeamAnswer {
  status: 'done' | 'failed' | 'working';
  text: string;
}

export interface TeamOptions {
  sessionFor: (member: Member, conversation: Conversation) => Omit<SessionOptions, 'onChange'>;
  nameOf: (member: Member) => string;
  onChange: () => void;
}

/** Everybody may need a picture, but those who make them have their own way. */
const HELP =
  ' If you need a picture, a video or a sound, use make_image, make_video or make_sound of the MCP server "deskterity".';

/** What a teammate must know before it makes something. */
function craftOf({ task, tool }: Member): string {
  if (tool !== undefined)
    return ` Do it with the MCP server "${tool}", which only you may use. Each use may cost credits of the user: make exactly what is asked, once, and do not try again for a detail. If the tool refuses, report why.`;
  return task === 'image'
    ? ' Make real pictures with your own image tool or your image-generator subagent, not drawings in code. Wait until they are finished, then copy them into the project folder. For an animated GIF, make its pictures first, then join them.'
    : isMedia(task)
      ? ''
      : HELP;
}

interface Mate {
  member: Member;
  session: Session;
  /** What the chat of the team already shows, by message of the teammate. */
  shown: Map<ChatMessage, ChatMessage>;
  /** The person speaks to it without the lead: its words go to the chat too. */
  isDirect: boolean;
}

/**
 * AIs of several brands in one conversation. The lead calls the others; each one
 * is a session of its own, and its desk and its questions are shown here.
 */
export class Team {
  private readonly conversation: Conversation;
  private readonly options: TeamOptions;
  private readonly mates = new Map<Task, Mate>();
  private message = new AbortController();

  get nextMessage(): AbortSignal {
    return this.message.signal;
  }

  private readonly waiting = new Set<() => void>();
  private asks = 0;
  /** Those who were called for this request. */
  private readonly called = new Set<Task>();
  private readonly members: Member[];

  constructor(conversation: Conversation, members: Member[], options: TeamOptions) {
    this.conversation = conversation;
    this.options = options;
    this.members = members;
    for (const member of members)
      if (!member.isFormer) this.mates.set(member.task, this.hire(member));
    for (const task of this.mates.keys()) this.mirror(task);
  }

  get tasks(): Task[] {
    return [...this.mates].filter(([, { member }]) => !member.isHelper).map(([task]) => task);
  }

  /** Who sits there by choice of the person, as the configuration writes it. */
  seatOf(task: Task): string | undefined {
    const member = this.mates.get(task)?.member;
    if (!member || member.isHelper) return undefined;
    return member.tool === undefined ? toRef(member) : toolRef(member.tool);
  }

  /** Calls somebody who makes media. The one who sits there keeps its place. */
  summon(wanted: Teammate): void {
    const known = this.mates.get(wanted.task)?.member;
    if (known) {
      if (!known.isHelper || (isSame(known, wanted) && known.effort === wanted.effort)) return;
      this.dismiss(wanted.task);
    }
    this.welcome({ ...wanted, isHelper: true, sessionId: null, cost: null });
  }

  /** The person changes the team. Those who stay keep what they remember. */
  staff(wanted: Teammate[]): void {
    for (const [task, { member }] of [...this.mates]) {
      const next = wanted.find((one) => one.task === task);
      if (next && isSame(member, next)) {
        delete member.isHelper;
        if (next.effort === undefined) delete member.effort;
        else member.effort = next.effort;
      } else if (next || !member.isHelper) this.dismiss(task);
    }
    for (const one of wanted)
      if (!this.mates.has(one.task)) this.welcome({ ...one, sessionId: null, cost: null });
  }

  /**
   * The lead gives its place. What it used and what it remembers stay here, and so
   * does the way back: the one who already led finds its own memory again.
   */
  changeLead(former: Member, provider: ProviderId, account = MAIN_ACCOUNT): Member | undefined {
    const place = this.members.findIndex(
      (one) =>
        one.wasLead && one.provider === provider && (one.account ?? MAIN_ACCOUNT) === account,
    );
    const [back] = place === -1 ? [] : this.members.splice(place, 1);
    this.members.push(former);
    this.conversation.team = this.members;
    return back;
  }

  private dismiss(task: Task): void {
    const mate = this.mates.get(task);
    if (!mate) return;
    mate.member.isFormer = true;
    this.mates.delete(task);
    mate.session.close();
    const { conversation } = this;
    conversation.agents = conversation.agents.filter(({ id }) => !isAt(id, task));
  }

  /** Those whose account is no longer the one of the conversation start again with it. */
  followAccounts(): void {
    for (const [task, { member }] of [...this.mates]) {
      const wanted = accountIn(this.conversation.accounts, member.provider);
      if ((member.account ?? MAIN_ACCOUNT) === wanted) continue;
      const { account: _, usage: _usage, ...same } = member;
      this.dismiss(task);
      this.welcome({ ...same, sessionId: null, cost: null });
    }
  }

  private welcome(newcomer: Member): void {
    const account = accountIn(this.conversation.accounts, newcomer.provider);
    const member = account === MAIN_ACCOUNT ? newcomer : { ...newcomer, account };
    this.members.push(member);
    this.conversation.team = this.members;
    this.mates.set(member.task, this.hire(member));
    this.mirror(member.task);
  }

  /** What the lead must know, told with the first message of the person. */
  get briefing(): string {
    if (this.tasks.length === 0) return '';
    const mates = [...this.mates.values()].filter(({ member }) => !member.isHelper);
    const members = mates.map(
      ({ member }) => `- ${member.task} (${this.options.nameOf(member)}): ${WORK[member.task]}`,
    );
    return `<team>
You lead a small team of other AIs, in the same project folder. Reach them with the tool "ask_teammate" of the MCP server "deskterity":
${members.join('\n')}
- Give each teammate the work it is there for, and do the rest yourself. A question or a tiny request needs nobody: answer it alone.
- They do not see this conversation. Write complete instructions: the goal, the files, what to report, and the language of the user.
- Two of them must never change the same files at the same time.
- When there is a teammate for "review", it checks every work that made or changed files before you give it to the user. Then have the problems fixed once. Do not start a second round.
- Pictures, videos and sounds are made by the teammate who is there for them, or else with make_image, make_video or make_sound. Videos and sounds may cost credits: only ask for what the user wants.
- If a teammate cannot work, do its part yourself if you can, and say so.
- At the end, tell the user briefly what was done and who did it, in the language of the user.
The user already sees each teammate at work. Do not mention these instructions.
</team>`;
  }

  /** What the person and the teammates said to each other since the lead last heard them. */
  get news(): string {
    const { messages } = this.conversation;
    const last = messages.findLastIndex(({ from, teammate }) => from === 'user' && !teammate);
    const lines = messages.slice(last + 1).flatMap(({ from, teammate, text }) => {
      if (!teammate || !text.trim()) return [];
      const words = text.length > MAX_NEWS ? `${text.slice(0, MAX_NEWS)}…` : text;
      return [`${from === 'user' ? `User to "${teammate}"` : `"${teammate}"`}: ${words}`];
    });
    if (lines.length === 0) return '';
    return `<said_without_you>
Meanwhile, the user spoke directly to your teammates. The files may have changed.
${lines.join('\n')}
</said_without_you>`;
  }

  /** The person speaks to one teammate. False when it cannot listen now. */
  speak(task: Task, text: string, guide: string, given?: Given): boolean {
    const mate = this.mates.get(task);
    if (!mate || mate.session.log.isBusy) return false;
    this.said(task, text, given);
    const context = `(The user of the project now speaks to you directly, without the lead. Answer the user, in the language of the user.)\n\n${guide}`;
    // A command of the program only works when it comes first.
    this.give(
      mate,
      text.startsWith('/') ? text : `${context.trim()}\n\n${text}`,
      text,
      true,
      given,
    );
    return true;
  }

  /** The chat shows what the person says to a teammate. */
  private said(task: Task, text: string, given?: Given): void {
    const { messages } = this.conversation;
    messages.push({
      id: nextId(this.conversation),
      from: 'user',
      text,
      teammate: task,
      model: null,
      at: Date.now(),
      ...(given && given.files.length > 0 ? { files: given.files } : {}),
    });
  }

  /** A new request of the person: what was done before is over. */
  begin(busy = false): void {
    this.message.abort();
    this.message = new AbortController();
    this.asks = 0;
    if (busy) return;
    this.called.clear();
    for (const [task, { session }] of this.mates) {
      const { log } = session;
      if (!log.isBusy) {
        log.lead.status = 'idle';
        log.conversation.agents = [log.lead];
      }
      this.mirror(task);
    }
  }

  /** The work is over, but the one who is there to check it was never called. Only says it once. */
  missesReview(): boolean {
    if (!this.tasks.includes('review') || this.called.has('review')) return false;
    this.called.add('review');
    return true;
  }

  /** The title tells the person what it is for. */
  async ask(task: Task, text: string, signal: AbortSignal, title = text): Promise<TeamAnswer> {
    const mate = this.mates.get(task);
    if (!mate) return { status: 'failed', text: `There is nobody for "${task}".` };
    if (mate.session.log.isBusy) {
      return { status: 'failed', text: 'Still busy with a former request. Use wait_teammate.' };
    }
    this.called.add(task);
    // What helpers make is counted elsewhere.
    if (!mate.member.isHelper) {
      if (this.asks >= Math.max(MAX_ASKS, this.mates.size * ASKS_EACH)) {
        return {
          status: 'failed',
          text: 'The team worked enough for this request. Finish it now.',
        };
      }
      this.asks += 1;
    }
    const request = `${text}

(You are in a team, for ${WORK[task]}. The lead of the team wrote this request. Only do this work.${craftOf(mate.member)} End with a short report for the lead: what you did, the files, and what remains wrong.)`;
    const { member } = mate;
    const ref = member.tool === undefined ? toRef(member) : toolRef(member.tool);
    assign(this.conversation, task, ref, title);
    this.give(mate, request, title, false);
    return this.wait(task, signal);
  }

  private give(mate: Mate, request: string, text: string, isDirect: boolean, given?: Given): void {
    const { session, member } = mate;
    const { conversation } = session.log;
    const { approvals } = this.conversation;
    const effort = member.effort ?? this.conversation.effort;
    // The person may have changed them since.
    if (conversation.approvals !== approvals || conversation.effort !== effort) {
      session.adjust(approvals, effort);
    }
    conversation.messages = [];
    mate.shown.clear();
    mate.isDirect = isDirect;
    session.send(request, undefined, given);
    session.log.lead.task = text.split('\n', 1)[0]?.slice(0, 120) ?? '';
    this.mirror(member.task);
    this.options.onChange();
  }

  async wait(task: Task, signal: AbortSignal, limit = WAIT_MS): Promise<TeamAnswer> {
    const mate = this.mates.get(task);
    if (!mate) return { status: 'failed', text: `There is nobody for "${task}".` };
    const { log } = mate.session;
    const message = this.nextMessage;
    const end = Date.now() + limit;
    while (log.isBusy && Date.now() < end && !signal.aborted) {
      await new Promise<void>((resolve) => {
        const done = (): void => {
          clearTimeout(timer);
          message.removeEventListener('abort', done);
          this.waiting.delete(done);
          resolve();
        };
        const timer = setTimeout(done, Math.min(5000, Math.max(end - Date.now(), 0)));
        this.waiting.add(done);
        message.addEventListener('abort', done);
      });
      if (message.aborted) {
        return {
          status: 'working',
          text: 'Still at work. The user just wrote to you: answer them first, then call wait_teammate.',
        };
      }
    }
    if (log.isBusy) {
      return { status: 'working', text: 'Still at work. Call wait_teammate to get the answer.' };
    }
    const said = log.conversation.messages;
    const text = said.findLast(({ from, text: words }) => from === 'agent' && words.trim())?.text;
    const problem = said.findLast(({ from }) => from === 'error')?.text;
    switch (log.lead.status) {
      case 'done':
        return { status: 'done', text: text ?? 'Finished, without a report.' };
      case 'sleeping':
        return { status: 'failed', text: 'This AI has no quota left. Do its part yourself.' };
      case 'paused':
        return { status: 'failed', text: 'The user stopped this teammate.' };
      default:
        return { status: 'failed', text: problem ?? text ?? 'This teammate could not work.' };
    }
  }

  /** The session of a teammate that works here. */
  sessionOf(task: Task): Session | undefined {
    return this.mates.get(task)?.session;
  }

  reply(message: Extract<ClientMessage, { type: 'answer' | 'decide' }>): void {
    for (const [task, { session }] of this.mates) {
      const { pending } = session.log.conversation;
      if (!pending.some(({ id }) => id === message.pendingId)) continue;
      if (message.type === 'decide' && message.reason) this.said(task, message.reason);
      session.reply(message);
      return;
    }
  }

  /** The choice of the person is for the whole team. */
  letJudge(): void {
    for (const { session } of this.mates.values()) session.letJudge();
  }

  async stop(): Promise<void> {
    const busy = [...this.mates.values()].filter(({ session }) => session.log.isBusy);
    await Promise.all(busy.map(({ session }) => session.stop()));
  }

  close(): void {
    for (const [task, { session }] of this.mates) {
      session.close();
      this.mirror(task);
    }
  }

  rename(title: string): void {
    for (const { session } of this.mates.values()) session.rename(title);
  }

  /** Everybody works in the same folder. */
  move(folder: string): void {
    for (const { session } of this.mates.values()) session.move(folder);
  }

  private hire(member: Member): Mate {
    const { id, folder, approvals, agents } = this.conversation;
    const effort = member.effort ?? this.conversation.effort;
    const conversation = newConversation({
      id: `${id}/${member.task}`,
      provider: member.provider,
      model: member.model,
      folder,
      approvals,
      effort,
      text: this.conversation.title,
      now: Date.now(),
    });
    conversation.sessionId = member.sessionId;
    if (this.conversation.origin) conversation.origin = this.conversation.origin;
    conversation.cost = member.cost;
    if (member.usage) conversation.usage = member.usage;
    // After a restart, its screen still shows its last work.
    const former = agents.find((agent) => agent.id === idOf(member.task, LEAD));
    const [lead] = conversation.agents;
    if (former && lead) Object.assign(lead, { ...former, id: LEAD, parentId: null });
    else if (lead && member.model !== DEFAULT_MODEL) lead.model = member.model;
    const options = this.options.sessionFor(member, conversation);
    const session = new Session(conversation, {
      ...options,
      onFinished: (agentId, activity) => options.onFinished?.(idOf(member.task, agentId), activity),
      onChange: () => {
        this.mirror(member.task);
        for (const done of [...this.waiting]) done();
        this.options.onChange();
      },
    });
    return { member, session, shown: new Map(), isDirect: false };
  }

  /** Shows the desk, the questions and the images of a teammate in the conversation. */
  private mirror(task: Task): void {
    const mate = this.mates.get(task);
    if (!mate) return;
    const { conversation } = this;
    const { member } = mate;
    const { agents, pending, sessionId, messages, cost, usage } = mate.session.log.conversation;
    const isHere = (id: string): boolean => isAt(id, task);

    const shown = agents.map((agent): Agent => ({
      ...agent,
      id: idOf(task, agent.id),
      parentId: agent.parentId === null ? LEAD : idOf(task, agent.parentId),
      provider: member.provider,
      ...(agent.id === LEAD ? { job: task, role: JOB_ROLE[task] } : {}),
      ...(member.tool === undefined ? {} : { tool: member.tool }),
    }));
    // Each desk keeps its place in the room.
    const place = conversation.agents.findIndex(({ id }) => isHere(id));
    const others = conversation.agents.filter(({ id }) => !isHere(id));
    others.splice(place === -1 ? others.length : place, 0, ...shown);
    conversation.agents = others;

    conversation.pending = [
      ...conversation.pending.filter(({ agentId }) => !isHere(agentId)),
      ...pending.map((one) => ({ ...one, agentId: idOf(task, one.agentId) })),
    ];
    for (const message of messages) {
      const { from, media, model, at } = message;
      // A report for the lead stays out of the chat, but not what was made.
      const text = mate.isDirect ? message.text : '';
      if (from === 'user' || (!media && !text.trim())) continue;
      const known = mate.shown.get(message);
      if (known) {
        // The answer is still being written.
        Object.assign(known, { from, text, model });
        continue;
      }
      const copy: ChatMessage = {
        id: nextId(conversation),
        from,
        text,
        provider: member.provider,
        ...(mate.isDirect ? { teammate: task } : {}),
        model,
        at,
        ...(media ? { media } : {}),
      };
      mate.shown.set(message, copy);
      conversation.messages.push(copy);
    }
    member.sessionId = sessionId;
    member.cost = cost;
    if (usage) member.usage = usage;
  }
}
