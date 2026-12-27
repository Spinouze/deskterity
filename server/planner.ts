import {
  fromRef,
  makersOf,
  selectModel,
  teamFor,
  teammatesOf,
  type Config,
} from '../shared/config.ts';
import { guessTasks } from '../shared/guess.ts';
import {
  projectOf,
  type Conversation,
  type ErrorCode,
  type ProviderId,
  type Request,
  type Scheduled,
} from '../shared/protocol.ts';
import { nextOf } from '../shared/schedule.ts';
import type { Pages } from './pages.ts';
import type { Projects } from './projects.ts';
import type { PlanMessage } from './requests.ts';
import type { Schedule } from './schedule.ts';
import type { Session } from './session.ts';
import type { Workforce } from './workforce.ts';

const MAX_SCHEDULED = 100;
const OFFLINE_MS = 10 * 60_000;

interface PlannerOptions {
  schedule: Schedule;
  projects: Projects;
  workforce: Workforce;
  pages: Pages;
  /** Whether the network of an AI is there. */
  isReachable?: (id: ProviderId) => Promise<boolean>;
  /** The choices of the person, once there are some. */
  choices: () => Config | null;
  sessionOf: (id: string) => Session | undefined;
  /** The files that go with a request are still there. */
  hasFiles: (ids: string[] | undefined) => Promise<boolean>;
  discover: () => Promise<void>;
  create: (
    request: Request,
    onMade: (conversation: Conversation) => void,
  ) => Promise<ErrorCode | undefined>;
}

/** The requests that leave by themselves. */
export class Planner {
  private readonly options: PlannerOptions;
  /** The models of each AI are known: a request can leave. */
  isReady = false;
  private offlineSince: number | null = null;

  constructor(options: PlannerOptions) {
    this.options = options;
  }

  async receive(message: PlanMessage, now = Date.now()): Promise<ErrorCode | undefined> {
    const { schedule, workforce, hasFiles } = this.options;
    const isPast = 'when' in message && message.when && nextOf(message.when, now) === null;
    if (isPast) return 'too-early';
    if (message.type === 'schedule') {
      const { request, when } = message;
      if (schedule.list.length >= MAX_SCHEDULED) return 'invalid-request';
      const { team = [], makers, accounts } = request;
      if (!workforce.knowsAccounts(accounts)) return 'invalid-request';
      const problem = workforce.check(request, team, makers, workforce.accountsFor(accounts));
      if (problem) return problem;
      if (!(await hasFiles(request.files))) return 'file-lost';
      await schedule.add(request, when, now);
    } else {
      const one = schedule.find(message.id);
      if (!one) return 'invalid-request';
      if (message.type === 'unschedule') await schedule.remove(one);
      else if (message.type === 'reschedule') await schedule.change(one, message, now);
      else await this.launch(one);
    }
    this.show();
    return undefined;
  }

  /** The requests whose moment came leave, one after the other. */
  async leave(now: number): Promise<void> {
    const { schedule } = this.options;
    // Right after the start, no model is known yet.
    if (!this.isReady) return;
    if (!(await this.hasNetwork(schedule.due(now), now))) return;
    const ready = await schedule.take(now);
    for (const one of ready ?? []) await this.launch(one);
    if (ready) this.show();
  }

  private show(): void {
    this.options.pages.broadcast({ type: 'scheduled', scheduled: this.options.schedule.list });
  }

  /** When it never comes, the request leaves all the same: the AI tells what is wrong. */
  private async hasNetwork(due: Scheduled[], now: number): Promise<boolean> {
    const { isReachable } = this.options;
    if (!isReachable || due.length === 0) return true;
    const ids = [...new Set(due.map(({ request }) => request.provider))];
    const isThere = (await Promise.all(ids.map(isReachable))).every(Boolean);
    if (!isThere) {
      this.offlineSince ??= now;
      if (now - this.offlineSince < OFFLINE_MS) return false;
    }
    // The AIs could not tell their models and quotas without it.
    if (isThere && this.offlineSince !== null) await this.options.discover();
    this.offlineSince = null;
    return true;
  }

  /** Auto chooses again at each start: the quotas and the AIs are no longer the same. */
  private choose(request: Request): Request {
    const { workforce } = this.options;
    const choices = this.options.choices();
    const means = workforce.meansFor(workforce.accountsFor(request.accounts));
    if (!request.auto || !choices) return request;
    // A single AI was wanted, whatever the request.
    if (!request.makers) {
      const best = selectModel(choices, means.providers, request.text);
      return best ? { ...request, provider: best.provider, model: best.model } : request;
    }
    const tasks = guessTasks(request.text);
    const auto = teamFor(tasks, choices, means);
    if (!auto) return request;
    const { provider, model, effort } = fromRef(auto.team.lead);
    return {
      ...request,
      provider,
      model,
      effort: effort ?? choices.effort,
      team: teammatesOf(auto.team, means.providers, means.tools),
      makers: makersOf(auto.team),
      auto: tasks.filter((task) => !auto.missing.includes(task)),
    };
  }

  private async launch(one: Scheduled): Promise<void> {
    const { schedule, projects, sessionOf, create } = this.options;
    const former = sessionOf(one.last?.conversationId ?? '');
    // It never works twice at once on the same thing.
    if (former?.log.isBusy) {
      const conversationId = former.log.conversation.id;
      return schedule.note(one, { at: Date.now(), conversationId, problem: 'agent-busy' });
    }
    const { project } = one.request;
    if ('folder' in project && !projects.find(project.folder)) {
      // The person took it out of the list since.
      const problem = 'folder-not-found';
      return schedule.note(one, { at: Date.now(), conversationId: null, problem });
    }
    let made: Conversation | null = null;
    const problem = await create(this.choose(one.request), (conversation) => {
      conversation.scheduled = { id: one.id };
      // Nobody is there to answer: what was accepted the last time still is.
      if (former?.log.conversation.isTrusted) conversation.isTrusted = true;
      made = conversation;
    }).catch((error: unknown) => {
      console.error('Deskterity:', error);
      return 'unknown' as const;
    });
    const { id } = (made ?? {}) as Partial<Conversation>;
    // The next ones work in the project that the first one made.
    if (made) one.request.project = { folder: projectOf(made) };
    if (former && problem === undefined) this.putAway(former);
    await schedule.note(one, {
      at: Date.now(),
      conversationId: id ?? null,
      ...(problem ? { problem } : {}),
    });
  }

  /** The former answer leaves the list, once the person read it and did nothing more with it. */
  private putAway(former: Session): void {
    const { id, scheduled, isPinned, messages } = former.log.conversation;
    const hasMore = messages.filter(({ from }) => from === 'user').length > 1;
    if (scheduled?.isSeen && !isPinned && !hasMore && !this.options.pages.show(id))
      former.place({ isArchived: true });
  }
}
