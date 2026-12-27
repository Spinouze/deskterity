import { randomUUID } from 'node:crypto';
import { isOutOfQuota } from './quota.ts';
import type {
  Activity,
  Agent,
  Approvals,
  Attachment,
  ChatMessage,
  Conversation,
  Effort,
  Line,
  Media,
  ProviderId,
} from '../shared/protocol.ts';
import { roleFor, toLines, type Description } from './describe.ts';

export const LEAD = 'lead';
/** Enough for a long day of work: what each request did can still be looked at. */
const MAX_ACTIVITIES = 400;
const MAX_THOUGHT = 4000;
/** Reading or correcting a file does not make a new one. */
const MAKES = new Set<Activity['kind']>(['write', 'run', 'tool']);
const REVIEW = /review|relect|reli[ts]/i;

export interface NewConversation {
  id: string;
  provider: ProviderId;
  folder: string;
  model: string;
  approvals: Approvals;
  effort: Effort;
  text: string;
  now: number;
}

/** The start of the first request. */
export function titleFrom(text: string): string {
  const firstLine = text.split('\n', 1)[0] ?? '';
  return firstLine.length > 60 ? `${firstLine.slice(0, 59)}…` : firstLine;
}

/** The name of the next message. Those that left when the person went back keep theirs. */
export function nextId(conversation: Conversation): string {
  const count = Math.max(conversation.said ?? 0, conversation.messages.length) + 1;
  if (conversation.said !== undefined) conversation.said = count;
  return `m${count}`;
}

export function newConversation({ text, now, ...init }: NewConversation): Conversation {
  return {
    ...init,
    title: titleFrom(text),
    createdAt: now,
    updatedAt: now,
    sessionId: null,
    cost: null,
    messages: [],
    agents: [newAgent(LEAD, null, '')],
    pending: [],
  };
}

function newAgent(id: string, parentId: string | null, task: string): Agent {
  return { id, parentId, model: null, role: 'plan', task, status: 'idle', activities: [] };
}

/**
 * The state of one conversation: desks, screens and chat. Each AI reports its
 * work here in the same words, so the page does not depend on the brand.
 */
export class Worklog {
  readonly conversation: Conversation;
  /** Called when an action is over, to look for what it made. */
  onFinished: (activity: Activity, agent: Agent) => void = () => undefined;
  private readonly now: () => number;
  private readonly reviewers = new Set<string>();
  private readonly thoughts = new Map<Agent, { text: string; activity?: Activity }>();
  private streaming: ChatMessage | null = null;
  private interrupted = false;

  constructor(conversation: Conversation, now: () => number = Date.now) {
    this.conversation = conversation;
    this.now = now;
  }

  get lead(): Agent {
    return this.agent(LEAD) ?? this.addAgent(newAgent(LEAD, null, ''));
  }

  private background = false;
  /** The turn is over, but a command still runs: its end starts another turn. */
  private waitingForTasks = false;

  set hasBackgroundTasks(active: boolean) {
    this.background = active;
    if (!active && this.waitingForTasks) {
      this.waitingForTasks = false;
      if (this.lead.status === 'working') this.lead.status = 'done';
    }
  }

  get isBusy(): boolean {
    return this.conversation.agents.some(
      ({ status }) => status === 'working' || status === 'waiting',
    );
  }

  agent(id: string): Agent | undefined {
    return this.conversation.agents.find((agent) => agent.id === id);
  }

  touch(): void {
    this.conversation.updatedAt = this.now();
  }

  userSaid(text: string, files: Attachment[] = [], isOwn = false): void {
    const { conversation } = this;
    conversation.agents = conversation.agents.filter(
      ({ id, job, status }) => id === LEAD || job || status === 'working' || status === 'waiting',
    );
    const message = this.say('user', text);
    if (files.length > 0) message.files = files;
    if (isOwn) message.isOwn = true;
    this.waitingForTasks = false;
    this.lead.task = text;
    this.lead.status = 'working';
    delete conversation.emptyUntil;
    delete conversation.wakesAt;
    delete conversation.isCut;
  }

  /** The person pressed stop: the end that follows is not a failure. */
  interrupt(): void {
    // Between two turns, no end follows.
    this.interrupted = !this.waitingForTasks;
    this.stopAll('paused');
  }

  failed(text: string): void {
    this.say('error', text);
    this.stopAll('failed');
    if (isOutOfQuota(text)) this.fallAsleep();
  }

  stopAll(status: 'failed' | 'paused' | 'idle'): void {
    this.finishThoughts();
    this.waitingForTasks = false;
    this.background = false;
    // After a stop, the text already received may still come once more, complete.
    if (!this.interrupted) this.streaming = null;
    for (const agent of this.conversation.agents) {
      if (agent.status === 'working' || agent.status === 'waiting') agent.status = status;
      for (const activity of agent.activities) {
        if (activity.state !== 'running') continue;
        activity.state = 'error';
        activity.endedAt = this.now();
      }
    }
  }

  /** The quota is used up: the agent sleeps until it comes back. */
  fallAsleep(until?: number): void {
    this.lead.status = 'sleeping';
    if (until === undefined) delete this.conversation.emptyUntil;
    else this.conversation.emptyUntil = until;
  }

  /** The answer to one request is over, with the reason when it failed. */
  endTurn(problem: string | null): void {
    this.finishThoughts();
    this.streaming = null;
    if (this.interrupted) {
      this.interrupted = false;
      return;
    }
    if (this.lead.status === 'sleeping') return;
    this.waitingForTasks = this.background && problem === null;
    this.lead.status = problem !== null ? 'failed' : this.waitingForTasks ? 'working' : 'done';
    if (problem !== null && this.conversation.messages.at(-1)?.from !== 'error') {
      this.say('error', problem);
    }
    if (problem !== null && isOutOfQuota(problem)) this.fallAsleep();
  }

