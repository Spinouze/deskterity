import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual, promisify } from 'node:util';
import {
  accountIn,
  canJudge,
  clientMessage,
  DEFAULT_MODEL,
  effortFor,
  levelsOf,
  MAIN_ACCOUNT,
  projectOf,
  seenBy,
  seenIn,
  SEVERAL,
  TASKS,
  type AccountChoice,
  type AccountMessage,
  type Choice,
  type ClientMessage,
  type ConfigState,
  type Conversation,
  type ErrorCode,
  type ProviderId,
  type ProviderInfo,
  type Request,
  type Scheduled,
  type ServerMessage,
  type Several,
  type Task,
  type GitMessage,
  type TerminalMessage,
  type Teammate,
  type ToolInfo,
} from '../shared/protocol.ts';
import type { Document } from 'yaml';
import {
  canJoin,
  strengthOf,
  type ModelChoice,
  driverOf,
  FOLDER,
  fromRef,
  isAi,
  makersFor,
  makersOf,
  nextTeam,
  OWN_TOOL,
  planOf,
  quotaBack,
  selectModel,
  takeover,
  teamFor,
  teammatesOf,
  toRef,
  type Config,
  type Means,
  type Tool,
} from '../shared/config.ts';
import { guessTasks } from '../shared/guess.ts';
import { nextOf } from '../shared/schedule.ts';
import { DIRECT, GOOGLE_API, isMedia, OWN_CARD, type MediaTask } from '../shared/services.ts';
import { SIGN_IN, signOut, type Accounts } from './accounts.ts';
import { adviseTeam, askOnce } from './advisor.ts';
import { answerGuide } from './answers.ts';
import { fileIn, FileNames, openFile } from './files.ts';
import { apartGuide, readNotes, wishesGuide } from './wishes.ts';
import type { Awake } from './awake.ts';
import {
  createFolder,
  isFolder,
  isInside,
  listFolder,
  openFolder,
  userFolder,
} from './computer.ts';
import type { Copies, Copy } from './copies.ts';
import { BRANDS } from './crew.ts';
import { diffTexts, type Description } from './describe.ts';
import type { Attachments } from './attachments.ts';
import type { Decision, Endpoint } from './driver.ts';
import { isGoogleKey } from './google.ts';
import { copyUntil, cutAt } from './branch.ts';
import { findIn } from './find.ts';
import type { History } from './history.ts';
import type { FilmInstaller } from './film-install.ts';
import { Refusal, type Git } from './git.ts';
import { modelNow, type OldConversations } from './imports.ts';
import { diskLetters, findFilms, type Films } from './films.ts';
import { Launcher } from './launcher.ts';
import { Makers, type Studio } from './makers.ts';
import type { MediaStore } from './media.ts';
import { lookForPages, type Previews } from './preview.ts';
import { isSameFolder, nameFrom, type Projects } from './projects.ts';
import type { Phones } from './phones.ts';
import { keepNotes } from './outside.ts';
import { note, type Provider, type Providers } from './providers.ts';
import { mayAsk } from './rights.ts';
import { Apps } from './running.ts';
import { Session, type Given, type SessionOptions } from './session.ts';
import { closePrograms } from './rpc.ts';
import { damaged } from './saved.ts';
import { TOO_LATE_MS, type Schedule } from './schedule.ts';
import type { Spending } from './spending.ts';
import type { Startup } from './startup.ts';
import type { SettingsFile } from './settings.ts';
import {
  MAKING,
  createMakerServer,
  createSetupServer,
  RUNNING,
  type AppDesk,
  type MakerDesk,
  type SetupDesk,
} from './setup.ts';
import type { Store } from './store.ts';
import type { Terminals } from './terminals.ts';
import { idOf, Team } from './team.ts';
import { readTools } from './tool-text.ts';
import type { ToolHub } from './tools.ts';
import type { Vault } from './vault.ts';
import { Versions } from './versions.ts';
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
const MAX_SCHEDULED = 100;
const OFFLINE_MS = 10 * 60_000;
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
const isForTerminals = (message: ClientMessage): message is TerminalMessage =>
  message.type.startsWith('terminal-');
const isForGit = (message: ClientMessage): message is GitMessage => message.type.startsWith('git-');

/** The providers that share the same local programs. */
const OPEN = ['local', 'online'] as const;

export interface Send {
  (message: ServerMessage): void;
  /** It still has much to receive: the next news can wait. */
  isLate?: () => boolean;
  /** It is on a phone: it may not ask for everything. */
  isPhone?: boolean;
}

/** For the list of a page that shows another one: a long conversation is heavy. */
export function briefOf(conversation: Conversation): Conversation {
  const last = conversation.messages.at(-1);
  return {
    ...conversation,
    isBrief: true,
    messages: last
      ? [{ id: last.id, from: last.from, model: last.model, at: last.at, text: '' }]
      : [],
    agents: conversation.agents.map((agent) => ({ ...agent, activities: [] })),
  };
}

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
/** The program may want to tell its own server first. */
const SIGN_OUT_MS = 15_000;
const run = promisify(execFile);
const isAboutAccounts = (message: ClientMessage): message is AccountMessage =>
  message.type.startsWith('account-');
/** Longer than the notice that offers to undo. */
const REGRET_MS = 10 * 60_000;

