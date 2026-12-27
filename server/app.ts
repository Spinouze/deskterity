import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  accountIn,
  canJudge,
  clientMessage,
  DEFAULT_MODEL,
  effortFor,
  isForComputer,
  levelsOf,
  MAIN_ACCOUNT,
  projectOf,
  seenBy,
  SEVERAL,
  TASKS,
  type Choice,
  type ClientMessage,
  type ConfigState,
  type Conversation,
  type ErrorCode,
  type ProviderId,
  type Request,
  type ServerMessage,
  type Task,
  type GitMessage,
  type TerminalMessage,
} from '../shared/protocol.ts';
import {
  fromRef,
  isAi,
  makersOf,
  nextTeam,
  OWN_TOOL,
  planOf,
  quotaBack,
  takeover,
  teammatesOf,
  type Config,
} from '../shared/config.ts';
import { guessTasks } from '../shared/guess.ts';
import { isMedia, type MediaTask } from '../shared/services.ts';
import { type Accounts } from './accounts.ts';
import { adviseTeam, askOnce } from './advisor.ts';
import { AccountDesk } from './account-desk.ts';
import { Newcomers } from './newcomers.ts';
import { answerGuide } from './answers.ts';
import { fileIn, openFile } from './files.ts';
import { apartGuide, readNotes, wishesGuide } from './wishes.ts';
import type { Awake } from './awake.ts';
import { isFolder, isInside, userFolder } from './computer.ts';
import type { Copies, Copy } from './copies.ts';
import { BRANDS } from './crew.ts';
import { appDesk, makerDesk } from './desks.ts';
import type { Attachments } from './attachments.ts';
import type { Endpoint } from './driver.ts';
import { copyUntil, cutAt } from './branch.ts';
import { findIn } from './find.ts';
import type { History } from './history.ts';
import type { FilmInstaller } from './film-install.ts';
import { Refusal, type Git } from './git.ts';
import { modelNow, type OldConversations } from './imports.ts';
import { diskLetters, type Films } from './films.ts';
import { Launcher } from './launcher.ts';
import { Machine } from './machine.ts';
import { Makers } from './makers.ts';
import type { MediaStore } from './media.ts';
import { briefOf, Pages, type Send } from './pages.ts';
import { lookForPages, type Previews } from './preview.ts';
import { isSameFolder, nameFrom, type Projects } from './projects.ts';
import type { Phones } from './phones.ts';
import { Places } from './places.ts';
import { Planner } from './planner.ts';
import { note, SAME_PROGRAMS, type Providers } from './providers.ts';
import {
  isAboutAccounts,
  isAboutComputer,
  isAboutPlaces,
  isAboutPlans,
  isAboutSettings,
  isForGit,
  isForTerminals,
  type Asked,
} from './requests.ts';
import { mayAsk } from './rights.ts';
import { Apps } from './running.ts';
import { Session, type Given, type SessionOptions } from './session.ts';
import { closePrograms } from './rpc.ts';
import { damaged } from './saved.ts';
import { TOO_LATE_MS, type Schedule } from './schedule.ts';
import type { Spending } from './spending.ts';
import type { Startup } from './startup.ts';
import type { SettingsFile } from './settings.ts';
import { SettingsDesk } from './settings-desk.ts';
import { MAKING, createMakerServer, createSetupServer, RUNNING } from './setup.ts';
import type { Store } from './store.ts';
import type { Terminals } from './terminals.ts';
import { Team } from './team.ts';
import type { ToolHub } from './tools.ts';
import type { Vault } from './vault.ts';
import { Versions } from './versions.ts';
import { Workforce } from './workforce.ts';
import type { OfflineVoices } from './voices.ts';
import { newConversation, titleFrom } from './worklog.ts';

const joined = (...parts: string[]): string => parts.filter(Boolean).join('\n\n');

/** How often to look for the quotas that came back, and for the requests that must leave. */
const CLOCK_MS = 15_000;
const MARGIN_MS = 60_000;
const PATIENCE_MS = 5 * 60_000;
const SOON_MS = 12 * 60 * 60_000;
/** The end of the turn of an AI that has no quota left. */
const SETTLE_MS = 1500;
/** An hour that is always wrong must not fill the conversation. */
const MAX_WAKES = 3;
/** The same word in French and in English. */
const GO_ON = 'Continue.';
const MAX_REQUEST = 4000;

/** What the AI must know when Deskterity stopped in the middle of its work. */
function afterCut({ messages }: Conversation): string {
  const last = messages.findLast(
    ({ from, isOwn, teammate }) => from === 'user' && !isOwn && !teammate,
  );
  return `<cut>
Deskterity was closed in the middle of your work, and is open again. Your last action may be unfinished, and the programs you had started are stopped. Look at the state of the files first, do not do again what is done, and finish the last request of the user:

${last?.text.slice(0, MAX_REQUEST) ?? ''}
</cut>`;
}
const REFRESH_MS = 120;
const LATE_MS = 600;
const SAVE_MS = 1500;

export interface AppOptions {
  /** The consoles of the person. */
  terminals?: Terminals;
  /** The versions of the projects. */
  git?: Git;
  /** The copies of the projects, for the conversations that work apart. */
  copies?: Copies;
  /** The requests that leave by themselves. */
  schedule?: Schedule;
  startup?: Startup;
  phones?: Phones;
  /** What the work is worth at the public prices. */
  spending?: Spending;
  /** Whether the network of an AI is there. */
  isReachable?: (id: ProviderId) => Promise<boolean>;
  /** The conversations that the other apps keep on this computer. */
  old?: OldConversations;
  /** Where the files that the person gives are kept. */
  attachments?: Attachments;
  /** Keeps the files as they were before each request. */
  history?: History;
  /** When this test version was made, if it is one. */
  build?: number | null;
  store: Store;
  providers: Providers;
  /** The same as the one of the providers. */
  accounts?: Accounts;
  settings: SettingsFile;
  vault: Vault;
  tools: ToolHub;
  media: MediaStore;
  previews: Previews;
  projects: Projects;
  awake?: Awake;
  voices?: OfflineVoices;
  films?: Films;
  installer?: FilmInstaller;
  makers?: Makers;
  apps?: Apps;
  checkKey?: (key: string) => Promise<boolean>;
}

/** What every AI can do here, whatever its brand. */
const MEANS = `<media>\n${MAKING}\n</media>\n\n<apps>\n${RUNNING}\n</apps>`;

/** What the chat can list. The window shows them all. */
const MAX_CHANGES = 200;
/** Starting each program for its quota takes some seconds. */
const QUOTAS_MS = 2 * 60_000;
const WITH_QUOTA: readonly ProviderId[] = ['claude', 'codex', 'gemini'];
/** Longer than the notice that offers to undo. */
const REGRET_MS = 10 * 60_000;

