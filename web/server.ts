import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  PhoneAccess,
  Advice,
  Spent,
  ClientMessage,
  ConfigState,
  Conversation,
  ErrorCode,
  FilmsInstall,
  FolderListing,
  Found,
  News,
  OldConversation,
  Rest,
  Scheduled,
  Project,
  ProviderInfo,
  ServerMessage,
  TerminalsState,
  ToolInfo,
  VoicePack,
} from '../shared/protocol.ts';
import { tell } from './consoles.ts';
import type { Names } from './Mention.tsx';
import { share } from './share.ts';
import { setPacks } from './speech.ts';

/** `isStale`: it was whole, and something happened since. */
export type Known = Conversation & { isStale?: true };

type Told<Type extends ServerMessage['type']> = Extract<ServerMessage, { type: Type }> | null;
export interface GitNews {
  seen: Told<'git'>;
  file: Told<'git-file'>;
  version: Told<'git-version'>;
  text: Told<'git-text'>;
  done: Told<'git-done'>;
}

export interface ServerState {
  online: boolean;
  ready: boolean;
  /** When the test version of this page was made. */
  build: number | null;
  /** The program changed since: this page must be loaded again. */
  isOutdated: boolean;
  projects: Project[];
  projectsHome: string;
  conversations: Known[];
  providers: ProviderInfo[];
  settings: ConfigState;
  tools: ToolInfo[];
  /** Voices that read without the internet. */
  voices: VoicePack[];
  /** The services whose key is known. */
  direct: string[];
  /** The installation of the video AI. */
  films: FilmsInstall | null;
  /** The team that an AI proposes for the next request. */
  advice: Advice | 'working' | 'failed' | null;
  /** What the last month of work is worth. Null until it was asked. */
  spent: Spent[] | null;
  listing: FolderListing | null;
  error: ErrorCode | null;
  /** What a request changed, once it was asked. */
  review: Extract<ServerMessage, { type: 'changes' }> | null;
  /** The files that answer to what follows "@". */
  names: Names | null;
  /** What the last search gave. */
  found: { text: string; results: Found[] } | null;
  /** The conversations of the other apps. Null until they are known. */
  old: OldConversation[] | null;
  taking: { done: number; total: number } | null;
  taken: { count: number; missed: string[] } | null;
  /** The requests that leave by themselves. */
  scheduled: Scheduled[];
  /** Whether Deskterity starts with the computer. Null where it cannot be done. */
  startup: boolean | null;
  /** This page is on a phone: it may only work with the agents. */
  isPhone: boolean;
  /** Null where phones cannot come in. */
  phones: PhoneAccess | null;
  /** The consoles of the person. Null on a phone. */
  terminals: TerminalsState | null;
  /** The last one that this page opened. */
  openedTerminal: string | null;
  /** The versions of the project that is shown, with the last answers about them. */
  git: GitNews;
  /** Whether the project of a new conversation can be copied. */
  copy: Told<'copy'>;
  /** The end of the last work that joined its project. */
  joined: Told<'copy-joined'>;
  /** The files that were just put back. */
  undone: Extract<ServerMessage, { type: 'undone' }> | null;
  /** The files that could not be read, and where they are kept. */
  damaged: string[];
  /** Last conversation created from this page, to open it at once. */
  created: string | null;
}

const START: ServerState = {
  online: true,
  ready: false,
  build: null,
  isOutdated: false,
  projects: [],
  projectsHome: '',
  conversations: [],
  providers: [],
  settings: { file: '', yaml: '', config: null, problem: null },
  tools: [],
  voices: [],
  direct: [],
  films: null,
  advice: null,
  spent: null,
  listing: null,
  error: null,
  review: null,
  names: null,
  found: null,
  old: null,
  taking: null,
  taken: null,
  scheduled: [],
  startup: null,
  isPhone: false,
  phones: null,
  terminals: null,
  openedTerminal: null,
  git: { seen: null, file: null, version: null, text: null, done: null },
  copy: null,
  joined: null,
  undone: null,
  damaged: [],
  created: null,
};

