import { useEffect, useState } from 'react';
import { projectOf, type Task } from '../shared/protocol.ts';
import { useActions, useShortcuts, type Shortcuts } from './actions.ts';
import { focusMessage, useConsoles } from './terminal-panel.ts';
import { Discussion } from './Discussion.tsx';
import { CrewBar } from './CrewBar.tsx';
import { ERROR } from './i18n.ts';
import { isBusy } from './model.ts';
import type { Sought } from './Messages.tsx';
import { useNotices } from './notices.ts';
import { useKeyboard } from './phone.ts';
import { NewConversation } from './NewConversation.tsx';
import { useKept, useTab, useWhole } from './opened.ts';
import { OpenWindows } from './OpenWindows.tsx';
import { lastAt, sortProjects } from './order.ts';
import { usePreferences } from './preferences.tsx';
import { useRegrets } from './regrets.tsx';
import { useSure } from './Sure.tsx';
import { useServer } from './server.ts';
import { forget, NEW, say } from './drafts.ts';
import { Setup } from './Setup.tsx';
import { Sidebar } from './Sidebar.tsx';
import { Splitter } from './Splitter.tsx';
import { StateNotices } from './StateNotices.tsx';
import { Surroundings } from './Surroundings.tsx';
import { TalkBar } from './TalkBar.tsx';
import { Terminals } from './Terminals.tsx';
import { Top } from './Top.tsx';
import { useWindows } from './windows.ts';