/** Holds the conversations and keeps every open page up to date. */
export class App {
  private readonly options: AppOptions;
  private readonly sessions = new Map<string, Session>();
  /** Deleted a moment ago: the person can still change their mind. */
  private readonly deleted = new Map<string, Conversation>();
  /** The conversations whose quota ran out, and that know it. */
  private readonly asleep = new Set<string>();
  /** A computer that slept would make a long timer late. */
  private readonly clock = setInterval(() => this.wake(), CLOCK_MS).unref();
  /** When the quotas were last asked to every program. */
  private quotasAt = 0;
  /** Conversations of the other apps are being copied. */
  private isTaking = false;
  private readonly pages = new Pages();
  private readonly refreshes = new Map<string, NodeJS.Timeout>();
  private readonly looks = new Map<string, string | null>();
  /** The pages that wait for the advice of an AI. */
  private readonly advices = new Map<Send, AbortController>();
  private readonly versions: Versions | null;
  private readonly makers: Makers;
  private readonly workforce: Workforce;
  private readonly places: Places;
  private readonly machine: Machine;
  private readonly settings: SettingsDesk;
  private readonly accounts: AccountDesk;
  private readonly newcomers: Newcomers;
  private readonly planner: Planner | null;
  readonly launcher: Launcher;
  /** All the choices of the person, once there are some. */
  private choices: Config | null = null;
  private config: Pick<
    Config,
    | 'answers'
    | 'summary'
    | 'awake'
    | 'resume'
    | 'comfyui'
    | 'wishes'
    | 'notes'
    | 'editor'
    | 'whenEmpty'
    | 'copies'
  > & {
    history?: boolean;
    models?: Pick<Config['models'], MediaTask>;
  } = {
    answers: 'balanced',
    wishes: '',
    notes: true,
    editor: 'folder',
    whenEmpty: 'ask',
    copies: 'busy',
    summary: 'off',
    awake: false,
    resume: true,
  };
  private readonly saves = new Map<string, NodeJS.Timeout>();
  /** The conversations whose copy is being looked at. */
  private readonly weighed = new Set<string>();

  constructor(options: AppOptions) {
    this.options = options;
    this.makers = options.makers ?? new Makers({ downloads: () => userFolder('downloads') });
    const { pages } = this;
    const workforce = new Workforce(options);
    const choices = (): Config | null => this.choices;
    const sessions = (): Session[] => [...this.sessions.values()];
    this.workforce = workforce;
    this.places = new Places({
      ...options,
      pages,
      conversations: () => sessions().map(({ log }) => log.conversation),
      empty: (project) => this.empty(project),
    });
    this.machine = new Machine({ ...options, pages, discover: (only) => this.discover(only) });
    this.settings = new SettingsDesk({
      ...options,
      workforce,
      pages,
      choices,
      use: (settings) => this.use(settings),
    });
    this.newcomers = new Newcomers({
      ...options,
      workforce,
      discover: (only) => this.discover(only),
    });
    this.accounts = new AccountDesk({
      ...options,
      workforce,
      pages,
      sessions,
      startWith: (id, account) => this.sessionFor(id, account),
    });
    const { schedule } = options;
    this.planner = schedule
      ? new Planner({
          ...options,
          schedule,
          workforce,
          pages,
          choices,
          sessionOf: (id) => this.sessions.get(id),
          hasFiles: async (ids) => (await this.collect(ids)) !== null,
          discover: () => this.discover(),
          create: (request, onMade) => this.create(request, () => undefined, onMade),
        })
      : null;
    const { films, installer } = options;
    if (films) films.onChange = () => this.broadcast({ type: 'direct', direct: workforce.direct });
    if (installer) {
      installer.onChange = () => {
        this.stayAwake();
        this.broadcast({ type: 'films', films: installer.info });
      };
      installer.onMoved = (folder, isHere) => this.settings.moveFilms(folder, isHere);
    }
    options.tools.onChange = () => this.broadcast({ type: 'tools', tools: options.tools.infos });
    const { phones, voices, terminals, git } = options;
    this.versions = git
      ? new Versions({
          git,
          isAtWork: (isConcerned) => this.sessionsIn(isConcerned).some(({ log }) => log.isBusy),
          onTouched: (isConcerned) => {
            for (const session of this.sessionsIn(isConcerned)) session.noteFiles('versions');
          },
          onActed: (isConcerned) => {
            for (const { log } of this.sessions.values()) {
              const { apart, folder } = log.conversation;
              if (apart && (isConcerned(folder) || isConcerned(apart.project)))
                void this.weigh(log.conversation);
            }
          },
          writer: () => workforce.lightest,
          ask: (by, text, signal) => askOnce(by, text, this.sessionFor(by.provider), signal),
        })
      : null;
    if (options.copies) {
      options.copies.isUsed = (folder) =>
        this.kept.some((conversation) => conversation.folder === folder);
      options.copies.onLeave = (root) => terminals?.leave((folder) => isInside(root, folder));
    }
    if (terminals) {
      terminals.onChange = () => this.broadcast({ type: 'terminals', terminals: terminals.state });
    }
    if (phones) {
      phones.onChange = () => this.broadcast({ type: 'phones', phones: phones.access });
    }
    if (voices) {
      voices.onChange = () => {
        this.stayAwake();
        this.broadcast({ type: 'voices', voices: voices.infos });
      };
    }
    const { local } = options.providers;
    local.ai.onChange = () => {
      this.stayAwake();
      this.broadcast({ type: 'provider', provider: local.info });
    };
    options.tools.createSetup = (owner) => {
      const [id = '', task] = owner.split('/');
      const session = this.sessions.get(id);
      const { team } = session ?? {};
      if (!session || !team) return null;
      const member = session.log.conversation.team?.find(
        (one) => one.task === task && !one.isFormer,
      );
      const { tools, vault } = options;
      const makers = makerDesk(
        {
          makers: this.makers,
          tools,
          vault,
          workforce,
          usual: (media) => this.config.models?.[media],
        },
        session,
        team,
        member ?? session.log.conversation,
      );
      const apps = appDesk(this.launcher, session, member?.task);
      if (task !== undefined) return createMakerServer(makers, apps);
      return createSetupServer(this.settings.deskFor(session), team, makers, apps);
    };
    this.launcher = new Launcher({
      apps: options.apps ?? new Apps(),
      previews: options.previews,
      find: (id) => this.sessions.get(id)?.log.conversation,
      onChange: (conversation) => this.changed(conversation),
    });
  }

  async load(): Promise<void> {
    await this.options.vault.load();
    await this.options.voices?.load();
    await this.options.installer?.load(diskLetters());
    this.use(await this.options.settings.read());
    await this.options.projects.load();
    await this.options.schedule?.load();
    await this.options.spending?.load();
    await this.options.copies?.load();
    for (const id of SEVERAL) this.accounts.settle(id);
    for (const conversation of await this.options.store.load()) {
      await this.listProjectOf(conversation);
      this.options.spending?.priceOld(conversation);
      this.open(conversation);
    }
    // A conversation that could not be read still needs its files.
    if (damaged.length === 0) await this.tidy();
  }

  /** Asks each program for its models and quota, without making the page wait. */
  async discover(only?: readonly ProviderId[]): Promise<void> {
    const { providers } = this.options;
    await Promise.all(
      (only ? only.map((id) => providers[id]) : Object.values(providers)).map(async (provider) => {
        try {
          await provider.discover();
          this.broadcast({ type: 'provider', provider: provider.info });
        } catch (error) {
          console.error(`Deskterity: ${provider.info.id}:`, error);
        }
      }),
    );
    if (!only && this.planner) this.planner.isReady = true;
  }

  connect(send: Send): () => void {
    this.pages.add(send);
    this.greet(send).catch((error: unknown) => {
      console.error('Deskterity:', error);
      send({ type: 'error', code: 'unknown' });
    });
    return () => {
      this.pages.remove(send);
      this.options.terminals?.forget(send);
      this.versions?.forget(send);
      this.advices.get(send)?.abort();
    };
  }

  hasPages(): boolean {
    return this.pages.size > 0;
  }