/** Holds the conversations and keeps every open page up to date. */
export class App {
  private readonly options: AppOptions;
  private readonly sessions = new Map<string, Session>();
  /** Deleted a moment ago: the person can still change their mind. */
  private readonly deleted = new Map<string, Conversation>();
  private readonly names = new FileNames();
  /** The conversations whose quota ran out, and that know it. */
  private readonly asleep = new Set<string>();
  /** A computer that slept would make a long timer late. */
  private readonly clock = setInterval(() => this.wake(), CLOCK_MS).unref();
  /** The models of each AI are known: a request can leave. */
  private hasLooked = false;
  private offlineSince: number | null = null;
  /** When the quotas were last asked to every program. */
  private quotasAt = 0;
  /** Conversations of the other apps are being copied. */
  private isTaking = false;
  /** The open pages, and the conversation that each one shows. */
  private readonly pages = new Map<Send, string | null>();
  private readonly refreshes = new Map<string, NodeJS.Timeout>();
  private readonly looks = new Map<string, string | null>();
  /** The pages that wait for the advice of an AI. */
  private readonly advices = new Map<Send, AbortController>();
  private readonly versions: Versions | null;
  private readonly makers: Makers;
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
    const { films, installer } = options;
    if (films) films.onChange = () => this.broadcast({ type: 'direct', direct: this.direct });
    if (installer) {
      installer.onChange = () => {
        this.stayAwake();
        this.broadcast({ type: 'films', films: installer.info });
      };
      installer.onMoved = (folder, isHere) => this.moveFilms(folder, isHere);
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
          writer: () => this.lightest,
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
      const makers = this.makersOf(session, team, member ?? session.log.conversation);
      const apps = this.appsOf(session, member?.task);
      if (task !== undefined) return createMakerServer(makers, apps);
      return createSetupServer(this.deskFor(session), team, makers, apps);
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
    for (const id of SEVERAL) this.settleAccounts(id);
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
    if (!only) this.hasLooked = true;
  }