export function App() {
  const { language, shown, isCompact, t } = usePreferences();
  const [state, send, clearError] = useServer();
  /** Kept when the page is loaded again. */
  const [currentId, setCurrentId] = useKept('deskterity-open');
  const [hasMenu, setHasMenu] = useState(false);
  const windows = useWindows();
  const [listener, setListener] = useState<{ id: string; task: Task | null } | null>(null);
  const [draft, setDraft] = useState('');
  /** On a small screen, the workshop takes the place of the discussion. */
  const [isAtDesks, setIsAtDesks] = useState(false);
  const [isTalking, setIsTalking] = useState(false);
  const [sought, setSought] = useState<Sought | null>(null);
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
  const current = latest.find(({ id }) => id === currentId);
  const waiting = conversations.reduce((sum, { pending }) => sum + pending.length, 0);

  useTab(state, waiting);
  useWhole(current, send, state.online);
  const consoles = useConsoles(state, current?.id ?? NEW);

  const open = (id: string | null): void => {
    setCurrentId(id);
    windows.review(null);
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

  const regrets = useRegrets({ state, send, current, ask, onGone: () => open(null) });

  const { config } = state.settings;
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
  const isAtWork = current !== undefined && isBusy(current);
  const changed = current?.messages.findLast(({ changes }) => changes !== undefined);
  const start = (folder: string | null): void => {
    open(null);
    setChosenFolder(folder);
  };
  const newFolder =
    ordered.find(({ folder }) => folder === chosenFolder)?.folder ?? ordered[0]?.folder ?? null;
  /** Where a console opens: the folder where the agents work. */
  const place = current?.folder ?? newFolder;
  const canUseTerminal = state.terminals !== null && place !== null;
  const shownFolder = current ? projectOf(current) : newFolder;
  const project = state.projects.find(({ folder }) => folder === shownFolder);
  const isNew = current === undefined;
  // The list says how many changes wait for a version. A new conversation may need a copy.
  useEffect(() => {
    if (!project || place === null || !state.online || windows.versioned !== null) return;
    const look = (): void => {
      send({ type: 'git-look', folder: place });
      if (isNew) send({ type: 'copy-look', folder: project.folder });
    };
    look();
    window.addEventListener('focus', look);
    return () => window.removeEventListener('focus', look);
  }, [place, project?.folder, isNew, state.online, windows.versioned]);
  const seen = state.git.seen?.folder === place ? state.git.seen?.git : undefined;
  /** The consoles and the versions also know the copies by a name. */
  const places = [
    ...state.projects,
    ...latest.flatMap(({ apart, folder }) =>
      apart ? [{ folder, name: t('copyOf').replace('{name}', nameOf(apart.project)) }] : [],
    ),
  ];
  const shortcuts: Shortcuts = {
    versions: project ? () => windows.showVersions(place) : null,
    terminal: canUseTerminal ? consoles.onKey : null,
    search: () => windows.show('search'),
    start: () => start(current ? projectOf(current) : null),
    message: focusMessage,
    above: () => step(-1),
    below: () => step(1),
    review: changed ? () => windows.review(changed.id) : null,
    stop: isAtWork ? () => send({ type: 'stop', conversationId: current.id }) : null,
    settings: () => windows.showSettings('display'),
  };
  useShortcuts(shortcuts);
  const actions = useActions(state, current, shortcuts, windows);

  if (!state.ready && state.online) return null;
  if (state.ready && config === null && state.isPhone) {
    return <p className="starting">{ERROR['not-from-phone'][language]}</p>;
  }
  if (state.ready && config === null) {
    return (
      <Surroundings state={state} onErrorSeen={clearError}>
        <Setup providers={state.providers} settings={state.settings} send={send} />
      </Surroundings>
    );
  }

  return (
    <Surroundings state={state} onErrorSeen={clearError}>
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
          onSearch={() => windows.show('search')}
          onAdd={() => windows.show('add')}
          onManage={windows.manage}
          onMove={regrets.move}
          onDelete={regrets.remove}
          archived={latest.length - conversations.length}
          onArchives={() => windows.show('archives')}
          scheduled={state.scheduled}
          onScheduled={() => windows.show('scheduled')}
          onImport={() => windows.show('import')}
          conversations={conversations}
          currentId={current?.id}
          onOpen={open}
          isTalking={isTalking}
          onTalk={() => {
            setIsTalking(!isTalking);
            setHasMenu(false);
          }}
          toolProblems={
            state.tools.filter(({ status }) => status === 'login' || status === 'failed').length
          }
          versions={
            project !== undefined && {
              changes: seen?.kind === 'ready' ? seen.total : 0,
              onOpen: () => {
                windows.showVersions(place);
                setHasMenu(false);
              },
            }
          }
          terminal={
            canUseTerminal && {
              isOpen: consoles.isOpen,
              isBusy: consoles.list.some((one) => one.isBusy),
              onToggle: () => {
                consoles.setIsOpen(!consoles.isOpen);
                setHasMenu(false);
              },
            }
          }
          onTools={() => windows.show('tools')}
          onUsage={() => windows.show('usage')}
          onArrange={() => windows.show('arrange')}
          onSettings={() => windows.showSettings('display')}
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
            onMove={regrets.move}
            onDelete={regrets.remove}
            onArchive={regrets.archive}
            providers={state.providers}
            conversation={current}
            send={send}
            onMenu={() => setHasMenu(!hasMenu)}
            isMenuOpen={hasMenu}
            waiting={waiting - (current?.pending.length ?? 0)}
            config={config}
            onStaff={() => windows.show('staff')}
          >
            {isCompact && current && !current.isBrief && (
              <CrewBar
                conversation={current}
                isOpen={isAtDesks}
                onToggle={() => setIsAtDesks(!isAtDesks)}
              />
            )}
          </Top>
          <StateNotices isOutdated={state.isOutdated} damaged={state.damaged} />
          {regrets.notices}
          {current ? (
            <Discussion
              key={current.id}
              conversation={current}
              state={state}
              send={send}
              windows={windows}
              sought={sought}
              listener={listener?.id === current.id ? listener.task : null}
              onListener={(task) => setListener({ id: current.id, task })}
              isAtDesks={isAtDesks}
              onLeaveDesks={() => setIsAtDesks(false)}
            />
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
                onPlanned={() => windows.show('scheduled')}
                onFolder={setChosenFolder}
                check={state.copy?.folder === newFolder ? state.copy.check : null}
                isBusyThere={latest.some((one) => one.folder === newFolder && isBusy(one))}
                error={state.error}
                onVersions={() => windows.showVersions(newFolder)}
                send={send}
              />
            )
          )}
          {consoles.isOpen && state.terminals && canUseTerminal && (
            <>
              {!isCompact && <Splitter zone="terminal" />}
              <Terminals
                terminals={{ ...state.terminals, list: consoles.list }}
                opened={state.openedTerminal}
                projects={places}
                folder={place}
                online={state.online}
                send={send}
                onTell={consoles.tell}
                onClose={() => consoles.setIsOpen(false)}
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
        <OpenWindows
          state={state}
          send={send}
          windows={windows}
          current={current}
          latest={latest}
          projects={ordered}
          places={places}
          actions={actions}
          onOpen={open}
          onFound={(id, messageId) => {
            open(id);
            setSought(messageId === null ? null : { messageId, at: Date.now() });
          }}
          onDelete={regrets.remove}
          onAsk={(text) => {
            say(current?.id ?? NEW, text);
            setIsAtDesks(false);
            focusMessage();
          }}
          onStart={(text) => {
            open(null);
            setDraft(text);
          }}
        />
      </div>
    </Surroundings>
  );
}