  /** An answer of the person would be lost if the program stopped now. */
  isWaiting(): boolean {
    return [...this.sessions.values()].some(({ log }) => log.conversation.pending.length > 0);
  }

  /** A work goes on soon by itself: the program must still be there. */
  isExpecting(now = Date.now()): boolean {
    return (
      this.options.schedule?.isActive === true ||
      this.options.phones?.isExpected === true ||
      [...this.sessions.values()].some(({ log }) => {
        const { wakesAt = Infinity, scheduled, pending } = log.conversation;
        // Nobody was there to answer when it left: its question waits for the person.
        return wakesAt < now + SOON_MS || (scheduled !== undefined && pending.length > 0);
      })
    );
  }

  /** An agent that waits for an answer is not at work: nobody is there to give it. */
  isBusy(): boolean {
    return (
      this.options.voices?.isDownloading === true ||
      this.options.installer?.isWorking === true ||
      this.options.providers.local.ai.isPulling ||
      [...this.sessions.values()].some(({ log }) =>
        log.conversation.agents.some(({ status }) => status === 'working'),
      )
    );
  }

  /** A program that the person started runs in one of their consoles. */
  hasRunning(): boolean {
    return this.options.terminals?.isBusy === true;
  }

  private stayAwake(): void {
    this.options.awake?.set(this.config.awake && this.isBusy());
  }

  private async greet(send: Send): Promise<void> {
    // Read each time: the file may have been edited by hand.
    const settings = await this.options.settings.read();
    this.use(settings);
    send({
      type: 'hello',
      build: this.options.build ?? null,
      conversations: [...this.sessions.values()].map(({ log }) => briefOf(log.conversation)),
      providers: this.workforce.infos,
      projects: this.options.projects.list,
      projectsHome: this.options.projects.home,
      settings,
      tools: this.options.tools.infos,
      voices: this.options.voices?.infos ?? [],
      direct: this.workforce.direct,
      films: this.options.installer?.info ?? null,
      scheduled: this.options.schedule?.list ?? [],
      startup: this.options.startup?.isOn ?? null,
      isPhone: false,
      phones: this.options.phones?.access ?? null,
      terminals: this.options.terminals?.state ?? null,
      damaged: [...damaged],
    });
    // These programs come and go: the others are only looked for at the start.
    await this.discover(SAME_PROGRAMS);
  }

  /** A file with a mistake changes nothing. */
  private use({ config }: ConfigState): void {
    if (!config) return;
    this.config = config;
    this.choices = config;
    this.stayAwake();
    this.options.tools.apply(config.tools);
    this.options.films?.look(config.comfyui).catch((error: unknown) => {
      console.error('Deskterity:', error);
    });
  }

  async receive(raw: string, send: Send): Promise<void> {
    const fail = (code: ErrorCode): void => send({ type: 'error', code });
    try {
      const parsed = clientMessage.safeParse(JSON.parse(raw));
      if (!parsed.success) return fail('invalid-request');
      if (send.isPhone && !mayAsk(parsed.data, (message) => this.isOpen(message))) {
        return fail('not-from-phone');
      }
      const code = await this.handle(parsed.data, send);
      if (code) fail(code);
    } catch (error) {
      if (error instanceof SyntaxError) return fail('invalid-request');
      console.error('Deskterity:', error);
      fail('unknown');
    }
  }

  async close(): Promise<void> {
    clearInterval(this.clock);
    for (const advice of this.advices.values()) advice.abort();
    this.options.awake?.set(false);
    const cut: string[] = [];
    for (const [id, session] of this.sessions) {
      if (session.log.isBusy) {
        session.log.conversation.isCut = true;
        cut.push(id);
      }
      this.makers.stop(id);
      session.close();
    }
    await this.options.phones?.close();
    this.options.terminals?.close();
    this.versions?.close();
    this.options.copies?.close();
    await this.launcher.close();
    await this.options.tools.close();
    await this.options.providers.local.ai.close();
    await this.options.voices?.close();
    await this.options.installer?.close();
    await this.options.films?.close();
    const unsaved = [...new Set([...this.saves.keys(), ...cut])];
    for (const timer of [...this.saves.values(), ...this.refreshes.values()]) clearTimeout(timer);
    await Promise.all(
      unsaved.map((id) => {
        const session = this.sessions.get(id);
        return session && this.options.store.save(session.log.conversation);
      }),
    );
    await closePrograms();
  }

  /** The agents may already do everything there without asking. */
  private isOpen(message: ClientMessage): boolean {
    if ('conversationId' in message) {
      return this.sessions.get(message.conversationId)?.log.conversation.approvals === 'all';
    }
    if (message.type === 'reschedule') {
      const known = this.options.schedule?.list.find(({ id }) => id === message.id);
      return known?.request.approvals === 'all';
    }
    return this.choices?.approvals === 'all';
  }

  /** Every conversation is in a project of the list. */
  private async listProjectOf(conversation: Conversation): Promise<void> {
    const { apart, folder, title } = conversation;
    const project = await this.options.projects.add(projectOf(conversation));
    if (!apart) {
      conversation.folder = project.folder;
      return;
    }
    apart.project = project.folder;
    await this.options.copies?.adopt({ folder, title, ...apart });
  }

  private async useTerminals(message: TerminalMessage, send: Send): Promise<ErrorCode | undefined> {
    const { terminals } = this.options;
    // Asked once more here: nothing else on the computer is as open as a console.
    if (!terminals || send.isPhone) return 'terminal-refused';
    if (message.type !== 'terminal-open') return terminals.receive(message, send);
    const folder = this.places.find(message.folder);
    if (folder === null) return 'folder-not-found';
    return terminals.receive({ ...message, folder }, send);
  }

  private async useGit(message: GitMessage, send: Send): Promise<ErrorCode | undefined> {
    const folder = this.places.find(message.folder);
    if (!this.versions || folder === null || !(await isFolder(folder))) return 'folder-not-found';
    // A copy has a branch of its own, and joins its project in another way.
    const isOfProject = message.type === 'git-branch' || message.type === 'git-join';
    if (isOfProject && !this.options.projects.find(folder)) return 'invalid-request';
    return this.versions.receive(message, folder, send);
  }

  /** What it can still come back to is kept too. */
  private get kept(): Conversation[] {
    return [
      ...[...this.sessions.values()].map(({ log }) => log.conversation),
      ...this.deleted.values(),
    ];
  }

  private copyOf({ apart, folder }: Conversation): Copy | undefined {
    return apart && this.options.copies?.find(folder);
  }

  /** The folder where a conversation works. A copy that was taken away is made again. */
  private async isThere(conversation: Conversation): Promise<boolean> {
    if (await isFolder(conversation.folder)) return true;
    const copy = this.copyOf(conversation);
    return copy !== undefined && (await this.options.copies?.makeAgain(copy)) === true;
  }

  /** Looks at what a copy holds, that its project does not have. */
  private async weigh(conversation: Conversation): Promise<void> {
    const { id, apart } = conversation;
    const copy = this.copyOf(conversation);
    const isBusy = (): boolean => this.sessions.get(id)?.log.isBusy !== false;
    if (!apart || !copy || isBusy() || this.weighed.has(id)) return;
    this.weighed.add(id);
    try {
      const waiting = await this.options.copies?.look(copy);
      if (!waiting || isBusy() || isDeepStrictEqual(waiting, apart.waiting)) return;
      apart.waiting = waiting;
      this.changed(conversation);
    } catch (error) {
      console.error('Deskterity:', error);
    } finally {
      this.weighed.delete(id);
    }
  }