  connect(send: Send): () => void {
    this.pages.set(send, null);
    this.greet(send).catch((error: unknown) => {
      console.error('Deskterity:', error);
      send({ type: 'error', code: 'unknown' });
    });
    return () => {
      this.pages.delete(send);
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
      providers: Object.values(this.options.providers).map(({ info }) => info),
      projects: this.options.projects.list,
      projectsHome: this.options.projects.home,
      settings,
      tools: this.options.tools.infos,
      voices: this.options.voices?.infos ?? [],
      direct: this.direct,
      films: this.options.installer?.info ?? null,
      scheduled: this.options.schedule?.list ?? [],
      startup: this.options.startup?.isOn ?? null,
      isPhone: false,
      phones: this.options.phones?.access ?? null,
      terminals: this.options.terminals?.state ?? null,
      damaged: [...damaged],
    });
    // These programs come and go: the others are only looked for at the start.
    await this.discover(OPEN);
  }

  /** Everybody who can work now. */
  private get means(): Means {
    return {
      providers: Object.values(this.options.providers).map(({ info }) => info),
      tools: this.options.tools.infos,
      direct: this.direct,
    };
  }

  /** Those who make media without another AI or a tool, and can work now. */
  private get direct(): string[] {
    const { vault, films } = this.options;
    return [
      ...(films?.isReady ? [OWN_CARD] : []),
      ...(vault.key(GOOGLE_API) === null ? [] : [GOOGLE_API]),
    ];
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

  /** The page cannot name another folder than those of the projects and of their copies. */
  private placeOf(folder: string): string | null {
    const project = this.options.projects.find(folder);
    if (project) return project.folder;
    const isCopy = [...this.sessions.values()].some(
      ({ log }) => log.conversation.apart && log.conversation.folder === folder,
    );
    return isCopy ? folder : null;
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
    const folder = this.placeOf(message.folder);
    if (folder === null) return 'folder-not-found';
    return terminals.receive({ ...message, folder }, send);
  }

  private async useGit(message: GitMessage, send: Send): Promise<ErrorCode | undefined> {
    const folder = this.placeOf(message.folder);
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

  /** For small texts: a fast AI, of the brand that has the most quota left. */
  private get lightest(): ModelChoice | null {
    const now = Date.now();
    const ready = this.means.providers.filter((info) => canJoin(info, now));
    const choices = ready
      .flatMap(({ id, models, quota }) => {
        const model = models.find((one) => strengthOf(id, one.id) === 'light' && !one.isOlder);
        return model ? [{ provider: id, model: model.id, used: quota?.fiveHour?.used ?? 0 }] : [];
      })
      .toSorted((a, b) => a.used - b.used);
    const [first] = choices;
    if (first) return { provider: first.provider, model: first.model };
    return ready[0] ? { provider: ready[0].id, model: DEFAULT_MODEL } : null;
  }

  private async handle(message: ClientMessage, send: Send): Promise<ErrorCode | undefined> {
    if (isForTerminals(message)) return this.useTerminals(message, send);
    if (isForGit(message)) return this.useGit(message, send);
    if (message.type === 'browse') {
      return this.browse(message.path || os.homedir(), send);
    }
    if (message.type === 'search') {
      const conversations = [...this.sessions.values()].map(({ log }) => log.conversation);
      send({ type: 'found', text: message.text, results: findIn(conversations, message.text) });
      return undefined;
    }
    if (message.type === 'create-folder') {
      if (!(await isFolder(message.path))) return 'folder-not-found';
      const folder = await createFolder(message.path, message.name).catch(() => null);
      return folder === null ? 'folder-refused' : this.browse(folder, send);
    }
    if (message.type === 'create-project') {
      const created = await this.options.projects.create(message.name).catch(() => null);
      if (!created) return 'folder-refused';
      this.showProjects();
      return undefined;
    }
    if (message.type === 'add-project') {
      const listing = await listFolder(message.folder);
      if (!listing) return 'folder-not-found';
      if (listing.isTooWide) return 'invalid-request';
      await this.options.projects.add(listing.path);
      this.showProjects();
      return undefined;
    }
    if (
      message.type === 'rename-project' ||
      message.type === 'remove-project' ||
      message.type === 'open-folder' ||
      message.type === 'project-wishes'
    ) {
      return this.changeProject(message);
    }
    if (message.type === 'files') {
      const folder = this.placeOf(message.folder);
      if (folder === null) return 'invalid-request';
      const files = await this.names.find(folder, message.text);
      send({ ...message, files });
      return undefined;
    }
    if (message.type === 'copy-look') {
      const { folder } = message;
      const project = this.options.projects.find(folder);
      if (!project || !this.options.copies) return 'invalid-request';
      send({ type: 'copy', folder, check: await this.options.copies.check(project.folder) });
      return undefined;
    }
    if (message.type === 'startup') {
      try {
        await this.options.startup?.set(message.isOn);
      } catch (error) {
        console.error('Deskterity:', error);
        return 'startup-refused';
      }
      this.broadcast({ type: 'startup', isOn: this.options.startup?.isOn ?? null });
      return undefined;
    }
    if (
      message.type === 'phones' ||
      message.type === 'phone-place' ||
      message.type === 'remove-phone'
    ) {
      const { phones } = this.options;
      if (!phones) return 'phones-refused';
      if (message.type === 'remove-phone') await phones.remove(message.id);
      else if (message.type === 'phones' && message.action === 'invite') await phones.invite();
      else if (message.type === 'phones' && message.action === 'hide') phones.hide();
      else {
        try {
          if (message.type === 'phone-place') await phones.choose(message.place);
          else if (message.action === 'forget') await phones.forget();
          else await phones.turn(message.action === 'on');
        } catch (error) {
          console.error('Deskterity:', error);
          return 'phones-refused';
        }
      }
      return undefined;
    }
    if (message.type === 'list-old') {
      const conversations = (await this.options.old?.list(this.records())) ?? [];
      send({ type: 'old', conversations });
      return undefined;
    }
    if (message.type === 'take-old') return this.takeOld(message, send);
    if (message.type === 'open-data') {
      openFolder(path.dirname(this.options.settings.file));
      return undefined;
    }
    if (message.type === 'create') return this.create(message, send);
    if (
      message.type === 'schedule' ||
      message.type === 'reschedule' ||
      message.type === 'unschedule' ||
      message.type === 'run-scheduled'
    ) {
      return this.plan(message);
    }
    if (message.type === 'advise') return this.advise(message.ask, send);
    if (message.type === 'spending') {
      await this.tellSpending(send);
      return undefined;
    }
    if (message.type === 'discover') {
      await this.discover(message.only && OPEN);
      return undefined;
    }
    if (message.type === 'pull-model') {
      const { ai } = this.options.providers.local;
      // It may take an hour: the page follows it without waiting for this answer.
      void ai.pull(message.model).then(() => this.discover(OPEN));
      return undefined;
    }
    if (message.type === 'remove-model') {
      await this.options.providers.local.ai.remove(message.model);
      await this.discover(OPEN);
      return undefined;
    }
    if (message.type === 'cancel-pull') {
      this.options.providers.local.ai.cancel();
      return undefined;
    }
    if (message.type === 'voice') {
      const { voices } = this.options;
      if (!voices) return 'invalid-request';
      // The page follows a download without waiting for this answer.
      if (message.action === 'download') void voices.download(message.language);
      else if (message.action === 'cancel') voices.cancel(message.language);
      else await voices.remove(message.language);
      return undefined;
    }
    if (message.type === 'configure') {
      this.changeSettings(await this.options.settings.configure(message.config), send);
      return undefined;
    }
    if (message.type === 'import') {
      this.changeSettings(await this.options.settings.import(message.yaml), send);
      return undefined;
    }
    if (message.type === 'set-key') {
      const { service, key } = message;
      if (key !== null) {
        const isKnown = await (this.options.checkKey ?? isGoogleKey)(key).catch(() => null);
        if (isKnown === null) return 'service-unreachable';
        if (!isKnown) return 'key-refused';
      }
      this.options.vault.setKey(service, key);
      this.broadcast({ type: 'direct', direct: this.direct });
      return undefined;
    }
    if (message.type === 'set-films') {
      const { folder } = message;
      if (!FOLDER.test(folder) || !(await findFilms(folder))) return 'films-not-found';
      const change = (document: Document): void => document.set('comfyui', folder);
      this.changeSettings(await this.options.settings.edit(change), send);
      return undefined;
    }
    if (message.type === 'install-films') {
      // The page follows it with the messages "films".
      void this.options.installer?.install(message.disk);
      return undefined;
    }
    if (message.type === 'films') {
      await this.options.installer?.[message.action]();
      return undefined;
    }
    if (message.type === 'add-tool') return this.addTool(message, send);
    if (message.type === 'retry-tool') {
      this.options.tools.retry(message.name);
      return undefined;
    }
    if (message.type === 'switch-tool' || message.type === 'remove-tool') {
      const { name } = message;
      if (!this.options.tools.infos.some((tool) => tool.name === name)) return 'invalid-request';
      const { [name]: removed, ...others } = this.choices?.tools ?? {};
      const settings = await this.options.settings.edit((document) => {
        if (message.type === 'remove-tool') document.deleteIn(['tools', name]);
        else document.setIn(['tools', name, 'enabled'], message.isOn);
      });
      this.changeSettings(settings, send);
      if (message.type === 'remove-tool' && removed && settings.config)
        this.options.vault.forget(removed, Object.values(others));
      return undefined;
    }

    if (isAboutAccounts(message)) return this.changeAccounts(message, send);
    if (message.type === 'restore') return this.restore(message.conversationId);

    const session = this.sessions.get(message.conversationId);
    if (!session) return 'invalid-request';
    if (message.type === 'send' && message.instead) {
      const { instead, ...rest } = message;
      if (!(await this.collect(message.files))) return 'file-lost';
      const next = await this.goBack(session, instead, message.text, send);
      if (typeof next === 'string') return next;
      return this.handle({ ...rest, conversationId: next.log.conversation.id }, send);
    }
    switch (message.type) {
      case 'send': {
        const { to, text } = message;
        const given = await this.collect(message.files);
        if (!given) return 'file-lost';
        const auto = to === undefined ? this.prepare(session, text) : undefined;
        const { provider, team } = session.log.conversation;
        const listener =
          to === undefined
            ? { provider }
            : team?.find(({ task, isFormer }) => task === to && !isFormer);
        if (!listener) return 'invalid-request';
        if (!this.canWork(session.log.conversation, listener.provider)) return 'agent-missing';
        if (!(await this.isThere(session.log.conversation))) return 'folder-not-found';
        this.makers.begin(message.conversationId);
        delete session.log.conversation.wakes;
        if (to === undefined) session.send(text, auto, given);
        else if (!session.team?.speak(to, text, answerGuide(this.config.answers), given))
          return 'agent-busy';
        this.keepFiles(session);
        break;
      }
      case 'go-on':
        return this.goOn(session, message.how);
      case 'open-file': {
        const file = await fileIn(session.log.conversation.folder, message.path);
        if (file === null) return 'file-gone';
        openFile(file, this.config.editor);
        break;
      }
      case 'open':
        if (this.pages.has(send)) this.pages.set(send, message.conversationId);
        send({ type: 'conversation', conversation: session.log.conversation, created: false });
        this.noteSeen(session.log.conversation);
        void this.weigh(session.log.conversation);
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
        this.copy(session, session.log.conversation.messages.length, send);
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
      case 'compact': {
        if (!this.canWork(session.log.conversation)) return 'agent-missing';
        if (!(await this.isThere(session.log.conversation))) return 'folder-not-found';
        if (!session.compact()) return 'agent-busy';
        break;
      }
      case 'stop':
        this.makers.stop(message.conversationId);
        await session.stop();
        break;
      case 'adjust': {
        const { type: _, conversationId: _id, ...wanted } = message;
        const { conversation } = session.log;
        const { provider = conversation.provider, model } = wanted;
        const { accounts = conversation.accounts } = wanted;
        const info = this.infoOf(provider, accounts);
        const isSame = provider === conversation.provider && model === conversation.model;
        const isHere =
          provider === conversation.provider &&
          accountIn(accounts, provider) === accountIn(conversation.accounts, provider);
        if (!isHere && !info.isFound) return 'agent-missing';
        if (!this.knowsAccounts(wanted.accounts)) return 'invalid-request';
        const isKnown =
          model === undefined ||
          model === DEFAULT_MODEL ||
          isSame ||
          info.models.some(({ id }) => id === model);
        if (!isKnown) return 'invalid-request';
        // Naming an AI is the opposite of Auto.
        const isNamed = wanted.model !== undefined || wanted.provider !== undefined;
        this.change(session, { ...(isNamed ? { isAuto: false } : {}), ...wanted });
        break;
      }
      case 'staff': {
        const { model, effort, team, makers } = message;
        const { conversation } = session.log;
        const { provider = conversation.provider } = message;
        const isKept = provider === conversation.provider && model === conversation.model;
        // A model that was retired since must not block the others.
        const lead = { provider, model: isKept ? DEFAULT_MODEL : model };
        const problem = this.checkTeam(lead, team, makers, conversation.accounts);
        if (problem) return problem;
        this.change(session, { provider, model, effort, isAuto: false, staff: { team, makers } });
        break;
      }
      case 'read-less':
        if (!session.readLess()) return 'agent-busy';
        break;
      case 'move': {
        const project = this.options.projects.find(message.folder);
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
        break;
      }
      case 'copy-join': {
        const { conversationId } = message;
        const { conversation } = session.log;
        const copy = this.copyOf(conversation);
        const { copies } = this.options;
        if (!copy || !copies || !this.versions) return 'invalid-request';
        const { title } = conversation;
        const done = await this.versions.join(copies, copy, title, send.isPhone === true);
        const into =
          (await this.options.git?.ask(copy.project, 'branch', '--show-current')) || null;
        const { problem, detail, files } = done;
        send({ type: 'copy-joined', conversationId, problem, detail, files, into });
        break;
      }
      case 'copy-leave':
        return this.bringHome(session, message.keeps);
      case 'app': {
        const { conversation } = session.log;
        if (!message.isOn) await this.launcher.stop(conversation);
        else if (!(await this.isThere(conversation))) return 'folder-not-found';
        else if (!this.launcher.again(conversation)) return 'invalid-request';
        break;
      }
      case 'rename':
        session.rename(message.name);
        break;
      case 'delete':
        await this.remove(message.conversationId, session);
        break;
      case 'answer':
      case 'decide':
        if (message.type === 'decide' && message.decision === 'judge') {
          const wanted = session.log.conversation.pending.find(
            ({ id }) => id === message.pendingId,
          );
          // Money and settings are always for the person to decide.
          if (wanted?.type !== 'permission' || !canJudge(wanted)) return 'invalid-request';
          // First the mode, for what the AI does right after.
          session.letJudge();
        }
        session.reply(message);
        break;
    }
    return undefined;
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
    const info = this.infoOf(conversation.provider, conversation.accounts);
    if (how === 'wait') {
      const back = quotaBack(conversation, info.quota);
      if (back === null) return 'invalid-request';
      // The clocks may differ a little. After a wrong hour, it does not insist at once.
      conversation.wakesAt = Math.max(back + MARGIN_MS, Date.now() + PATIENCE_MS);
      this.changed(conversation);
      return undefined;
    }
    if (how === 'relay') {
      const { providers } = this.meansFor(conversation.accounts);
      const next = takeover(this.choices?.fallbacks ?? [], providers, info.id);
      if (!next) return 'agent-missing';
      this.change(session, { provider: next, model: DEFAULT_MODEL });
    }
    return this.resume(session);
  }

  private async resume(session: Session): Promise<ErrorCode | undefined> {
    const { id } = session.log.conversation;
    if (!this.canWork(session.log.conversation)) return 'agent-missing';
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

  /** What the person plans for later. */
  private async plan(
    message: Extract<
      ClientMessage,
      { type: 'schedule' | 'reschedule' | 'unschedule' | 'run-scheduled' }
    >,
    now = Date.now(),
  ): Promise<ErrorCode | undefined> {
    const { schedule } = this.options;
    if (!schedule) return 'invalid-request';
    const isPast = 'when' in message && message.when && nextOf(message.when, now) === null;
    if (isPast) return 'too-early';
    if (message.type === 'schedule') {
      const { request, when } = message;
      if (schedule.list.length >= MAX_SCHEDULED) return 'invalid-request';
      const { team = [], makers, accounts } = request;
      if (!this.knowsAccounts(accounts)) return 'invalid-request';
      const problem = this.checkTeam(request, team, makers, this.accountsFor(accounts));
      if (problem) return problem;
      if (!(await this.collect(request.files))) return 'file-lost';
      await schedule.add(request, when, now);
    } else {
      const one = schedule.find(message.id);
      if (!one) return 'invalid-request';
      if (message.type === 'unschedule') await schedule.remove(one);
      else if (message.type === 'reschedule') await schedule.change(one, message, now);
      else await this.launch(one);
    }
    this.showSchedule();
    return undefined;
  }

  private showSchedule(): void {
    this.broadcast({ type: 'scheduled', scheduled: this.options.schedule?.list ?? [] });
  }

  /** The requests whose moment came leave, one after the other. */
  private async leave(now: number): Promise<void> {
    const { schedule } = this.options;
    // Right after the start, no model is known yet.
    if (!schedule || !this.hasLooked) return;
    if (!(await this.hasNetwork(schedule.due(now), now))) return;
    const ready = await schedule.take(now);
    for (const one of ready ?? []) await this.launch(one);
    if (ready) this.showSchedule();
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
    if (isThere && this.offlineSince !== null) await this.discover();
    this.offlineSince = null;
    return true;
  }

  /** Auto chooses again at each start: the quotas and the AIs are no longer the same. */
  private choose(request: Request): Request {
    const { choices } = this;
    const means = this.meansFor(this.accountsFor(request.accounts));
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
    const { schedule } = this.options;
    const former = this.sessions.get(one.last?.conversationId ?? '');
    // It never works twice at once on the same thing.
    if (former?.log.isBusy) {
      const conversationId = former.log.conversation.id;
      return schedule?.note(one, { at: Date.now(), conversationId, problem: 'agent-busy' });
    }
    const { project } = one.request;
    if ('folder' in project && !this.options.projects.find(project.folder)) {
      // The person took it out of the list since.
      return schedule?.note(one, {
        at: Date.now(),
        conversationId: null,
        problem: 'folder-not-found',
      });
    }
    let made: Conversation | null = null;
    const problem = await this.create(
      this.choose(one.request),
      () => undefined,
      (conversation) => {
        conversation.scheduled = { id: one.id };
        made = conversation;
      },
    ).catch((error: unknown) => {
      console.error('Deskterity:', error);
      return 'unknown' as const;
    });
    const { id } = (made ?? {}) as Partial<Conversation>;
    // The next ones work in the project that the first one made.
    if (made) one.request.project = { folder: projectOf(made) };
    if (former && problem === undefined) this.putAway(former);
    await schedule?.note(one, {
      at: Date.now(),
      conversationId: id ?? null,
      ...(problem ? { problem } : {}),
    });
  }

  /** The former answer leaves the list, once the person read it and did nothing more with it. */
  private putAway(former: Session): void {
    const { id, scheduled, isPinned, messages } = former.log.conversation;
    const hasMore = messages.filter(({ from }) => from === 'user').length > 1;
    const isShown = [...this.pages.values()].includes(id);
    if (scheduled?.isSeen && !isPinned && !hasMore && !isShown) former.place({ isArchived: true });
  }

  /** The person has the end of what left by itself before their eyes. */
  private noteSeen(conversation: Conversation): void {
    const { id, scheduled, agents } = conversation;
    if (!scheduled || scheduled.isSeen || ![...this.pages.values()].includes(id)) return;
    if (agents.some(({ status }) => status === 'working' || status === 'waiting')) return;
    scheduled.isSeen = true;
    this.changed(conversation);
  }

  /** The works whose quota came back go on, and what was planned leaves. */
  wake(now = Date.now()): void {
    this.leave(now).catch((error: unknown) => console.error('Deskterity:', error));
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
        this.meansFor(conversation.accounts).providers,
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
    const { models } = this.infoOf(provider, accounts);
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
    const means = this.meansFor(conversation.accounts);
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

  private async browse(folder: string, send: Send): Promise<ErrorCode | undefined> {
    const listing = await listFolder(folder);
    if (!listing) return 'folder-not-found';
    send({ type: 'folder', listing });
    return undefined;
  }

  private showProjects(): void {
    this.broadcast({ type: 'projects', projects: this.options.projects.list });
  }

  private async changeProject(
    message: Extract<
      ClientMessage,
      { type: 'rename-project' | 'remove-project' | 'open-folder' | 'project-wishes' }
    >,
  ): Promise<ErrorCode | undefined> {
    const { projects } = this.options;
    // Only known places: the page cannot open any folder of the computer.
    if (message.type === 'open-folder') {
      const folder = this.placeOf(message.folder);
      if (folder === null) return 'invalid-request';
      if (!(await isFolder(folder))) return 'folder-not-found';
      openFolder(folder);
      return undefined;
    }
    const project = projects.find(message.folder);
    if (!project) return 'invalid-request';
    if (message.type === 'rename-project') {
      await projects.rename(project, message.name);
    } else if (message.type === 'project-wishes') {
      await projects.instruct(project, message.wishes);
    } else {
      for (const [id, session] of this.sessions) {
        if (isSameFolder(projectOf(session.log.conversation), project.folder)) {
          await this.remove(id, session);
        }
      }
      await projects.remove(project);
    }
    this.showProjects();
    return undefined;
  }

  /** The settings follow what was just installed, or taken away. */
  private async moveFilms(folder: string, isHere: boolean): Promise<void> {
    const { comfyui } = this.config;
    const mustChange = isHere
      ? comfyui !== undefined && comfyui !== folder
      : comfyui !== undefined && isSameFolder(comfyui, folder);
    if (!mustChange) return this.options.films?.look(comfyui);
    const settings = await this.options.settings.edit((document) => {
      if (isHere) document.set('comfyui', folder);
      else document.delete('comfyui');
    });
    this.changeSettings(settings, () => undefined);
  }

  private changeSettings(settings: ConfigState, send: Send): void {
    // A wrong file only concerns the page that sent it.
    if (settings.config === null) return send({ type: 'settings', settings });
    this.use(settings);
    this.broadcast({ type: 'settings', settings });
  }

  private async addTool(
    { text, name }: Extract<ClientMessage, { type: 'add-tool' }>,
    send: Send,
  ): Promise<ErrorCode | undefined> {
    const { settings, tools } = this.options;
    let added: Record<string, Tool>;
    try {
      added = readTools(text, name);
    } catch {
      return 'not-a-tool';
    }
    const taken = [OWN_TOOL, ...tools.infos.map((tool) => tool.name)];
    if (taken.some((one) => Object.hasOwn(added, one))) return 'tool-exists';
    this.changeSettings(await settings.edit(this.adding(added)), send);
    return undefined;
  }

  /** The file only receives the names of the keys. */
  private adding(tools: Record<string, Tool>): (document: Document) => void {
    const hidden = Object.entries(tools).map(
      ([name, tool]) => [name, this.options.vault.hide(name, tool)] as const,
    );
    return (document) => {
      for (const [name, tool] of hidden) {
        document.setIn(['tools', name], document.createNode(tool));
      }
    };
  }

  /** Lets the AI of a conversation prepare changes, that the person accepts. */
  private deskFor(session: Session): SetupDesk {
    const { settings, tools, vault, providers } = this.options;
    const { lead } = session.log;
    const clean = ({ loginUrl: _, ...info }: ToolInfo): Omit<ToolInfo, 'loginUrl'> => ({
      ...info,
      target: vault.redact(info.target),
      problem: info.problem === null ? null : vault.redact(info.problem),
    });
    const apply = async (change: (document: Document) => void): Promise<void> => {
      this.changeSettings(await settings.edit(change), () => undefined);
    };
    return {
      describe: async () => {
        const { config } = await settings.read();
        const { tools: _, ...choices } = config ?? { tools: {} };
        return {
          settings: choices,
          tools: tools.infos.map(clean),
          models: Object.values(providers)
            .filter(({ info }) => info.isFound)
            .flatMap(({ info }) => info.models.map((model) => `${info.id}/${model.id}`)),
        };
      },
      approve: async (subject, change, signal) => {
        const { before, after } = await settings.preview(change);
        if (after.config === null) return after.problem ?? 'Deskterity is not set up yet.';
        const lines = diffTexts(before, after.yaml);
        if (lines.length === 0) return 'Nothing would change.';
        const description = { kind: 'setup' as const, title: subject, lines };
        const decision = await session.askPermission(lead.id, description, false, signal);
        return decision === 'once' ? null : 'The user refused this change.';
      },
      apply,
      askKeys: async (tool, keys, signal) => {
        const items = keys.map((key) => ({
          question: `${tool}: ${key}`,
          header: '',
          multiSelect: false,
          isSecret: true,
          options: [],
        }));
        const answers = await session.askQuestions(lead.id, items, signal);
        return (
          answers &&
          Object.fromEntries(keys.map((key) => [key, answers[`${tool}: ${key}`]?.trim() ?? '']))
        );
      },
      addTool: (name, tool) => apply(this.adding({ [name]: tool })),
      hasTool: (name) => tools.infos.some((tool) => tool.name === name),
      retry: (name) => tools.retry(name),
      outcome: async (name) => {
        const info = await tools.outcome(name);
        return info && clean(info);
      },
    };
  }

  /** Only programs, models and tools that are here may join a team. */
  private checkTeam(
    lead: { provider: ProviderId; model: string },
    team: Teammate[],
    makers: Conversation['makers'],
    accounts: AccountChoice | undefined,
  ): ErrorCode | undefined {
    for (const one of [lead, ...team]) {
      const info = this.infoOf(one.provider, accounts);
      if (!info.isFound) return 'agent-missing';
      if (one.model !== DEFAULT_MODEL && !info.models.some(({ id }) => id === one.model)) {
        return 'invalid-request';
      }
    }
    if (new Set(team.map(({ task }) => task)).size !== team.length) return 'invalid-request';
    const known = this.options.tools.infos.map(({ name }) => name);
    if (team.some(({ tool }) => tool !== undefined && !known.includes(tool))) {
      return 'invalid-request';
    }
    const isWrong = Object.entries(makers ?? {}).some(
      ([task, ref]) =>
        !DIRECT.some((one) => one.ref === ref && (one.makes as string[]).includes(task)),
    );
    return isWrong ? 'invalid-request' : undefined;
  }

  private async create(
    request: Request,
    send: Send,
    onMade: (conversation: Conversation) => void = () => undefined,
  ): Promise<ErrorCode | undefined> {
    const { provider, project, model, approvals, effort, text, team, makers, auto } = request;
    const accounts = this.accountsFor(request.accounts);
    const problem = this.checkTeam({ provider, model }, team ?? [], makers, accounts);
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
      this.showProjects();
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
        this.showProjects();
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
    if (!this.provider(provider).info.isFound) return 'agent-missing';
    const controller = new AbortController();
    this.advices.set(send, controller);
    send({ type: 'advice', advice: 'working' });
    const { means } = this;
    adviseTeam(
      { by: { provider, model }, text, language, lead },
      means,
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
    const { spending, providers } = this.options;
    if (!spending) return;
    const tell = async (): Promise<void> => {
      const infos = Object.values(providers).map(({ info }) => info);
      send({ type: 'spending', spent: await spending.read(infos) });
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
    account = this.provider(id).info.account ?? MAIN_ACCOUNT,
  ): Pick<SessionOptions, 'start' | 'effort' | 'onBilling' | 'onQuota' | 'onUsed'> {
    const provider = this.provider(id);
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

  /** An AI, with the account that a conversation chose. */
  private infoOf(id: ProviderId, accounts: AccountChoice | undefined): ProviderInfo {
    return seenBy(this.provider(id).info, accountIn(accounts, id));
  }

  private meansFor(accounts: AccountChoice | undefined): Means {
    const { means } = this;
    return { ...means, providers: seenIn(means.providers, accounts) };
  }

  private canWork(conversation: Conversation, provider = conversation.provider): boolean {
    return this.infoOf(provider, conversation.accounts).isFound;
  }

  private knowsAccounts(chosen: AccountChoice = {}): boolean {
    return SEVERAL.every((id) => {
      const wanted = accountIn(chosen, id);
      return wanted === MAIN_ACCOUNT || this.options.accounts?.find(id, wanted) !== undefined;
    });
  }

  /** What a new conversation writes down: what the person chose, or else the usual ones. */
  private accountsFor(chosen: AccountChoice = {}): AccountChoice {
    const { accounts } = this.options;
    const all = SEVERAL.flatMap((id) => {
      const own = chosen[id];
      // A planned request may name an account that is gone since.
      const isKnown = own !== undefined && accounts?.find(id, own) !== undefined;
      const account = isKnown ? own : (accounts?.usual(id) ?? MAIN_ACCOUNT);
      return account === MAIN_ACCOUNT ? [] : [[id, account] as const];
    });
    return Object.fromEntries(all);
  }

  /** The accounts of an AI changed: everybody sees it. */
  private settleAccounts(id: Several): void {
    const { accounts, media } = this.options;
    for (const { folder } of accounts?.folders(id) ?? []) {
      if (id === 'codex') media.lookIn(path.join(folder, 'generated_images'));
      else keepNotes(folder);
    }
    const provider = this.provider(id);
    provider.recount?.();
    this.broadcast({ type: 'provider', provider: provider.info });
  }

  private async changeAccounts(
    message: AccountMessage,
    send: Send,
  ): Promise<ErrorCode | undefined> {
    const { accounts } = this.options;
    if (!accounts || send.isPhone) return 'account-refused';
    const { provider } = message;
    if (message.type === 'account-add') {
      const made = await accounts.add(provider, message.name);
      if (!made) return 'account-refused';
      this.settleAccounts(provider);
      return this.signIn(provider, made.id, send);
    }
    const { account } = message;
    const { info } = this.provider(provider);
    const known = info.accounts?.find(({ id }) => id === account);
    if (!known) return 'invalid-request';
    switch (message.type) {
      case 'account-sign-in':
        // The one that the person already had is left alone: another sign-in would take its place.
        if (account === MAIN_ACCOUNT && known.isIn === true) return 'invalid-request';
        return this.signIn(provider, account, send);
      case 'account-edit': {
        const { name, price } = message;
        await accounts.edit(provider, account, {
          ...(name === undefined ? {} : { name }),
          ...(price === undefined ? {} : { price }),
        });
        break;
      }
      case 'account-use':
        if (!known.isFound) return 'agent-missing';
        await accounts.use(provider, account);
        break;
      case 'account-remove': {
        const problem = await this.removeAccount(accounts, provider, account);
        if (problem) return problem;
        break;
      }
    }
    this.settleAccounts(provider);
    return undefined;
  }

  /** The program of the AI does it by itself. Deskterity only learns whether it worked. */
  private async signIn(
    provider: Several,
    account: string,
    send: Send,
  ): Promise<ErrorCode | undefined> {
    const { accounts, terminals } = this.options;
    const { info, find, discover } = this.provider(provider);
    const file = find?.() ?? null;
    if (file === null) return 'agent-missing';
    if (!accounts || !terminals) return 'terminal-refused';
    const tell = (): void => this.broadcast({ type: 'provider', provider: info });
    const onEnd = (): void => {
      if (!accounts.find(provider, account)) return;
      note(info, account, { isIn: null });
      tell();
      discover(account)
        .catch((error: unknown) => {
          console.error('Deskterity:', error);
          note(info, account, { isIn: false });
        })
        .finally(tell);
    };
    note(info, account, { isIn: null });
    tell();
    const problem = await terminals.signIn(
      {
        who: { provider, account },
        file,
        args: SIGN_IN[provider],
        folder: accounts.folderOf(provider, account) ?? os.homedir(),
        env: accounts.around(provider, account, process.env),
        onEnd,
      },
      send,
    );
    if (problem) onEnd();
    return problem;
  }

  /** Its conversations stay here, and go on with the usual account. */
  private async removeAccount(
    accounts: Accounts,
    provider: Several,
    account: string,
  ): Promise<ErrorCode | undefined> {
    if (account === MAIN_ACCOUNT) return 'invalid-request';
    const sessions = [...this.sessions.values()];
    const isAtWork = sessions.some(
      ({ log }) => log.isBusy && accountIn(log.conversation.accounts, provider) === account,
    );
    if (isAtWork) return 'account-busy';
    this.options.terminals?.leaveSignIn({ provider, account });
    for (const session of sessions) this.leaveAccount(session, provider, account);
    const file = this.provider(provider).find?.() ?? null;
    const env = accounts.around(provider, account, process.env);
    const args = signOut(provider);
    if (file !== null && args !== null)
      await run(file, args, { env, timeout: SIGN_OUT_MS, windowsHide: true }).catch(
        (error: unknown) => console.error('Deskterity:', error),
      );
    await accounts.remove(provider, account);
    return undefined;
  }

  private leaveAccount(session: Session, provider: Several, account: string): void {
    const { next } = session.log.conversation;
    if (next?.accounts && accountIn(next.accounts, provider) === account) delete next.accounts;
    const usual = this.options.accounts?.usual(provider) ?? MAIN_ACCOUNT;
    const other = usual === account ? MAIN_ACCOUNT : usual;
    session.loseAccount(provider, account, other, this.sessionFor(provider, other));
  }

  private open(conversation: Conversation): Session {
    const { preview, folder } = conversation;
    // The addresses only work once they are known to this launch.
    if (preview) Object.assign(preview, this.options.previews.addresses(folder));
    this.launcher.restore(conversation);
    const onChange = (): void => this.changed(conversation);
    const optionsFor = (id: ProviderId): Omit<SessionOptions, 'onChange' | 'tools'> => ({
      ...this.sessionFor(id, accountIn(conversation.accounts, id)),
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
    // An account may have left while this one was put away.
    for (const id of SEVERAL) {
      const account = accountIn(conversation.accounts, id);
      if (!this.knowsAccounts({ [id]: account })) this.leaveAccount(session, id, account);
    }
    return session;
  }

  /** Lets an agent have pictures, videos and sounds made, whatever its brand. */
  private makersOf(
    session: Session,
    team: Team,
    { provider }: { provider: ProviderId },
  ): MakerDesk {
    const { conversation } = session.log;
    const { tools, vault } = this.options;
    const infos = this.meansFor(conversation.accounts).providers;
    const studio: Studio = {
      session,
      team,
      chosen: (task) => conversation.makers?.[task] ?? this.config.models?.[task],
      makers: (task) =>
        makersFor(task, { providers: infos, tools: tools.infos, direct: this.direct }),
      driver: () => {
        const { provider: lead, model } = conversation;
        return driverOf(toRef({ provider: lead, model }), infos);
      },
      isReady: (tool) => tools.infos.some((one) => one.name === tool && one.status === 'ready'),
      googleKey: () => vault.key(GOOGLE_API),
    };
    const ranked = (task: MediaTask): string[] => {
      const able = studio.makers(task);
      const wanted = team.seatOf(task) ?? studio.chosen(task);
      return wanted === undefined ? able : [...new Set([wanted, ...able])];
    };
    return {
      isSelf: (task) => {
        const [first] = ranked(task);
        return first !== undefined && isAi(first) && fromRef(first).provider === provider;
      },
      makers: ranked,
      make: (order, signal) => this.makers.make(studio, order, signal),
      wait: (job, signal) => this.makers.wait(conversation.id, job, signal),
    };
  }

  /** Lets an agent start the app of the project, to show it to the person. */
  private appsOf(session: Session, task: Task | undefined): AppDesk {
    const { log, team } = session;
    const { conversation } = log;
    const { launcher } = this;
    const agentId = task === undefined ? log.lead.id : idOf(task, log.lead.id);
    return {
      start: (launch, signal) => {
        // The question of a teammate is shown at its own desk.
        const host = task === undefined ? session : team?.sessionOf(task);
        const askPermission = async (
          description: Description,
          canRemember: boolean,
          until: AbortSignal,
        ): Promise<Decision> =>
          host?.askPermission(log.lead.id, description, canRemember, until) ?? 'cancelled';
        return launcher.launch({ conversation, agentId, askPermission }, launch, signal);
      },
      read: (signal) => launcher.read(conversation, signal),
      stop: async (signal) => {
        await launcher.stop(conversation);
        return launcher.read(conversation, signal);
      },
    };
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

  private provider(id: ProviderId): Provider {
    return this.options.providers[id];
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
    if (this.options.projects.list.length !== known) this.showProjects();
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
    await this.options.history?.tidy(new Set(kept.map(({ id }) => id)));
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
    if (this.pages.has(send)) this.pages.set(send, conversation.id);
    send({ type: 'conversation', conversation, created: true });
  }

  private tell(conversation: Conversation): void {
    let brief: Conversation | undefined;
    for (const [send, opened] of this.pages) {
      if (opened !== conversation.id) {
        brief ??= briefOf(conversation);
        send({ type: 'conversation', conversation: brief, created: false });
      } else if (send.isLate?.()) {
        // Only the latest state counts: nothing piles up for a slow page.
        this.later(this.refreshes, conversation.id, LATE_MS, () => this.tell(conversation));
      } else send({ type: 'conversation', conversation, created: false });
    }
  }

  private broadcast(message: ServerMessage): void {
    for (const send of this.pages.keys()) send(message);
  }
}