/** What was already received of a conversation stays in view until the rest comes. */
function learn(known: Known | undefined, news: Conversation): Known {
  if (!news.isBrief) return share(known, news);
  if (!known || known.isBrief) return share(known, news);
  const { isBrief: _, messages: __, agents, ...rest } = news;
  const doing = new Map(known.agents.map(({ id, activities }) => [id, activities]));
  return {
    ...rest,
    messages: known.messages,
    agents: agents.map((agent) => ({ ...agent, activities: doing.get(agent.id) ?? [] })),
    isStale: true,
  };
}

/** Adds what changed to what the page has. When they do not fit, it asks for all of it again. */
function follow(known: Known, { messages, agents, ...rest }: News): Known {
  if (known.isBrief || known.isStale) return known;
  const doing = new Map(known.agents.map(({ id, activities }) => [id, activities]));
  const isWhole =
    messages.kept <= known.messages.length &&
    agents.every(({ id, activities }) => activities.kept <= (doing.get(id)?.length ?? 0));
  if (!isWhole) return { ...known, isStale: true };
  const join = <Part>(before: Part[] | undefined, { kept, rest: after }: Rest<Part>): Part[] => [
    ...(before?.slice(0, kept) ?? []),
    ...after,
  ];
  return share(known, {
    ...rest,
    messages: join(known.messages, messages),
    agents: agents.map((agent) => ({
      ...agent,
      activities: join(doing.get(agent.id), agent.activities),
    })),
  });
}

export function reduce(state: ServerState, message: ServerMessage): ServerState {
  switch (message.type) {
    case 'hello': {
      const {
        conversations,
        providers,
        settings,
        tools,
        voices,
        direct,
        films,
        projects,
        projectsHome,
        build,
        scheduled,
        startup,
        isPhone,
        phones,
        terminals,
        damaged,
      } = message;
      return {
        ...state,
        online: true,
        ready: true,
        // The question was lost with the connection.
        advice: state.advice === 'working' ? 'failed' : state.advice,
        build: state.ready ? state.build : build,
        isOutdated: state.ready && state.build !== build,
        conversations: conversations.map((one) =>
          learn(
            state.conversations.find(({ id }) => id === one.id),
            one,
          ),
        ),
        providers,
        settings,
        tools,
        voices,
        direct,
        films,
        projects,
        projectsHome,
        scheduled,
        startup,
        isPhone,
        phones,
        terminals,
        damaged,
      };
    }
    case 'conversation': {
      const { conversation, created } = message;
      const known = state.conversations.find(({ id }) => id === conversation.id);
      const next = learn(known, conversation);
      return {
        ...state,
        conversations: known
          ? state.conversations.map((one) => (one === known ? next : one))
          : [...state.conversations, next],
        created: created ? conversation.id : state.created,
      };
    }
    case 'news': {
      const { news } = message;
      return {
        ...state,
        conversations: state.conversations.map((one) =>
          one.id === news.id ? follow(one, news) : one,
        ),
      };
    }
    case 'deleted':
      return {
        ...state,
        conversations: state.conversations.filter(({ id }) => id !== message.conversationId),
      };
    case 'provider':
      return {
        ...state,
        providers: state.providers.map((known) =>
          known.id === message.provider.id ? message.provider : known,
        ),
      };
    case 'spending':
      return { ...state, spent: message.spent };
    case 'settings':
      // A refused file does not replace the configuration in use.
      return {
        ...state,
        error: null,
        settings:
          message.settings.config === null && state.settings.config !== null
            ? { ...state.settings, problem: message.settings.problem }
            : message.settings,
      };
    case 'tools':
      return { ...state, tools: message.tools };
    case 'direct':
      return { ...state, error: null, direct: message.direct };
    case 'films':
      return { ...state, films: message.films };
    case 'advice':
      return { ...state, advice: message.advice };
    case 'voices':
      return { ...state, voices: message.voices };
    case 'projects':
      return { ...state, projects: message.projects };
    case 'folder':
      return { ...state, listing: message.listing, error: null };
    case 'files':
      return { ...state, names: message };
    case 'found':
      return { ...state, found: message };
    case 'changes':
      return { ...state, review: message };
    case 'undone':
      return { ...state, undone: message, review: null, error: null };
    case 'old':
      return { ...state, old: message.conversations };
    case 'taking':
      return { ...state, taking: message };
    case 'scheduled':
      return { ...state, scheduled: message.scheduled, error: null };
    case 'startup':
      return { ...state, startup: message.isOn, error: null };
    case 'phones':
      return { ...state, phones: message.phones, error: null };
    case 'terminals':
      return { ...state, terminals: message.terminals };
    case 'terminal-opened':
      return { ...state, openedTerminal: message.terminalId, error: null };
    case 'terminal-output':
      return state;
    case 'git':
      return { ...state, git: { ...state.git, seen: share(state.git.seen, message) } };
    case 'git-file':
      return { ...state, git: { ...state.git, file: message } };
    case 'git-version':
      return { ...state, git: { ...state.git, version: message } };
    case 'git-text':
      return { ...state, git: { ...state.git, text: message } };
    case 'git-done':
      return { ...state, git: { ...state.git, done: message } };
    case 'copy':
      return { ...state, copy: message };
    case 'copy-joined':
      return { ...state, joined: message };
    case 'taken':
      return { ...state, taking: null, taken: message, old: null };
    case 'error':
      return { ...state, error: message.code };
  }
}