  /** The copy of a new conversation, when it needs one. */
  private async partFrom(
    { isApart, text }: Pick<Request, 'isApart' | 'text'>,
    project: string,
  ): Promise<Copy | ErrorCode | null> {
    const { copies } = this.options;
    const { copies: when } = this.config;
    const isUsual = when === 'always' || (when === 'busy' && this.isAtWork(project));
    if (!copies || !(isApart ?? isUsual)) return null;
    try {
      return await copies.make(project, titleFrom(text));
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      const { problem, detail } = error.result;
      console.error('Deskterity:', problem, detail);
      // Nobody asked for it: the work goes on as it did before the copies.
      if (isApart === undefined) return null;
      return problem === 'no-room' ? 'no-room' : 'copy-refused';
    }
  }

  /** From its copy to the project. What was not added stays in a branch, or is lost for good. */
  private async bringHome(session: Session, keeps: boolean): Promise<ErrorCode | undefined> {
    const { conversation } = session.log;
    const { apart } = conversation;
    const { copies } = this.options;
    if (!apart || !copies) return 'invalid-request';
    if (!(await isFolder(apart.project))) return 'folder-not-found';
    if (session.log.isBusy) return 'agent-busy';
    const copy = this.copyOf(conversation);
    await this.launcher.forget(conversation);
    const branch = keeps ? apart.branch : null;
    if (!session.move(apart.project, { kind: 'home', branch })) return 'agent-busy';
    // A folder with thousands of files takes its time to go.
    if (copy) void copies.drop(copy, keeps).then(() => this.versions?.note(apart.project));
    return undefined;
  }

  /** Put away with nothing left to add: its copy would only take room. */
  private async release(session: Session): Promise<void> {
    const { conversation } = session.log;
    const copy = this.copyOf(conversation);
    const waiting = copy && (await this.options.copies?.look(copy));
    if (!waiting || waiting.files + waiting.versions > 0 || !conversation.isArchived) return;
    await this.bringHome(session, true);
  }

  private sessionsIn(isConcerned: (folder: string) => boolean): Session[] {
    return [...this.sessions.values()].filter(({ log }) => isConcerned(log.conversation.folder));
  }

  private async handle(message: ClientMessage, send: Send): Promise<ErrorCode | undefined> {
    if (isForTerminals(message)) return this.useTerminals(message, send);
    if (isForGit(message)) return this.useGit(message, send);
    if (isAboutAccounts(message)) return this.accounts.receive(message, send);
    if (message.type === 'set-up') return this.newcomers.receive(message, send);
    if (isAboutPlans(message))
      return this.planner ? this.planner.receive(message) : 'invalid-request';
    if (isAboutPlaces(message)) return this.places.receive(message, send);
    if (isAboutComputer(message)) return this.machine.receive(message);
    if (isAboutSettings(message)) return this.settings.receive(message, send);
    switch (message.type) {
      case 'create':
        return this.create(message, send);
      case 'advise':
        return this.advise(message.ask, send);
      case 'take-old':
        return this.takeOld(message, send);
      case 'restore':
        return this.restore(message.conversationId);
      case 'search': {
        const conversations = [...this.sessions.values()].map(({ log }) => log.conversation);
        send({ type: 'found', text: message.text, results: findIn(conversations, message.text) });
        return undefined;
      }
      case 'list-old': {
        const conversations = (await this.options.old?.list(this.records())) ?? [];
        send({ type: 'old', conversations });
        return undefined;
      }
      case 'spending':
        await this.tellSpending(send);
        return undefined;
      case 'discover':
        await this.discover(message.only && SAME_PROGRAMS);
        return undefined;
    }
    const session = this.sessions.get(message.conversationId);
    return session ? this.work(session, message, send) : 'invalid-request';
  }

  /** What the person asks in one conversation. */
  private async work(
    session: Session,
    message: Exclude<Extract<ClientMessage, { conversationId: string }>, Asked<'restore'>>,
    send: Send,
  ): Promise<ErrorCode | undefined> {
    const { conversation } = session.log;
    switch (message.type) {
      case 'send':
        return this.say(session, message, send);
      case 'go-on':
        return this.goOn(session, message.how);
      case 'open-file': {
        const file = await fileIn(conversation.folder, message.path);
        if (file === null) return 'file-gone';
        openFile(file, this.config.editor);
        break;
      }
      case 'open':
        this.pages.open(send, conversation);
        this.noteSeen(conversation);
        void this.weigh(conversation);
        break;
      case 'place': {
        const { isPinned, isArchived } = message;
        if (isArchived && session.log.isBusy) return 'agent-busy';
        session.place({
          ...(isPinned === undefined ? {} : { isPinned }),
          ...(isArchived === undefined ? {} : { isArchived }),
        });
        if (isArchived)
          this.release(session).catch((error: unknown) => console.error('Deskterity:', error));
        break;
      }
      case 'duplicate':
        this.copy(session, conversation.messages.length, send);
        break;
      case 'changes': {
        const { conversationId, messageId } = message;
        const files = (await this.options.history?.view(conversationId, messageId)) ?? null;
        send({ type: 'changes', conversationId, messageId, files });
        break;
      }
      case 'undo':
      case 'redo':
        return this.putBack(session, message, send);
      case 'compact':
        if (!this.workforce.canWork(conversation)) return 'agent-missing';
        if (!(await this.isThere(conversation))) return 'folder-not-found';
        if (!session.compact()) return 'agent-busy';
        break;
      case 'stop':
        this.makers.stop(message.conversationId);
        await session.stop();
        break;
      case 'adjust':
        return this.adjust(session, message);
      case 'staff':
        return this.restaff(session, message);
      case 'read-less':
        if (!session.readLess()) return 'agent-busy';
        break;
      case 'move':
        return this.move(session, message.folder);
      case 'copy-join':
        return this.joinCopy(conversation, send);
      case 'copy-leave':
        return this.bringHome(session, message.keeps);
      case 'app':
        if (!message.isOn) await this.launcher.stop(conversation);
        else if (!(await this.isThere(conversation))) return 'folder-not-found';
        else if (!this.launcher.again(conversation)) return 'invalid-request';
        break;
      case 'rename':
        session.rename(message.name);
        break;
      case 'delete':
        await this.remove(message.conversationId, session);
        break;
      case 'answer':
      case 'decide': {
        const wanted = conversation.pending.find(({ id }) => id === message.pendingId);
        const isRefused = message.type === 'decide' && message.decision === 'refuse';
        if (send.isPhone && wanted && isForComputer(wanted) && !isRefused) return 'not-from-phone';
        if (message.type === 'decide' && message.decision === 'judge') {
          // Money and settings are always for the person to decide.
          if (wanted?.type !== 'permission' || !canJudge(wanted)) return 'invalid-request';
          // First the mode, for what the AI does right after.
          session.letJudge();
        }
        session.reply(message);
        break;
      }
    }
    return undefined;
  }

