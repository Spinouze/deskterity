import { useEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { Config } from '../shared/config.ts';
import {
  levelsOf,
  projectOf,
  type Choice,
  type Conversation,
  type Project,
  type ProviderInfo,
  type Task,
} from '../shared/protocol.ts';
import { AddProject } from './AddProject.tsx';
import { Alert, TroubleContext } from './Alert.tsx';
import { Archives } from './Archives.tsx';
import { upload } from './Attach.tsx';
import { Arrange } from './Arrange.tsx';
import { ChangesWindow } from './Changes.tsx';
import { CrewBar } from './CrewBar.tsx';
import { Chat } from './Chat.tsx';
import { AnswersSelect, ApprovalsSelect, EffortSelect } from './ConfigEditor.tsx';
import { FilmsContext } from './FilmInstall.tsx';
import { counted, ERROR, formatCost, formatPercent, quote, TASK } from './i18n.ts';
import { Icon } from './Icon.tsx';
import { ImportOld } from './ImportOld.tsx';
import { ManageConversation, ManageProject } from './Manage.tsx';
import { faceOfAgent, fullnessOf, isBusy, totalOf, usageOf } from './model.ts';
import { ModelPicker, wantedOf } from './ModelPicker.tsx';
import type { Sought } from './Messages.tsx';
import { useNotices } from './notices.ts';
import { Palette, type Action } from './Palette.tsx';
import { AccountSelects } from './Accounts.tsx';
import { seenWith, SignInsContext } from './accounts.ts';
import { OnPhoneContext, PhonesContext, useKeyboard, useOnPhone } from './phone.ts';
import { pressed, type ShortcutId } from './shortcuts.ts';
import { NewConversation } from './NewConversation.tsx';
import { THEMES, usePreferences, type Theme } from './preferences.tsx';
import { useSure } from './Sure.tsx';
import { Quotas } from './Quotas.tsx';
import { useServer, type SendMessage, type ServerState } from './server.ts';
import { forget, join, NEW, say } from './drafts.ts';
import { Scheduled } from './Scheduled.tsx';
import { StartupContext } from './Startup.tsx';
import { ALSO, PARTS, partsHere, Settings, type Part } from './Settings.tsx';
import { Setup } from './Setup.tsx';
import { Sidebar } from './Sidebar.tsx';
import { Splitter } from './Splitter.tsx';
import { Staff } from './Staff.tsx';
import { TalkBar } from './TalkBar.tsx';
import { Terminals } from './Terminals.tsx';
import { Versions } from './Versions.tsx';
import { Tools } from './Tools.tsx';
import { Usage } from './Usage.tsx';
import { Workshop } from './Workshop.tsx';

interface TopProps {
  projects: Project[];
  onMove: (conversation: Conversation, folder: string) => void;
  onDelete: (conversation: Conversation) => void;
  onArchive: (conversation: Conversation) => void;
  providers: ProviderInfo[];
  conversation: Conversation | undefined;
  send: SendMessage;
  onMenu: () => void;
  isMenuOpen: boolean;
  /** The questions of the other conversations. */
  waiting: number;
  onStaff: () => void;
  config: Config | null;
  children?: ReactNode;
}

function Top({
  projects,
  onMove,
  onDelete,
  onArchive,
  providers,
  conversation,
  send,
  onMenu,
  onStaff,
  config,
  isMenuOpen,
  waiting,
  children,
}: TopProps) {
  const { expert, language, t } = usePreferences();
  const isOnPhone = useOnPhone();
  const [isManaging, setIsManaging] = useState(false);
  /** In a narrow window, the choices of the conversation only come when asked for. */
  const [isUnfolded, setIsUnfolded] = useState(false);
  const { paid } = totalOf(conversation ? usageOf([conversation], providers) : []);
  const fullness = conversation ? fullnessOf(conversation) : null;
  const wanted = conversation && wantedOf(conversation);
  // Two subscriptions do not always have the same models, nor the same quota left.
  const seen = seenWith(providers, wanted);
  const mates = (conversation?.agents ?? []).flatMap(({ job, ...agent }) =>
    job && conversation
      ? [{ ...faceOfAgent(conversation, agent), id: agent.id, job: TASK[job][language] }]
      : [],
  );
  const adjust = (choice: Omit<Choice, 'staff'>): void => {
    if (!conversation || !wanted) return;
    const { approvals, effort } = wanted;
    send({ type: 'adjust', conversationId: conversation.id, approvals, effort, ...choice });
  };
  return (
    <header className="top">
      <button
        className="quiet menu"
        aria-label={t('menu')}
        aria-expanded={isMenuOpen}
        onClick={onMenu}
      >
        <Icon name="menu" />
        {waiting > 0 && <span className="badge">{waiting}</span>}
      </button>
      {conversation && (
        <>
          <b className="subject">{conversation.title}</b>
          <button
            className="quiet unfold"
            aria-label={t('options')}
            title={t('options')}
            aria-expanded={isUnfolded}
            onClick={() => setIsUnfolded(!isUnfolded)}
          >
            <Icon name="settings" />
          </button>
        </>
      )}
      {children}
      <Quotas providers={seen} />
      {conversation && wanted && (
        <div className="about" data-open={isUnfolded || undefined}>
          {expert && fullness !== null && (
            <span title={t('length')}>
              {t('lengthShort')} {formatPercent(fullness, language)}
            </span>
          )}
          {paid > 0 && (
            <span title={t('toPayHelp')}>
              <b>{formatCost(paid, language)}</b> {t('toPay').toLowerCase()}
            </span>
          )}
          <label>
            <small>{t(mates.length > 0 ? 'lead' : 'model')}</small>
            <ModelPicker conversation={conversation} providers={seen} onChoose={adjust} />
          </label>
          <AccountSelects
            providers={providers}
            used={[wanted.provider, ...(conversation.team ?? []).map((one) => one.provider)]}
            chosen={wanted.accounts}
            onChange={(accounts) => adjust({ accounts })}
          />
          <label>
            <small>{t('effort')}</small>
            <EffortSelect
              value={wanted.effort}
              levels={levelsOf(
                seen.find(({ id }) => id === wanted.provider)?.models ?? [],
                wanted.model,
              )}
              onChange={(effort) => adjust({ effort })}
            />
          </label>
          {config && !isOnPhone && (
            <label className="style">
              <small>{t('answersShort')}</small>
              <AnswersSelect
                value={config.answers}
                onChange={(answers) => send({ type: 'configure', config: { ...config, answers } })}
              />
            </label>
          )}
          <label>
            <small>{t('approvals')}</small>
            <ApprovalsSelect
              value={wanted.approvals}
              onChange={(approvals) => adjust({ approvals })}
            />
          </label>
          <button
            className="quiet"
            title={
              mates.map(({ name, job }) => `${name}, ${job.toLowerCase()}`).join('\n') ||
              t('staffHelp')
            }
            onClick={onStaff}
          >
            <Icon name="team" />
            {t('team')}
            {mates.length > 0 && (
              <span className="colors" aria-hidden="true">
                {mates.map(({ id, color }) => (
                  <i key={id} style={{ background: color }} />
                ))}
              </span>
            )}
          </button>
          <button className="quiet" onClick={() => setIsManaging(true)}>
            <Icon name="manage" />
            {t('manage')}
          </button>
        </div>
      )}
      {conversation && isManaging && (
        <ManageConversation
          conversation={conversation}
          projects={projects}
          send={send}
          onMove={onMove}
          onDelete={onDelete}
          onArchive={onArchive}
          onClose={() => setIsManaging(false)}
        />
      )}
    </header>
  );
}

/** When somebody last spoke there. */
function lastAt(conversation: Conversation): number;
function lastAt(conversation: Conversation | undefined): number | undefined;
function lastAt(conversation: Conversation | undefined): number | undefined {
  return conversation?.messages.at(-1)?.at ?? conversation?.createdAt;
}

/** The project of the latest conversation comes first. */
function sortProjects(projects: Project[], conversations: Conversation[]): Project[] {
  const lastUse = ({ folder }: Project): number =>
    lastAt(conversations.find((conversation) => projectOf(conversation) === folder)) ?? Infinity;
  return projects.toSorted((a, b) => lastUse(b) - lastUse(a));
}

/** What only its copy has. */
const holdsWork = (conversation: Conversation | undefined): boolean => {
  const { files = 0, versions = 0 } = conversation?.apart?.waiting ?? {};
  return files + versions > 0;
};

/** The open conversation, kept when the page is loaded again. */
const OPEN = 'deskterity-open';
const TERMINAL = 'deskterity-terminal';

/** Something would be lost by loading the page again. */
const isInUse = (): boolean =>
  document.querySelector('dialog[open]') !== null ||
  [...document.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>('textarea, #message')].some(
    ({ value }) => value !== '',
  );

interface Move {
  id: string;
  title: string;
  from: string;
  to: string;
}
const NOTICE_MS = 30_000;

interface NoticeProps {
  /** What happened: a new one starts the time again. */
  about: unknown;
  children: ReactNode;
  undo?: string;
  onUndo?: () => void;
  onClose: () => void;
}

/** Says what was just done, and lets the person change their mind. */
function UndoNotice({ about, children, undo, onUndo, onClose }: NoticeProps) {
  const { t } = usePreferences();
  useEffect(() => {
    const timer = setTimeout(onClose, NOTICE_MS);
    return () => clearTimeout(timer);
  }, [about]);
  return (
    <div className="notice" role="status">
      <p>{children}</p>
      {onUndo && (
        <button className="button" onClick={onUndo}>
          {undo}
        </button>
      )}
      <button className="button" onClick={onClose}>
        {t('close')}
      </button>
    </div>
  );
}

/** Not while a window is open: it has its own keys. */
function useShortcuts(run: Record<ShortcutId, (() => void) | null>): void {
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const id = pressed(event);
      const action = id && latest.current[id];
      if (!action || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      action();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

export function App() {
  const { language, expert, theme, shown, isCompact, t, change } = usePreferences();
  const [state, send, clearError] = useServer();
  const [currentId, setCurrentId] = useState<string | null>(() => sessionStorage.getItem(OPEN));
  const [hasMenu, setHasMenu] = useState(false);
  /** The part of the settings that is shown. */
  const [hasSettings, setHasSettings] = useState<Part | null>(null);
  const [hasUsage, setHasUsage] = useState(false);
  const [hasTools, setHasTools] = useState(false);
  const [isArranging, setIsArranging] = useState(false);
  const [isStaffing, setIsStaffing] = useState(false);
  const [isAdding, setIsAdding] = useState(false);
  const [listener, setListener] = useState<{ id: string; task: Task | null } | null>(null);
  const [managed, setManaged] = useState<Project | null>(null);
  const [moved, setMoved] = useState<Move | null>(null);
  const [deleted, setDeleted] = useState<Conversation[]>([]);
  const [filed, setFiled] = useState<Pick<Conversation, 'id' | 'title'> | null>(null);
  const [draft, setDraft] = useState('');
  /** On a small screen, the workshop takes the place of the discussion. */
  const [isAtDesks, setIsAtDesks] = useState(false);
  const [isTalking, setIsTalking] = useState(false);
  const [hasTerminal, setHasTerminal] = useState(() => sessionStorage.getItem(TERMINAL) !== null);
  /** The folder whose versions are shown: a project, or a copy of it. */
  const [versioned, setVersioned] = useState<string | null>(null);
  const [hasSeenDamage, setHasSeenDamage] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [hasArchives, setHasArchives] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [hasScheduled, setHasScheduled] = useState(false);
  const [sought, setSought] = useState<Sought | null>(null);
  /** The message whose changes are shown. */
  const [reviewed, setReviewed] = useState<string | null>(null);
  const [seenReturn, setSeenReturn] = useState<ServerState['undone']>(null);
  const [chosenFolder, setChosenFolder] = useState<string | null>(null);
  const { ask, sure } = useSure();

  useEffect(() => {
    if (!state.created) return;
    // A copy of another conversation leaves the new request as it was.
    if (currentId === null) forget(NEW);
    setCurrentId(state.created);
  }, [state.created]);

  const latest = state.conversations.toSorted((a, b) => lastAt(b) - lastAt(a));
  /** Those of the list. The others are put away. */
  const conversations = latest
    .filter(({ isArchived }) => !isArchived)
    .toSorted((a, b) => Number(b.isPinned ?? false) - Number(a.isPinned ?? false));
  const archived = latest.filter(({ isArchived }) => isArchived);
  const current = latest.find(({ id }) => id === currentId);
  const waiting = conversations.reduce((sum, { pending }) => sum + pending.length, 0);

  useEffect(() => {
    const name = state.build === null ? 'Deskterity' : 'Deskterity test';
    document.title = waiting > 0 ? `(${waiting}) ${name}` : name;
  }, [waiting, state.build]);

  useEffect(() => {
    if (currentId === null) sessionStorage.removeItem(OPEN);
    else sessionStorage.setItem(OPEN, currentId);
  }, [currentId]);

  // The page may be loaded again while a program runs there.
  useEffect(() => {
    if (hasTerminal) sessionStorage.setItem(TERMINAL, '1');
    else sessionStorage.removeItem(TERMINAL);
  }, [hasTerminal]);

  useEffect(() => {
    if (state.isOutdated && !isInUse()) location.reload();
  }, [state.isOutdated]);

  const open = (id: string | null): void => {
    setCurrentId(id);
    setReviewed(null);
    setDraft('');
    setHasMenu(false);
    setIsAtDesks(false);
  };

  useNotices(state.conversations, open);
  useKeyboard(state.isPhone);

  // The person takes their phone to see what goes on, or because somebody waits for them.
  useEffect(() => {
    if (!state.isPhone || currentId !== null) return;
    const news = conversations.find(({ pending }) => pending.length > 0) ?? latest.find(isBusy);
    if (news) setCurrentId(news.id);
  }, [state.isPhone]);

  const move = (conversation: Conversation, to: string): void => {
    const { id, title } = conversation;
    const from = projectOf(conversation);
    if (from === to) return;
    send({ type: 'move', conversationId: id, folder: to });
    setMoved({ id, title, from, to });
    setDeleted([]);
  };

  const archive = ({ id, title }: Conversation): void => {
    send({ type: 'place', conversationId: id, isArchived: true });
    setFiled({ id, title });
    setMoved(null);
    setDeleted([]);
    if (id === currentId) open(null);
  };

  const remove = (conversation: Conversation): void => {
    const onYes = (): void => {
      send({ type: 'delete', conversationId: conversation.id });
      setDeleted([...deleted, conversation]);
      setMoved(null);
    };
    // The conversation can come back, but not the work that it stops.
    if (isBusy(conversation))
      ask({ text: t('confirmDelete'), yes: t('deleteConversation'), onYes });
    else onYes();
  };

  const { config } = state.settings;
  const back = state.undone?.conversationId === current?.id ? state.undone : null;
  const nameOf = (one: string): string =>
    state.projects.find(({ folder }) => folder === one)?.name ?? one;
  const ordered = sortProjects(state.projects, conversations);
  /** As they are in the list, from top to bottom. */
  const listed = ordered.flatMap(({ folder }) =>
    conversations.filter((one) => projectOf(one) === folder),
  );
  const step = (by: number): void => {
    const index = listed.findIndex(({ id }) => id === currentId);
    const next = listed[index === -1 ? 0 : index + by];
    if (next) open(next.id);
  };
  // The page only receives whole the conversation that it shows.
  const whole = useRef<string | null>(null);
  const isWhole = current !== undefined && !current.isBrief && !current.isStale;
  useEffect(() => {
    const isAsked = whole.current === currentId;
    whole.current = null;
    if (!current || (isAsked && isWhole)) return;
    if (send({ type: 'open', conversationId: current.id })) whole.current = current.id;
  }, [current?.id, isWhole, state.online]);
  const isAtWork = current !== undefined && isBusy(current);
  const changed = current?.messages.findLast(({ changes }) => changes !== undefined);
  const start = (folder: string | null): void => {
    open(null);
    setChosenFolder(folder);
  };
  const focus = (): void => {
    document.querySelector<HTMLElement>('#message, .order textarea')?.focus();
  };
  const newFolder =
    ordered.find(({ folder }) => folder === chosenFolder)?.folder ?? ordered[0]?.folder ?? null;
  /** Where a console opens: the folder where the agents work. */
  const place = current?.folder ?? newFolder;
  const canUseTerminal = state.terminals !== null && place !== null;
  // A program that signs in is shown with its account, not among the consoles of the person.
  const consoles = state.terminals?.list.filter(({ signIn }) => !signIn) ?? [];
  const signIns = state.terminals?.list.filter(({ signIn }) => signIn) ?? null;
  /** The keys go there first. From there, it goes away. */
  const useTerminalKey = (): void => {
    const field = document.querySelector<HTMLElement>('.terminals textarea');
    if (!hasTerminal) return setHasTerminal(true);
    if (field && document.activeElement !== field) return field.focus();
    setHasTerminal(false);
    focus();
  };
  /** As a file: the message stays free for what the person asks about it. */
  const tellAi = (text: string): void => {
    // On a small window, the message is behind the console.
    if (isCompact) flushSync(() => setHasTerminal(false));
    focus();
    upload(new File([text], `${t('terminal').toLowerCase()}.txt`)).then(
      (file) => join(current?.id ?? NEW, file),
      (error: unknown) => console.error('Deskterity:', error),
    );
  };
  const shownFolder = current ? projectOf(current) : newFolder;
  const project = state.projects.find(({ folder }) => folder === shownFolder);
  const isNew = current === undefined;
  // The list says how many changes wait for a version. A new conversation may need a copy.
  useEffect(() => {
    if (!project || place === null || !state.online || versioned !== null) return;
    const look = (): void => {
      send({ type: 'git-look', folder: place });
      if (isNew) send({ type: 'copy-look', folder: project.folder });
    };
    look();
    window.addEventListener('focus', look);
    return () => window.removeEventListener('focus', look);
  }, [place, project?.folder, isNew, state.online, versioned]);
  const seen = state.git.seen?.folder === place ? state.git.seen?.git : undefined;
  /** The consoles and the versions also know the copies by a name. */
  const places = [
    ...state.projects,
    ...latest.flatMap(({ apart, folder }) =>
      apart ? [{ folder, name: t('copyOf').replace('{name}', nameOf(apart.project)) }] : [],
    ),
  ];
  const versionedPlace = places.find(({ folder }) => folder === versioned);
  const shortcuts: Record<ShortcutId, (() => void) | null> = {
    versions: project ? () => setVersioned(place) : null,
    terminal: canUseTerminal ? useTerminalKey : null,
    search: () => setIsSearching(true),
    start: () => start(current ? projectOf(current) : null),
    message: focus,
    above: () => step(-1),
    below: () => step(1),
    review: changed ? () => setReviewed(changed.id) : null,
    stop: isAtWork ? () => send({ type: 'stop', conversationId: current.id }) : null,
    settings: () => setHasSettings('display'),
  };
  useShortcuts(shortcuts);
  const doable = (id: ShortcutId, more: Omit<Action, 'id' | 'run' | 'shortcut'>): Action[] => {
    const run = shortcuts[id];
    return run ? [{ id, shortcut: id, run, ...more }] : [];
  };
  const colon = language === 'fr' ? ' : ' : ': ';
  const onComputer: Action[] = [
    { id: 'add', label: t('addProject'), icon: 'plus', run: () => setIsAdding(true) },
    { id: 'tools', label: t('tools'), icon: 'tools', also: 'MCP', run: () => setHasTools(true) },
    { id: 'import', label: t('importTalks'), icon: 'file', run: () => setIsImporting(true) },
    { id: 'arrange', label: t('arrange'), icon: 'arrange', run: () => setIsArranging(true) },
  ];
  const actions: Action[] = [
    ...doable('start', { label: t('newConversation'), icon: 'plus' }),
    ...doable('stop', { label: t('keyStop'), icon: 'stop' }),
    ...doable('terminal', {
      label: t('terminal'),
      icon: 'terminal',
      also: 'console shell powershell bash',
    }),
    ...doable('versions', {
      label: t('versions'),
      icon: 'branch',
      also: `git commit push github ${t('branch')}`,
    }),
    ...doable('review', { label: t('keyReview'), icon: 'file', also: t('goBack') }),
    ...(current
      ? [{ id: 'team', label: t('team'), icon: 'team', run: () => setIsStaffing(true) } as const]
      : []),
    ...(state.isPhone ? [] : onComputer),
    { id: 'usage', label: t('usage'), icon: 'usage', run: () => setHasUsage(true) },
    { id: 'archives', label: t('archives'), icon: 'file', run: () => setHasArchives(true) },
    { id: 'scheduled', label: t('scheduled'), icon: 'clock', run: () => setHasScheduled(true) },
    ...doable('settings', { label: t('settings'), icon: 'settings' }),
    ...partsHere(state.isPhone, state.phones !== null).map((part): Action => ({
      id: `settings-${part}`,
      label: `${t('settings')}${colon}${t(PARTS[part])}`,
      icon: 'settings',
      also: t(ALSO[part]),
      run: () => setHasSettings(part),
    })),
    {
      id: 'expert',
      label: t(expert ? 'toSimple' : 'toExpert'),
      icon: 'settings',
      run: () => change({ expert: !expert }),
    },
    ...(Object.keys(THEMES) as Theme[])
      .filter((one) => one !== theme)
      .map((one): Action => ({
        id: `theme-${one}`,
        label: `${t('theme')}${colon}${THEMES[one][language]}`,
        icon: 'manage',
        run: () => change({ theme: one }),
      })),
  ];
  if (!state.ready && state.online) return null;
  if (state.ready && config === null && state.isPhone) {
    return <p className="starting">{ERROR['not-from-phone'][language]}</p>;
  }
  if (state.ready && config === null) {
    return <Setup providers={state.providers} settings={state.settings} send={send} />;
  }

  const trouble =
    state.online && state.error === null
      ? null
      : { code: state.online ? state.error : null, onClose: clearError };
  return (
    <TroubleContext value={trouble}>
      <OnPhoneContext value={state.isPhone}>
        <SignInsContext value={signIns}>
          <PhonesContext value={state.phones}>
            <StartupContext value={state.startup}>
              <FilmsContext value={state.films}>
                <div
                  className={hasMenu ? 'app with-menu' : 'app'}
                  onKeyDown={({ key }) => {
                    if (key === 'Escape' && hasMenu) setHasMenu(false);
                  }}
                  data-side={shown.side}
                  data-chat={shown.chat}
                  data-compact={isCompact || undefined}
                >
                  <Sidebar
                    build={state.build}
                    projects={ordered}
                    onNew={start}
                    onSearch={() => setIsSearching(true)}
                    onAdd={() => setIsAdding(true)}
                    onManage={setManaged}
                    onMove={move}
                    onDelete={remove}
                    archived={archived.length}
                    onArchives={() => setHasArchives(true)}
                    scheduled={state.scheduled}
                    onScheduled={() => setHasScheduled(true)}
                    onImport={() => setIsImporting(true)}
                    conversations={conversations}
                    currentId={current?.id}
                    onOpen={open}
                    isTalking={isTalking}
                    onTalk={() => {
                      setIsTalking(!isTalking);
                      setHasMenu(false);
                    }}
                    toolProblems={
                      state.tools.filter(({ status }) => status === 'login' || status === 'failed')
                        .length
                    }
                    versions={
                      project !== undefined && {
                        changes: seen?.kind === 'ready' ? seen.total : 0,
                        onOpen: () => {
                          setVersioned(place);
                          setHasMenu(false);
                        },
                      }
                    }
                    terminal={
                      canUseTerminal && {
                        isOpen: hasTerminal,
                        isBusy: consoles.some((one) => one.isBusy),
                        onToggle: () => {
                          setHasTerminal(!hasTerminal);
                          setHasMenu(false);
                        },
                      }
                    }
                    onTools={() => setHasTools(true)}
                    onUsage={() => setHasUsage(true)}
                    onArrange={() => setIsArranging(true)}
                    onSettings={() => setHasSettings('display')}
                  />
                  {sure}
                  {/* Only seen in a narrow window, where the menu covers the page. */}
                  {hasMenu && (
                    <button
                      type="button"
                      className="veil"
                      aria-label={t('close')}
                      onClick={() => setHasMenu(false)}
                    />
                  )}
                  <Splitter zone="side" />
                  <main className={current ? undefined : 'starting'}>
                    <Top
                      projects={ordered}
                      onMove={move}
                      onDelete={remove}
                      onArchive={archive}
                      providers={state.providers}
                      conversation={current}
                      send={send}
                      onMenu={() => setHasMenu(!hasMenu)}
                      isMenuOpen={hasMenu}
                      waiting={waiting - (current?.pending.length ?? 0)}
                      config={config}
                      onStaff={() => setIsStaffing(true)}
                    >
                      {isCompact && current && !current.isBrief && (
                        <CrewBar
                          conversation={current}
                          isOpen={isAtDesks}
                          onToggle={() => setIsAtDesks(!isAtDesks)}
                        />
                      )}
                    </Top>
                    {state.isOutdated && (
                      <div className="notice" role="status">
                        <p>{t('newVersion')}</p>
                        <button className="button" onClick={() => location.reload()}>
                          {t('reload')}
                        </button>
                      </div>
                    )}
                    <Alert />
                    {state.damaged.length > 0 && !hasSeenDamage && (
                      <div className="notice" role="status">
                        <p>
                          {t('damaged')} {state.damaged.join(', ')}
                        </p>
                        <button className="button" onClick={() => setHasSeenDamage(true)}>
                          {t('close')}
                        </button>
                      </div>
                    )}
                    {moved && !state.error && (
                      <UndoNotice
                        about={moved}
                        undo={t('undo')}
                        onUndo={() => {
                          send({ type: 'move', conversationId: moved.id, folder: moved.from });
                          setMoved(null);
                        }}
                        onClose={() => setMoved(null)}
                      >
                        {quote(moved.title, language)} {t('movedTo')} <b>{nameOf(moved.to)}</b>.{' '}
                        {t('movedFiles')} <b>{nameOf(moved.from)}</b>.
                      </UndoNotice>
                    )}
                    {filed && !state.error && (
                      <UndoNotice
                        about={filed}
                        undo={t('undoBack')}
                        onUndo={() => {
                          send({ type: 'place', conversationId: filed.id, isArchived: false });
                          setFiled(null);
                        }}
                        onClose={() => setFiled(null)}
                      >
                        {quote(filed.title, language)} {t('filed')}
                      </UndoNotice>
                    )}
                    {deleted.length > 0 && !state.error && (
                      <UndoNotice
                        about={deleted}
                        undo={t('undoDelete')}
                        onUndo={() => {
                          for (const { id } of deleted)
                            send({ type: 'restore', conversationId: id });
                          setDeleted([]);
                        }}
                        onClose={() => setDeleted([])}
                      >
                        {deleted.length === 1
                          ? `${quote(deleted[0]?.title ?? '', language)} ${t('deletedOne')}`
                          : `${deleted.length} ${t('deletedMany')}`}{' '}
                        {deleted.length === 1 && holdsWork(deleted[0])
                          ? t('deletedCopy').replace('{branch}', deleted[0]?.apart?.branch ?? '')
                          : t('deletedFiles')}
                      </UndoNotice>
                    )}
                    {back && back !== seenReturn && !state.error && (
                      <UndoNotice
                        about={back}
                        undo={t('undoBack')}
                        {...(back.isRedo
                          ? {}
                          : {
                              onUndo: () => {
                                const { conversationId, messageId } = back;
                                send({ type: 'redo', conversationId, messageId });
                              },
                            })}
                        onClose={() => setSeenReturn(back)}
                      >
                        {counted(back.isRedo ? 'filesAgain' : 'filesBack', back.files, language)}
                        {back.kept.length > 0 && ` ${t('notBack')} ${back.kept.join(', ')}`}
                      </UndoNotice>
                    )}
                    {current?.isBrief ? (
                      <div className="zones" />
                    ) : current ? (
                      <div className="zones" data-only={isAtDesks ? 'desks' : 'chat'}>
                        {(!isCompact || isAtDesks) && (
                          <div className="stage">
                            <Workshop
                              key={current.id}
                              conversation={current}
                              providers={seenWith(state.providers, current)}
                              send={send}
                              onTalkTo={({ job }) => {
                                setListener({ id: current.id, task: job ?? null });
                                flushSync(() => setIsAtDesks(false));
                                document.getElementById('message')?.focus();
                              }}
                            />
                          </div>
                        )}
                        {!isCompact && <Splitter zone="chat" />}
                        <Chat
                          key={current.id}
                          conversation={current}
                          providers={seenWith(state.providers, current)}
                          listener={listener?.id === current.id ? listener.task : null}
                          onListener={(task) => setListener({ id: current.id, task })}
                          error={state.error}
                          onReview={setReviewed}
                          joined={state.joined}
                          onVersions={setVersioned}
                          sought={sought}
                          names={state.names}
                          config={config}
                          send={send}
                        />
                      </div>
                    ) : (
                      config && (
                        <NewConversation
                          key={draft}
                          draft={draft}
                          projects={state.projects}
                          folder={newFolder}
                          names={state.names}
                          projectsHome={state.projectsHome}
                          listing={state.listing}
                          providers={state.providers}
                          tools={state.tools}
                          direct={state.direct}
                          advice={state.advice}
                          config={config}
                          planned={state.scheduled.length}
                          onPlanned={() => setHasScheduled(true)}
                          onFolder={setChosenFolder}
                          check={state.copy?.folder === newFolder ? state.copy.check : null}
                          isBusyThere={latest.some(
                            (one) => one.folder === newFolder && isBusy(one),
                          )}
                          error={state.error}
                          onVersions={() => setVersioned(newFolder)}
                          send={send}
                        />
                      )
                    )}
                    {hasTerminal && state.terminals && canUseTerminal && (
                      <>
                        {!isCompact && <Splitter zone="terminal" />}
                        <Terminals
                          terminals={{ ...state.terminals, list: consoles }}
                          opened={state.openedTerminal}
                          projects={places}
                          folder={place}
                          online={state.online}
                          send={send}
                          onTell={tellAi}
                          onClose={() => setHasTerminal(false)}
                        />
                      </>
                    )}
                    {isTalking && config && (
                      <TalkBar
                        state={state}
                        config={config}
                        current={current}
                        send={send}
                        onOpen={open}
                        onClose={() => setIsTalking(false)}
                      />
                    )}
                  </main>
                  {managed && (
                    <ManageProject project={managed} send={send} onClose={() => setManaged(null)} />
                  )}
                  {isAdding && (
                    <AddProject
                      home={state.projectsHome}
                      listing={state.listing}
                      send={send}
                      onClose={() => setIsAdding(false)}
                    />
                  )}
                  {hasArchives && (
                    <Archives
                      conversations={archived}
                      projects={state.projects}
                      send={send}
                      onOpen={open}
                      onDelete={remove}
                      onClose={() => setHasArchives(false)}
                    />
                  )}
                  {isSearching && (
                    <Palette
                      actions={actions}
                      conversations={latest}
                      projects={state.projects}
                      found={state.found}
                      send={send}
                      onOpen={(id, messageId) => {
                        open(id);
                        setSought(messageId === null ? null : { messageId, at: Date.now() });
                      }}
                      onClose={() => setIsSearching(false)}
                    />
                  )}
                  {current && reviewed !== null && (
                    <ChangesWindow
                      conversation={current}
                      messageId={reviewed}
                      review={state.review}
                      isBusy={conversations.some(
                        (one) => one.folder === current.folder && isBusy(one),
                      )}
                      send={send}
                      onClose={() => setReviewed(null)}
                    />
                  )}
                  {versionedPlace && (
                    <Versions
                      folder={versionedPlace.folder}
                      name={versionedPlace.name}
                      news={state.git}
                      conversation={
                        current?.folder === versioned
                          ? current
                          : latest.find((one) => one.folder === versioned)
                      }
                      isCopy={!state.projects.some(({ folder }) => folder === versioned)}
                      send={send}
                      onAsk={(text) => {
                        say(current?.id ?? NEW, text);
                        setIsAtDesks(false);
                        focus();
                      }}
                      onClose={() => setVersioned(null)}
                    />
                  )}
                  {isArranging && <Arrange onClose={() => setIsArranging(false)} />}
                  {isStaffing && current && config && (
                    <Staff
                      conversation={current}
                      config={config}
                      providers={seenWith(state.providers, wantedOf(current))}
                      tools={state.tools}
                      direct={state.direct}
                      advice={state.advice}
                      send={send}
                      onClose={() => setIsStaffing(false)}
                    />
                  )}
                  {hasUsage && (
                    <Usage
                      conversations={latest}
                      projects={ordered}
                      providers={state.providers}
                      current={current}
                      spent={state.spent}
                      config={config}
                      send={send}
                      onClose={() => setHasUsage(false)}
                    />
                  )}
                  {hasTools && (
                    <Tools
                      tools={state.tools}
                      error={state.error}
                      send={send}
                      onAsk={() => {
                        open(null);
                        setDraft(t('askAnAiText'));
                      }}
                      onClose={() => setHasTools(false)}
                    />
                  )}
                  {hasScheduled && (
                    <Scheduled
                      scheduled={state.scheduled}
                      conversations={latest}
                      projects={state.projects}
                      send={send}
                      onOpen={open}
                      onClose={() => setHasScheduled(false)}
                    />
                  )}
                  {isImporting && (
                    <ImportOld state={state} send={send} onClose={() => setIsImporting(false)} />
                  )}
                  {hasSettings && config && (
                    <Settings
                      error={state.error}
                      config={config}
                      settings={state.settings}
                      providers={state.providers}
                      tools={state.tools}
                      direct={state.direct}
                      voices={state.voices}
                      start={hasSettings}
                      onImport={() => setIsImporting(true)}
                      send={send}
                      onClose={() => setHasSettings(null)}
                    />
                  )}
                </div>
              </FilmsContext>
            </StartupContext>
          </PhonesContext>
        </SignInsContext>
      </OnPhoneContext>
    </TroubleContext>
  );
}