  isWorking(agent: Agent): void {
    if (agent.id === LEAD) this.waitingForTasks = false;
    if (!this.interrupted) agent.status = 'working';
  }

  beginThought(agent: Agent): void {
    this.finishThought(agent);
    if (!this.interrupted) this.thoughts.set(agent, { text: '' });
  }

  appendThought(agent: Agent, text: string): void {
    if (!text || this.interrupted) return;
    if (!this.thoughts.has(agent)) this.beginThought(agent);
    const thought = this.thoughts.get(agent);
    if (!thought || thought.text.length >= MAX_THOUGHT) return;
    thought.text += text.slice(0, MAX_THOUGHT - thought.text.length);
    if (!thought.activity) {
      if (!thought.text.trim()) return;
      thought.activity = this.record(
        agent,
        { id: randomUUID(), kind: 'think', title: '', lines: [] },
        'running',
      );
    }
    thought.activity.lines = thought.text.split(/\r?\n/).map((text) => ({ mark: ' ', text }));
  }

  finishThought(agent: Agent): void {
    const activity = this.thoughts.get(agent)?.activity;
    this.thoughts.delete(agent);
    if (!activity) return;
    activity.state = 'ok';
    activity.endedAt = this.now();
  }

  private finishThoughts(): void {
    for (const agent of this.thoughts.keys()) this.finishThought(agent);
  }

  beginText(): void {
    this.finishThought(this.lead);
    this.streaming = this.say('agent', '');
  }

  appendText(text: string): void {
    this.finishThought(this.lead);
    if (!this.streaming) this.beginText();
    if (this.streaming) this.streaming.text += text;
  }

  /** Closes the text being written, or adds it when it came in one piece. */
  finishText(text?: string, isError = false): void {
    const message = this.streaming ?? (text === undefined ? null : this.say('agent', text));
    this.streaming = null;
    if (!message) return;
    if (text !== undefined) message.text = text;
    if (isError) message.from = 'error';
    if (message.text.trim()) this.recordText(this.lead, message.text);
  }

  recordText(agent: Agent, text: string): void {
    const id = `text-${agent.activities.length}-${this.now()}`;
    this.record(agent, { id, kind: 'text', title: '', lines: toLines(text) }, 'ok');
  }

  startActivity(agent: Agent, id: string, description: Description): void {
    this.record(agent, { id, ...description }, 'running');
  }

  activity(id: string): Activity | undefined {
    for (const agent of this.conversation.agents) {
      const found = agent.activities.findLast((activity) => activity.id === id);
      if (found) return found;
    }
    return undefined;
  }

  finishActivity(id: string, isError: boolean, output?: Line[]): void {
    const activity = this.activity(id);
    if (!activity || activity.kind === 'think') return;
    activity.state = isError ? 'error' : 'ok';
    activity.endedAt = this.now();
    if (output) activity.lines = output;
    const agent = this.conversation.agents.find(({ activities }) => activities.includes(activity));
    if (agent) this.onFinished(activity, agent);
  }

  /** From here, the AI only remembers a summary of what is above. */
  summarized(): void {
    this.say('note', '');
  }

  /** Shows media on the screen of the agent. What it made also stays in the chat. */
  attach(activity: Activity, agent: Agent, media: Media[]): void {
    activity.media = media;
    if (!MAKES.has(activity.kind)) return;
    const { messages } = this.conversation;
    const known = new Set(
      messages.flatMap((message) => message.media ?? []).map(({ file }) => file),
    );
    const added = media.filter(({ file }) => !known.has(file));
    if (added.length === 0) return;
    const message = this.say('agent', '');
    message.model = agent.model;
    if (agent.provider) message.provider = agent.provider;
    message.media = added;
  }

  addHelper(id: string, parentId: string, task: string, kind = ''): Agent {
    const known = this.agent(id);
    if (known) return known;
    const helper = this.addAgent(newAgent(id, parentId, task));
    helper.status = 'working';
    if (REVIEW.test(`${kind} ${task}`)) {
      this.reviewers.add(id);
      helper.role = 'review';
    }
    return helper;
  }

  private record(
    agent: Agent,
    activity: Omit<Activity, 'at' | 'state'>,
    state: Activity['state'],
  ): Activity {
    if (activity.kind !== 'think') this.finishThought(agent);
    const entry = { ...activity, at: this.now(), state };
    agent.activities.push(entry);
    if (agent.activities.length > MAX_ACTIVITIES) {
      // What can be looked at is kept longer.
      const thought = agent.activities.findIndex(
        ({ kind, state }) => kind === 'think' && state !== 'running',
      );
      const plain =
        thought >= 0 ? thought : agent.activities.findIndex(({ media }) => media === undefined);
      agent.activities.splice(plain < agent.activities.length - 1 ? Math.max(plain, 0) : 0, 1);
    }
    if (activity.kind !== 'think' && !this.reviewers.has(agent.id)) agent.role = roleFor(activity);
    return entry;
  }

  private addAgent(agent: Agent): Agent {
    this.conversation.agents.push(agent);
    return agent;
  }

  private say(from: ChatMessage['from'], text: string): ChatMessage {
    const { messages } = this.conversation;
    const model = from === 'agent' ? this.lead.model : null;
    const message: ChatMessage = {
      id: nextId(this.conversation),
      from,
      text,
      model,
      at: this.now(),
    };
    messages.push(message);
    return message;
  }
}