  private async say(
    session: Session,
    message: Asked<'send'>,
    send: Send,
  ): Promise<ErrorCode | undefined> {
    const { instead, to, text } = message;
    const given = await this.collect(message.files);
    if (!given) return 'file-lost';
    if (instead) {
      const { instead: _, ...rest } = message;
      const next = await this.goBack(session, instead, text, send);
      return typeof next === 'string' ? next : this.say(next, rest, send);
    }
    const { conversation } = session.log;
    const auto = to === undefined ? this.prepare(session, text) : undefined;
    const { provider, team } = conversation;
    const listener =
      to === undefined
        ? { provider }
        : team?.find(({ task, isFormer }) => task === to && !isFormer);
    if (!listener) return 'invalid-request';
    if (!this.workforce.canWork(conversation, listener.provider)) return 'agent-missing';
    if (!(await this.isThere(conversation))) return 'folder-not-found';
    this.makers.begin(conversation.id);
    delete conversation.wakes;
    if (to === undefined) session.send(text, auto, given);
    else if (!session.team?.speak(to, text, answerGuide(this.config.answers), given))
      return 'agent-busy';
    this.keepFiles(session);
    return undefined;
  }

  /** Another AI, account, effort or way to ask, for what comes next. */
  private adjust(session: Session, message: Asked<'adjust'>): ErrorCode | undefined {
    const { type: _, conversationId: _id, ...wanted } = message;
    const { conversation } = session.log;
    const { provider = conversation.provider, model } = wanted;
    const { accounts = conversation.accounts } = wanted;
    const info = this.workforce.infoOf(provider, accounts);
    const isSame = provider === conversation.provider && model === conversation.model;
    const isHere =
      provider === conversation.provider &&
      accountIn(accounts, provider) === accountIn(conversation.accounts, provider);
    if (!isHere && !info.isFound) return 'agent-missing';
    if (!this.workforce.knowsAccounts(wanted.accounts)) return 'invalid-request';
    const isKnown =
      model === undefined ||
      model === DEFAULT_MODEL ||
      isSame ||
      info.models.some(({ id }) => id === model);
    if (!isKnown) return 'invalid-request';
    // Naming an AI is the opposite of Auto.
    const isNamed = wanted.model !== undefined || wanted.provider !== undefined;
    this.change(session, { ...(isNamed ? { isAuto: false } : {}), ...wanted });
    return undefined;
  }

  private restaff(session: Session, message: Asked<'staff'>): ErrorCode | undefined {
    const { model, effort, team, makers } = message;
    const { conversation } = session.log;
    const { provider = conversation.provider } = message;
    const isKept = provider === conversation.provider && model === conversation.model;
    // A model that was retired since must not block the others.
    const lead = { provider, model: isKept ? DEFAULT_MODEL : model };
    const problem = this.workforce.check(lead, team, makers, conversation.accounts);
    if (problem) return problem;
    this.change(session, { provider, model, effort, isAuto: false, staff: { team, makers } });
    return undefined;
  }

  /** The conversation goes on in another project. */
  private async move(session: Session, folder: string): Promise<ErrorCode | undefined> {
    const project = this.options.projects.find(folder);
    if (!project) return 'invalid-request';
    if (!(await isFolder(project.folder))) return 'folder-not-found';
    const { conversation } = session.log;
    if (session.log.isBusy) return 'agent-busy';
    if (conversation.apart && isSameFolder(conversation.apart.project, project.folder))
      return this.bringHome(session, true);
    const hasCopy = conversation.apart !== undefined;
    if (conversation.folder !== project.folder) await this.launcher.forget(conversation);
    if (!session.move(project.folder)) return 'agent-busy';
    if (hasCopy) void this.options.copies?.tidy();
    return undefined;
  }

  /** What was made in a copy joins its project. */
  private async joinCopy(conversation: Conversation, send: Send): Promise<ErrorCode | undefined> {
    const copy = this.copyOf(conversation);
    const { copies, git } = this.options;
    if (!copy || !copies || !this.versions) return 'invalid-request';
    const { id: conversationId, title } = conversation;
    const done = await this.versions.join(copies, copy, title, send.isPhone === true);
    const into = (await git?.ask(copy.project, 'branch', '--show-current')) || null;
    const { problem, detail, files } = done;
    send({ type: 'copy-joined', conversationId, problem, detail, files, into });
    return undefined;
  }

  /** The conversations of a project that leaves the list. */
  private async empty(project: string): Promise<void> {
    for (const [id, session] of this.sessions) {
      if (isSameFolder(projectOf(session.log.conversation), project))
        await this.remove(id, session);
    }
  }

  /** The quota of the lead ran out: with whom, or when, its work goes on. */
  private async goOn(
    session: Session,
    how: Extract<ClientMessage, { type: 'go-on' }>['how'],
  ): Promise<ErrorCode | undefined> {
    const { conversation } = session.log;
    if (session.log.isBusy) return 'agent-busy';
    if (how === 'stay') {
      delete conversation.wakesAt;
      this.changed(conversation);
      return undefined;
    }
    const info = this.workforce.infoOf(conversation.provider, conversation.accounts);
    if (how === 'wait') {
      const back = quotaBack(conversation, info.quota);
      if (back === null) return 'invalid-request';
      // The clocks may differ a little. After a wrong hour, it does not insist at once.
      conversation.wakesAt = Math.max(back + MARGIN_MS, Date.now() + PATIENCE_MS);
      this.changed(conversation);
      return undefined;
    }
    if (how === 'relay') {
      const { providers } = this.workforce.meansFor(conversation.accounts);
      const next = takeover(this.choices?.fallbacks ?? [], providers, info.id);
      if (!next) return 'agent-missing';
      this.change(session, { provider: next, model: DEFAULT_MODEL });
    }
    return this.resume(session);
  }

  private async resume(session: Session): Promise<ErrorCode | undefined> {
    const { id } = session.log.conversation;
    if (!this.workforce.canWork(session.log.conversation)) return 'agent-missing';
    if (!(await this.isThere(session.log.conversation))) return 'folder-not-found';
    this.makers.begin(id);
    const { conversation } = session.log;
    const own = conversation.isCut ? afterCut(conversation) : '';
    // The AI had not even begun to keep what was said.
    if (conversation.sessionId === null && !conversation.untold?.length)
      conversation.untold = [{ kind: 'short' }];
    session.send(GO_ON, undefined, { files: [], enclosures: [], own });
    this.keepFiles(session);
    return undefined;
  }

  /** What was cut when Deskterity stopped goes on where it was. */
  takeUp(now = Date.now()): void {
    if (!this.config.resume) return;
    for (const session of this.sessions.values()) {
      const { conversation } = session.log;
      const { isCut, updatedAt, wakes = 0 } = conversation;
      if (!isCut || session.log.isBusy) continue;
      // After days, the person may have forgotten it. And what stops Deskterity must not do so forever.
      if (now - updatedAt > TOO_LATE_MS || wakes >= MAX_WAKES) continue;
      conversation.wakes = wakes + 1;
      this.resume(session).catch((error: unknown) => console.error('Deskterity:', error));
    }
  }

  /** The person has the end of what left by itself before their eyes. */
  private noteSeen(conversation: Conversation): void {
    const { id, scheduled, agents } = conversation;
    if (!scheduled || scheduled.isSeen || !this.pages.show(id)) return;
    if (agents.some(({ status }) => status === 'working' || status === 'waiting')) return;
    scheduled.isSeen = true;
    this.changed(conversation);
  }