/** Out of sight for longer than this, a phone may have closed what it held. */
const ASLEEP_MS = 5000;

/** The person removed this phone: the page that says so takes the place of this one. */
async function leaveIfRefused(): Promise<void> {
  const answer = await fetch('/').catch(() => null);
  if (answer?.status === 403) location.reload();
}

/** False when the message could not leave: nothing must be erased then. */
export type SendMessage = (message: ClientMessage) => boolean;

export function useServer(): [ServerState, SendMessage, () => void] {
  const [state, setState] = useState(START);
  const socket = useRef<WebSocket | null>(null);

  useEffect(() => {
    let stopped = false;
    let retry: number | undefined;
    let isPhone = false;
    let hiddenAt = 0;
    const connect = (): void => {
      window.clearTimeout(retry);
      const current = new WebSocket(`${location.protocol.replace('http', 'ws')}//${location.host}`);
      socket.current = current;
      current.onmessage = (event: MessageEvent<string>) => {
        const message = JSON.parse(event.data) as ServerMessage;
        if (message.type === 'terminal-output') return tell(message);
        if (message.type === 'hello') ({ isPhone } = message);
        setState((previous) => reduce(previous, message));
      };
      current.onclose = () => {
        if (stopped) return;
        setState((previous) => ({ ...previous, online: false }));
        retry = window.setTimeout(connect, 1500);
        if (isPhone) void leaveIfRefused();
      };
    };
    /** A phone sleeps or changes network without a word: its connection only seems to be there. */
    const renew = (): void => {
      if (!isPhone || stopped) return;
      const former = socket.current;
      if (former) {
        former.onclose = former.onmessage = null;
        former.close();
      }
      connect();
    };
    const onShow = (): void => {
      if (document.visibilityState === 'hidden') hiddenAt = Date.now();
      else if (Date.now() - hiddenAt > ASLEEP_MS) renew();
    };
    document.addEventListener('visibilitychange', onShow);
    window.addEventListener('online', renew);
    connect();
    return () => {
      document.removeEventListener('visibilitychange', onShow);
      window.removeEventListener('online', renew);
      stopped = true;
      window.clearTimeout(retry);
      socket.current?.close();
    };
  }, []);

  useEffect(() => setPacks(state.voices), [state.voices]);

  const clearError = useCallback(
    () =>
      setState((previous) => (previous.error === null ? previous : { ...previous, error: null })),
    [],
  );
  const send = useCallback((message: ClientMessage) => {
    if (socket.current?.readyState !== WebSocket.OPEN) return false;
    // The person tries something else: what went wrong before is over.
    clearError();
    socket.current.send(JSON.stringify(message));
    return true;
  }, []);
  return [state, send, clearError];
}