  /** The works whose quota came back go on, and what was planned leaves. */
  wake(now = Date.now()): void {
    this.planner?.leave(now).catch((error: unknown) => console.error('Deskterity:', error));
    for (const session of this.sessions.values()) {
      const { conversation } = session.log;
      const { wakesAt } = conversation;
      if (wakesAt === undefined || wakesAt > now || session.log.isBusy) continue;
      delete conversation.wakesAt;
      this.changed(conversation);
      // The computer was off for days: the person may have forgotten it.
      if (now - wakesAt > TOO_LATE_MS) continue;
      conversation.wakes = (conversation.wakes ?? 0) + 1;
      this.resume(session).catch((error: unknown) => console.error('Deskterity:', error));
    }
  }

  /** What the person chose for an empty quota happens once, when it runs out. */
  private noteQuota(conversation: Conversation): void {
    const { id, agents, wakesAt, wakes = 0 } = conversation;
    if (agents[0]?.status !== 'sleeping') return void this.asleep.delete(id);
    if (this.asleep.has(id)) return;
    this.asleep.add(id);
    const how = this.config.whenEmpty;
    if (how === 'ask' || wakesAt !== undefined || wakes >= MAX_WAKES) return;
    // The program of the AI still ends its turn.
    setTimeout(() => {
      const session = this.sessions.get(id);
      if (!session || !this.asleep.has(id) || session.log.isBusy) return;
      const next = takeover(
        this.choices?.fallbacks ?? [],
        this.workforce.meansFor(conversation.accounts).providers,
        conversation.provider,
      );
      this.goOn(session, how === 'relay' && next ? 'relay' : 'wait').catch((error: unknown) =>
        console.error('Deskterity:', error),
      );
    }, SETTLE_MS).unref();
  }

  /** The person changes who works, or how. While the agents work, it waits for the next message. */
  private change(session: Session, choice: Choice): void {
    const { conversation } = session.log;
    if (session.log.isBusy) {
      // Fewer questions are welcome at once.
      if (choice.approvals === 'auto' && conversation.approvals !== 'auto') session.letJudge();
      session.plan(choice);
      return;
    }
    const {
      provider = conversation.provider,
      effort,
      approvals,
      isAuto,
      staff,
      accounts = conversation.accounts,
      ...wanted
    } = { ...conversation.next, ...choice };
    delete conversation.next;
    const isSame = provider === conversation.provider;
    const { models } = this.workforce.infoOf(provider, accounts);
    let { model } = wanted;
    if (accountIn(accounts, provider) !== accountIn(conversation.accounts, provider) || !isSame) {
      model ??= isSame ? conversation.model : DEFAULT_MODEL;
      // The subscriptions do not all have the same models.
      if (isSame && !models.some(({ id }) => id === model)) model = DEFAULT_MODEL;
    }
    const account = accountIn(accounts, provider);
    session.changeLead(
      provider,
      model ?? conversation.model,
      this.sessionFor(provider, account),
      accounts,
    );
    if (staff) {
      session.staff(model ?? conversation.model, effort ?? conversation.effort, staff.team);
      conversation.makers = staff.makers;
    }
    if (isAuto === true) conversation.isAuto = true;
    else if (isAuto === false) delete conversation.isAuto;
    session.adjust(approvals ?? conversation.approvals, effort ?? conversation.effort, model);
  }

  /**
   * What must be ready before a message: the last choices of the person, then those of Auto.
   * Gives what Auto read in the message, when it chose.
   */
  private prepare(session: Session, text: string): Task[] | undefined {
    if (session.log.isBusy) return undefined;
    const { conversation } = session.log;
    if (conversation.next) this.change(session, {});
    if (!conversation.isAuto || text.startsWith('/')) return undefined;
    const tasks = guessTasks(text);
    const means = this.workforce.meansFor(conversation.accounts);
    // Before the first setup, nobody knows who is good at what.
    const auto = this.choices && nextTeam(conversation, tasks, this.choices, means);
    if (!auto) return undefined;
    const { provider, model, effort } = fromRef(auto.team.lead);
    const before = planOf(conversation);
    const isNew =
      provider !== conversation.provider ||
      model !== conversation.model ||
      TASKS.some((task) => (before[task] ?? '') !== (auto.team[task] ?? ''));
    if (isNew)
      this.change(session, {
        provider,
        model,
        ...(effort ? { effort } : {}),
        staff: {
          team: teammatesOf(auto.team, means.providers, means.tools),
          makers: makersOf(auto.team),
        },
      });
    return tasks.filter((task) => !auto.missing.includes(task));
  }

  /** Remembers what the files hold before this request, to show what it changes and go back. */
  private keepFiles({ log }: Session): void {
    const { id, folder, messages } = log.conversation;
    const request = messages.findLast(({ from }) => from === 'user');
    if (!request || this.config.history === false) return;
    this.options.history?.begin(id, request.id, folder).catch((error: unknown) => {
      console.error('Deskterity:', error);
    });
  }

  /** The agents stopped: the chat tells which files are not the same any more. */
  private tellChanges(conversation: Conversation): void {
    const { history } = this.options;
    const isBusy = conversation.agents.some(
      ({ status }) => status === 'working' || status === 'waiting',
    );
    if (isBusy || !history?.isOpen(conversation.id)) return;
    history
      .finish(conversation.id)
      .then((end) => {
        const request = conversation.messages.find(({ id }) => id === end?.id);
        if (!end || !request || end.changes.length === 0) return;
        request.changes = end.changes.slice(0, MAX_CHANGES);
        this.changed(conversation);
      })
      .catch((error: unknown) => console.error('Deskterity:', error));
  }

  /** Another conversation of the same project would lose what it is doing. */
  private isAtWork(folder: string): boolean {
    return [...this.sessions.values()].some(
      ({ log }) => log.isBusy && isSameFolder(log.conversation.folder, folder),
    );
  }

  /** The person says something else than in a former message, here or in another conversation. */
  private async goBack(
    session: Session,
    {
      messageId,
      isApart,
      restoresFiles,
    }: NonNullable<Extract<ClientMessage, { type: 'send' }>['instead']>,
    text: string,
    send: Send,
  ): Promise<Session | ErrorCode> {
    const { conversation } = session.log;
    const { id, folder, messages } = conversation;
    const index = messages.findIndex((one) => one.id === messageId && one.from === 'user');
    if (index === -1) return 'invalid-request';
    if (isApart) return this.copy(session, index, send, text);
    if (session.log.isBusy) return 'agent-busy';
    const isRestored = restoresFiles && this.options.history !== undefined;
    if (isRestored) {
      if (this.isAtWork(folder)) return 'agent-busy';
      if (!(await this.options.history?.restore(id, messageId))) return 'too-old';
    }
    session.close();
    this.sessions.delete(id);
    cutAt(conversation, index, text);
    if (isRestored) conversation.untold = [...(conversation.untold ?? []), { kind: 'files' }];
    return this.open(conversation);
  }

  private copy(session: Session, index: number, send: Send, text?: string): Session {
    const more = { id: randomUUID(), now: Date.now(), ...(text === undefined ? {} : { text }) };
    const copy = copyUntil(session.log.conversation, index, more);
    const next = this.open(copy);
    this.show(copy, send);
    void this.options.store.save(copy);
    return next;
  }

  private async putBack(
    session: Session,
    message: Extract<ClientMessage, { type: 'undo' | 'redo' }>,
    send: Send,
  ): Promise<ErrorCode | undefined> {
    const { history } = this.options;
    const { conversationId, messageId } = message;
    const { conversation } = session.log;
    const { folder, messages } = conversation;
    if (this.isAtWork(folder)) return 'agent-busy';
    const isRedo = message.type === 'redo';
    const done = isRedo
      ? await history?.redo(conversationId, messageId)
      : await history?.restore(conversationId, messageId, message.files);
    if (!done) return 'too-old';
    if (done.isAll) {
      const from = messages.findIndex(({ id }) => id === messageId);
      for (const one of messages.slice(Math.max(from, 0))) {
        if (!isRedo && one.changes) one.undoneBy ??= messageId;
        else if (isRedo && one.undoneBy === messageId) delete one.undoneBy;
      }
    }
    session.noteFiles();
    void this.look(conversation, session.log.lead.id);
    send({
      type: 'undone',
      conversationId,
      messageId,
      files: done.files,
      kept: done.kept,
      isRedo,
    });
    return undefined;
  }

  private async create(
    request: Request,
    send: Send,
    onMade: (conversation: Conversation) => void = () => undefined,
  ): Promise<ErrorCode | undefined> {
    const { provider, project, model, approvals, effort, text, team, makers, auto } = request;
    const accounts = this.workforce.accountsFor(request.accounts);
    const problem = this.workforce.check({ provider, model }, team ?? [], makers, accounts);
    if (problem) return problem;
    const given = await this.collect(request.files);
    if (!given) return 'file-lost';
    const { projects } = this.options;
    let folder: string;
    let apart: Conversation['apart'];
    if ('folder' in project) {
      const known = projects.find(project.folder);
      if (!known) return 'invalid-request';
      ({ folder } = known);
      if (!(await isFolder(folder))) return 'folder-not-found';
      const copy = await this.partFrom(request, folder);
      if (typeof copy === 'string') return copy;
      if (copy) {
        apart = { project: folder, branch: copy.branch };
        ({ folder } = copy);
      }
    } else {
      const created = await projects
        .create(project.name.trim() || nameFrom(text))
        .catch(() => null);
      if (!created) return 'folder-refused';
      ({ folder } = created);
      this.places.show();
    }
    const conversation = newConversation({
      id: randomUUID(),
      provider,
      folder,
      model,
      approvals,
      effort,
      text,
      now: Date.now(),
    });
    if (Object.keys(accounts).length > 0) conversation.accounts = accounts;
    if (team?.length) {
      conversation.team = team.map((one) => {
        const account = accountIn(accounts, one.provider);
        const own = account === MAIN_ACCOUNT ? {} : { account };
        return { ...one, ...own, sessionId: null, cost: null };
      });
    }
    if (makers) conversation.makers = makers;
    if (auto) conversation.isAuto = true;
    if (apart) conversation.apart = apart;
    onMade(conversation);
    const session = this.open(conversation);
    this.show(conversation, send);
    session.send(text, auto, given);
    this.keepFiles(session);
    return undefined;
  }

  /** What the AIs keep of the conversations that are here. */
  private records(): Set<string> {
    return new Set(
      this.kept
        .flatMap(({ sessionId, origin, team = [] }) => [
          sessionId,
          origin?.sessionId,
          ...team.map((member) => member.sessionId),
        ])
        .filter((id) => id != null),
    );
  }

  /** Copies conversations of the other apps, that the person chose. */
  private async takeOld(
    { ids, place }: Extract<ClientMessage, { type: 'take-old' }>,
    send: Send,
  ): Promise<ErrorCode | undefined> {
    const { old, providers, store } = this.options;
    if (!old || this.isTaking) return 'invalid-request';
    this.isTaking = true;
    try {
      const known = this.records();
      const wanted = ids.filter((id) => !known.has(id));
      let count = 0;
      const missed = await old.take(wanted, place, async (conversation, done) => {
        const { approvals = 'auto', effort = 'auto' } = this.choices ?? {};
        const models = providers[conversation.provider].info.models.map(({ id }) => id);
        const model = modelNow(models, conversation.agents[0]?.model);
        Object.assign(conversation, { approvals, effort, model });
        await store.save(conversation);
        this.places.show();
        this.open(conversation);
        this.tell(conversation);
        count += 1;
        send({ type: 'taking', done, total: wanted.length });
      });
      send({ type: 'taken', count, missed });
    } finally {
      this.isTaking = false;
    }
    return undefined;
  }

  /** The files that were given with a message. Null when one of them is no longer there. */
  private async collect(ids: string[] = []): Promise<Given | null> {
    const { attachments } = this.options;
    if (!attachments) return ids.length === 0 ? { files: [], enclosures: [] } : null;
    const found = await Promise.all(ids.map((id) => attachments.find(id)));
    const files = found.filter((file) => file !== null);
    if (files.length < ids.length) return null;
    return { files, enclosures: await attachments.open(files) };
  }

  /** An AI proposes a team. Nothing changes until the person starts it. */
  private advise(
    ask: Extract<ClientMessage, { type: 'advise' }>['ask'],
    send: Send,
  ): ErrorCode | undefined {
    this.advices.get(send)?.abort();
    this.advices.delete(send);
    if (ask === null) {
      send({ type: 'advice', advice: null });
      return undefined;
    }
    const { provider, model, text, language, lead } = ask;
    if (lead !== undefined && !isAi(lead)) return 'invalid-request';
    if (!this.workforce.provider(provider).info.isFound) return 'agent-missing';
    const controller = new AbortController();
    this.advices.set(send, controller);
    send({ type: 'advice', advice: 'working' });
    adviseTeam(
      { by: { provider, model }, text, language, lead },
      this.workforce.means,
      this.sessionFor(provider),
      controller.signal,
    )
      .catch((error: unknown) => {
        if (!controller.signal.aborted) console.error('Deskterity:', error);
        return 'failed' as const;
      })
      .then((advice) => {
        if (this.advices.get(send) !== controller) return;
        this.advices.delete(send);
        send({ type: 'advice', advice });
      });
    return undefined;
  }

  /** At once with what is known, then again when the quotas and the prices are fresh. */
  private async tellSpending(send: Send): Promise<void> {
    const { spending } = this.options;
    if (!spending) return;
    const tell = async (): Promise<void> => {
      send({ type: 'spending', spent: await spending.read(this.workforce.infos) });
    };
    await tell();
    if (Date.now() - this.quotasAt < QUOTAS_MS) return;
    this.quotasAt = Date.now();
    await Promise.all([this.discover(WITH_QUOTA), spending.refresh()]);
    await tell();
  }

  /** How an AI starts, and what it tells about its account. */
  private sessionFor(
    id: ProviderId,
    account = this.workforce.provider(id).info.account ?? MAIN_ACCOUNT,
  ): Pick<SessionOptions, 'start' | 'effort' | 'onBilling' | 'onQuota' | 'onUsed'> {
    const provider = this.workforce.provider(id);
    const isMain = account === MAIN_ACCOUNT;
    return {
      start: (isMain ? undefined : provider.startAs?.(account)) ?? provider.start,
      effort: ({ model, effort }) =>
        effortFor(effort, levelsOf(seenBy(provider.info, account).models, model)),
      onBilling: (billing) => {
        if (seenBy(provider.info, account).billing === billing) return;
        note(provider.info, account, { billing });
        this.broadcast({ type: 'provider', provider: provider.info });
      },
      onUsed: (work) => this.options.spending?.use(id, work) ?? null,
      onQuota: (quota) => {
        note(provider.info, account, { quota });
        this.broadcast({ type: 'provider', provider: provider.info });
      },
    };
  }

  private open(conversation: Conversation): Session {
    const { preview, folder } = conversation;
    // The addresses only work once they are known to this launch.
    if (preview) Object.assign(preview, this.options.previews.addresses(folder));
    this.launcher.restore(conversation);
    const onChange = (): void => this.changed(conversation);
    const optionsFor = (id: ProviderId): Omit<SessionOptions, 'onChange' | 'tools'> => ({
      ...this.sessionFor(id, accountIn(conversation.accounts, id)),
      main: conversation,
      summaryAt: () => (this.config.summary === 'off' ? null : this.config.summary),
      collect: (activity, project) => this.options.media.collect(activity, project),
      pathOf: (file) => this.options.attachments?.pathOf(file) ?? file.name,
      onFinished: (agentId, activity) => {
        void this.look(conversation, agentId);
        this.launcher.noteChange(conversation, activity);
        this.versions?.note(conversation.folder);
      },
    });
    // A tool that has its own teammate is left to it.
    const isGiven = (name: string): boolean =>
      conversation.team?.some((one) => one.tool === name && !one.isHelper && !one.isFormer) ===
      true;
    const wishes = (): string => {
      const { apart, folder: place } = conversation;
      const project = projectOf(conversation);
      const guide = wishesGuide({
        everywhere: this.config.wishes,
        here: this.options.projects.find(project)?.wishes ?? '',
        // A copy only has what a version has.
        notes: this.config.notes ? (readNotes(place) ?? readNotes(project)) : null,
      });
      return joined(apart ? apartGuide(apart) : '', guide);
    };
    const all = (): Endpoint[] => this.options.tools.endpointsFor(conversation.id);
    const tools = (): Endpoint[] => all().filter(({ name }) => !isGiven(name));
    const session = new Session(conversation, {
      ...optionsFor(conversation.provider),
      tools,
      guide: () =>
        joined(
          answerGuide(this.config.answers),
          MEANS,
          'If the user writes while you work, answer them first in one or two sentences, then continue your tasks unless they ask you to stop or change course.',
          wishes(),
        ),
      onChange,
    });
    session.team = new Team(conversation, conversation.team ?? [], {
      // Only the lead calls the others and prepares settings.
      sessionFor: ({ task, provider, tool, isHelper }) => ({
        ...optionsFor(provider),
        // Not every program reads the instructions that come with a tool.
        guide: () =>
          tool !== undefined || isHelper || isMedia(task) ? '' : joined(MEANS, wishes()),
        tools: () => {
          if (tool !== undefined) return all().filter(({ name }) => name === tool);
          if (isHelper) return [];
          const others = tools().filter(({ name }) => name !== OWN_TOOL);
          // Everybody may need a picture, but those who make them.
          if (isMedia(task)) return others;
          return [this.options.tools.ownEndpoint(`${conversation.id}/${task}`), ...others];
        },
      }),
      nameOf: ({ provider, model, tool }) =>
        tool === undefined ? `${BRANDS[provider]}, ${model}` : `the tool ${tool}`,
      onChange,
    });
    this.sessions.set(conversation.id, session);
    this.accounts.checkIn(session);
    return session;
  }

  /** Shows the page that an agent makes, and follows its changes. */
  private async look(conversation: Conversation, agentId: string): Promise<void> {
    const { id, folder, createdAt } = conversation;
    // Many actions may end together: one look at a time, then a last one.
    if (this.looks.has(id)) return void this.looks.set(id, agentId);
    this.looks.set(id, null);
    try {
      const { preview } = conversation;
      const found = await lookForPages(folder, createdAt, preview?.page);
      if (found && found.version !== preview?.version) {
        conversation.preview = { agentId, ...found, ...this.options.previews.addresses(folder) };
        this.changed(conversation);
      } else if (!found && preview) {
        // The page is gone: nothing must show it as if it were still there.
        delete conversation.preview;
        this.changed(conversation);
      }
    } catch (error) {
      console.error('Deskterity:', error);
    }
    const next = this.looks.get(id);
    this.looks.delete(id);
    if (next) await this.look(conversation, next);
  }

  private async remove(id: string, session: Session): Promise<void> {
    await this.launcher.forget(session.log.conversation);
    this.sessions.delete(id);
    this.makers.stop(id);
    session.close();
    for (const timers of [this.refreshes, this.saves]) {
      clearTimeout(timers.get(id));
      timers.delete(id);
    }
    // A copy: a program that ends late cannot change it.
    this.deleted.set(id, structuredClone(session.log.conversation));
    setTimeout(() => {
      if (this.deleted.delete(id)) void this.tidy();
    }, REGRET_MS).unref();
    await this.options.store.remove(id);
    this.broadcast({ type: 'deleted', conversationId: id });
    await this.tidy();
  }

  private async restore(id: string): Promise<ErrorCode | undefined> {
    const conversation = this.deleted.get(id);
    if (!conversation) return 'invalid-request';
    this.deleted.delete(id);
    // Its project may have been removed from the list since.
    const known = this.options.projects.list.length;
    await this.listProjectOf(conversation);
    if (this.options.projects.list.length !== known) this.places.show();
    this.open(conversation);
    await this.options.store.save(conversation);
    this.tell(conversation);
    return undefined;
  }

  /** Only keeps the media that a conversation still shows. */
  private async tidy(): Promise<void> {
    try {
      await this.sweep();
    } catch (error) {
      // A file in use stays for the next time.
      console.error('Deskterity:', error);
    }
  }

  private async sweep(): Promise<void> {
    const { kept } = this;
    const shown = kept.flatMap((conversation) => [
      ...conversation.messages.flatMap(({ media }) => media ?? []),
      ...conversation.agents.flatMap((agent) =>
        agent.activities.flatMap(({ media }) => media ?? []),
      ),
    ]);
    await this.options.media.tidy(new Set(shown.map(({ file }) => file)));
    const given = kept.flatMap(({ messages }) => messages.flatMap(({ files }) => files ?? []));
    const planned = (this.options.schedule?.list ?? []).flatMap(
      ({ request }) => request.files ?? [],
    );
    await this.options.attachments?.tidy(new Set([...given.map(({ id }) => id), ...planned]));
    await this.options.history?.tidy((id) => this.sessions.has(id) || this.deleted.has(id));
    // One that could not be read may still need its copy.
    if (damaged.length === 0) await this.options.copies?.tidy();
  }

  /** Text arrives word by word: grouping keeps the page and the disk calm. */
  private changed(conversation: Conversation): void {
    if (!this.sessions.has(conversation.id)) return;
    this.later(this.refreshes, conversation.id, REFRESH_MS, () => {
      this.stayAwake();
      this.noteQuota(conversation);
      this.noteSeen(conversation);
      this.tellChanges(conversation);
      void this.weigh(conversation);
      this.tell(conversation);
    });
    this.later(this.saves, conversation.id, SAVE_MS, () => {
      void this.options.store.save(conversation);
    });
  }

  private later(
    timers: Map<string, NodeJS.Timeout>,
    id: string,
    delay: number,
    work: () => void,
  ): void {
    if (timers.has(id)) return;
    timers.set(
      id,
      setTimeout(() => {
        timers.delete(id);
        work();
      }, delay),
    );
  }

  /** The page that asked for it opens it at once. */
  private show(conversation: Conversation, send: Send): void {
    this.pages.open(send, conversation, true);
  }

  private tell(conversation: Conversation): void {
    this.pages.tell(conversation, () =>
      this.later(this.refreshes, conversation.id, LATE_MS, () => this.tell(conversation)),
    );
  }

  private broadcast(message: ServerMessage): void {
    this.pages.broadcast(message);
  }
}
