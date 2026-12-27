import { useContext, useState, type PointerEvent } from 'react';
import { projectOf, type Conversation, type Project, type Scheduled } from '../shared/protocol.ts';
import { useDrag } from './drag.ts';
import { FilmsContext, useProgress } from './FilmInstall.tsx';
import logo from './logo.svg';
import { formatCount, formatWhen, PROVIDER } from './i18n.ts';
import { Icon } from './Icon.tsx';
import { keysOf } from './shortcuts.ts';
import { canListen } from './dictation.ts';
import { brandOf, firstOf, isActive, isBusy, modelColor, stateOf } from './model.ts';
import { useNews } from './notices.ts';
import { useOnPhone } from './phone.ts';
import { usePreferences } from './preferences.tsx';
import { Keys } from './Palette.tsx';
import { Microphone } from './Voice.tsx';

interface EntryProps {
  conversation: Conversation;
  isCurrent: boolean;
  /** It ended while the person was elsewhere. */
  isNews: boolean;
  onOpen: (id: string) => void;
  onDrag: (event: PointerEvent<HTMLElement>, conversation: Conversation) => void;
  onDelete: (conversation: Conversation) => void;
}

function Entry({ conversation, isCurrent, isNews, onOpen, onDrag, onDelete }: EntryProps) {
  const { language, t } = usePreferences();
  const isOnPhone = useOnPhone();
  const { id, title, provider, agents, messages, createdAt } = conversation;
  // On a phone, the same gesture reads the list.
  const canMove = !isBusy(conversation) && !isOnPhone;
  const state = stateOf(conversation, isNews);
  // One dot and one name for each AI, the lead first.
  const brands = [...new Set([provider, ...agents.map((agent) => brandOf(conversation, agent))])];
  return (
    <li
      className={canMove ? 'movable' : undefined}
      onPointerDown={canMove ? (event) => onDrag(event, conversation) : undefined}
      data-pinned={conversation.isPinned}
    >
      <button
        aria-current={isCurrent}
        title={isOnPhone ? title : `${title}\n${t(canMove ? 'dragHint' : 'dragBusy')}`}
        onClick={() => onOpen(id)}
        onKeyDown={({ key }) => {
          if (key === 'Delete' && !isOnPhone) onDelete(conversation);
        }}
      >
        <span className="title">
          {conversation.isPinned && <Icon name="pin" />}
          {conversation.apart && (
            <i className="is-apart" role="img" aria-label={t('isApart')} title={t('isApart')}>
              <Icon name="copy" />
            </i>
          )}
          {title}
        </span>
        <small>
          {brands.map((brand) => (
            <i key={brand} style={{ background: modelColor(brand, null) }} />
          ))}
          {state ? (
            <b data-state={state}>{t(state)}</b>
          ) : (
            <>
              <span>{brands.map((brand) => PROVIDER[brand].name).join(', ')}</span>
              <time>{formatWhen(messages.at(-1)?.at ?? createdAt, Date.now(), language)}</time>
            </>
          )}
        </small>
      </button>
      {!isOnPhone && (
        <button
          className="icon bin"
          aria-label={`${t('delete')} ${title}`}
          title={t('delete')}
          // Pressing it does not start to move the conversation.
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => onDelete(conversation)}
        >
          <Bin />
        </button>
      )}
    </li>
  );
}

interface EntriesProps extends Pick<EntryProps, 'onOpen' | 'onDrag' | 'onDelete'> {
  own: Conversation[];
  currentId: string | undefined;
  news: ReadonlySet<string>;
}

/** It left by itself, maybe while the page was closed, and nobody looked at it since. */
const isUnread = ({ scheduled, agents }: Conversation): boolean =>
  scheduled !== undefined && !scheduled.isSeen && agents[0]?.status === 'done';

/** The latest conversations of a project. The older ones come with a click. */
function Entries({ own, currentId, news, ...actions }: EntriesProps) {
  const { t } = usePreferences();
  const [isAll, setIsAll] = useState(false);
  const shown = isAll ? own : firstOf(own, (one) => one.id === currentId || isActive(one));
  return (
    <ul>
      {shown.map((conversation) => (
        <Entry
          key={conversation.id}
          conversation={conversation}
          isCurrent={conversation.id === currentId}
          isNews={news.has(conversation.id) || isUnread(conversation)}
          {...actions}
        />
      ))}
      {shown.length < own.length && (
        <li>
          <button className="all" onClick={() => setIsAll(true)}>
            {t('showAll')} ({own.length})
          </button>
        </li>
      )}
    </ul>
  );
}

function Bin() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" />
    </svg>
  );
}

function Dots() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M5 12h.01M12 12h.01M19 12h.01" />
    </svg>
  );
}

interface Props {
  /** When the test version was made, if this is one. */
  build: number | null;
  projects: Project[];
  conversations: Conversation[];
  currentId: string | undefined;
  onOpen: (id: string | null) => void;
  onNew: (folder: string) => void;
  onSearch: () => void;
  /** How many conversations were put away. */
  archived: number;
  onArchives: () => void;
  onImport: () => void;
  scheduled: Scheduled[];
  onScheduled: () => void;
  onAdd: () => void;
  onManage: (project: Project) => void;
  onMove: (conversation: Conversation, folder: string) => void;
  onDelete: (conversation: Conversation) => void;
  isTalking: boolean;
  onTalk: () => void;
  toolProblems: number;
  /** False where no console can open. */
  terminal: false | { isOpen: boolean; isBusy: boolean; onToggle: () => void };
  /** The versions of the project that is shown, and how many changes are in none of them. */
  versions: false | { changes: number; onOpen: () => void };
  onTools: () => void;
  onUsage: () => void;
  onArrange: () => void;
  onSettings: () => void;
}

/** The projects of the person, and the conversations of each. */
export function Sidebar({
  build,
  projects,
  conversations,
  currentId,
  onOpen,
  onNew,
  onSearch,
  archived,
  onArchives,
  onImport,
  scheduled,
  onScheduled,
  onAdd,
  onManage,
  onMove,
  onDelete,
  isTalking,
  onTalk,
  toolProblems,
  terminal,
  versions,
  onTools,
  onUsage,
  onArrange,
  onSettings,
}: Props) {
  const { language, folded, isCompact, change, t } = usePreferences();
  const isOnPhone = useOnPhone();
  const films = useContext(FilmsContext);
  const progress = useProgress(films?.work ?? null, true);
  const { dragged, start } = useDrag(onMove);
  const news = useNews(conversations, currentId);
  const lost = scheduled.filter(({ missed, last }) => missed !== undefined || last?.problem).length;
  const fold = (folder: string): void =>
    change({
      folded: folded.includes(folder)
        ? folded.filter((one) => one !== folder)
        : [...folded, folder],
    });
  return (
    <nav aria-label={t('projects')} className={dragged ? 'dragging' : undefined}>
      {dragged && (
        <div className="carried" aria-hidden style={{ left: dragged.x + 12, top: dragged.y + 8 }}>
          {dragged.conversation.title}
        </div>
      )}
      <div className="start">
        <div className="brand">
          <img src={logo} alt="" />
          <span>
            <b>Desk</b>terity
            {build !== null && (
              <small>
                {t('testVersion')}{' '}
                {new Date(build).toLocaleTimeString(language, { timeStyle: 'short' })}
              </small>
            )}
          </span>
        </div>
        <div className="actions">
          <button
            // On its own page, the main action is to start the request.
            className={currentId === undefined ? 'button here' : 'button primary'}
            aria-current={currentId === undefined}
            onClick={() => onOpen(null)}
          >
            <Icon name="plus" />
            {t('newConversation')}
          </button>
          {canListen() && (
            <button
              className="button talk"
              aria-pressed={isTalking}
              aria-label={t(isTalking ? 'talkClose' : 'talkOpen')}
              title={t(isTalking ? 'talkClose' : 'talkOpen')}
              onClick={onTalk}
            >
              <Microphone />
            </button>
          )}
        </div>
        <button className="seek" onClick={onSearch}>
          <Icon name="search" />
          {t('search')}
          {!isOnPhone && <Keys id="search" />}
        </button>
      </div>
      <div className="list">
        <header>
          <h2>{t('projects')}</h2>
          {!isOnPhone && (
            <button className="quiet" onClick={onAdd}>
              <Icon name="plus" />
              {t('add')}
            </button>
          )}
        </header>
        <div className="projects">
          {projects.length === 0 && (
            <>
              <p className="hint">{t('noProjects')}</p>
              {!isOnPhone && (
                <button className="button" onClick={onImport}>
                  {t('importTalks')}
                </button>
              )}
            </>
          )}
          {projects.map((project) => {
            const own = conversations.filter((one) => projectOf(one) === project.folder);
            const isOpen = !folded.includes(project.folder);
            const waiting = own.reduce((sum, { pending }) => sum + pending.length, 0);
            return (
              <section
                key={project.folder}
                data-folder={project.folder}
                className={
                  !dragged || projectOf(dragged.conversation) === project.folder
                    ? undefined
                    : dragged.target === project.folder
                      ? 'drop here'
                      : 'drop'
                }
              >
                <header>
                  <button
                    className="fold"
                    // An empty project has nothing to unfold: it opens a new request.
                    aria-expanded={own.length === 0 ? undefined : isOpen}
                    title={project.folder}
                    onClick={() => (own.length === 0 ? onNew : fold)(project.folder)}
                  >
                    <b>{project.name}</b>
                    {!isOpen && own.length > 0 && <small>{own.length}</small>}
                    {!isOpen && waiting > 0 && <span className="badge">{waiting}</span>}
                  </button>
                  {!isOnPhone && (
                    <button
                      className="icon"
                      aria-label={`${t('manage')} ${project.name}`}
                      title={t('manageProject')}
                      onClick={() => onManage(project)}
                    >
                      <Dots />
                    </button>
                  )}
                  <button
                    className="icon"
                    aria-label={`${t('newConversation')}, ${project.name}`}
                    title={t('newInProject')}
                    onClick={() => onNew(project.folder)}
                  >
                    <Icon name="plus" />
                  </button>
                </header>
                {isOpen && own.length > 0 && (
                  <Entries
                    own={own}
                    currentId={currentId}
                    news={news}
                    onOpen={onOpen}
                    onDrag={start}
                    onDelete={onDelete}
                  />
                )}
              </section>
            );
          })}
          {archived > 0 && (
            <button className="quiet archived" onClick={onArchives}>
              {t('archives')} ({archived})
            </button>
          )}
        </div>
      </div>
      <div className="end">
        {films?.work && (
          <button className="button installing" onClick={onSettings}>
            {t('filmsName')}
            <small>{films.work.problem === null ? progress : t('filmsStopped')}</small>
          </button>
        )}
        {/* Nobody needs to see it before the first one. */}
        {scheduled.length > 0 && (
          <button className="quiet" onClick={onScheduled}>
            <Icon name="clock" />
            {t('scheduled')} {lost > 0 && <span className="badge">{lost}</span>}
          </button>
        )}
        {versions && (
          <button
            className="quiet"
            title={`${t('versionsHelp')} (${keysOf('versions').join(' + ')})`}
            onClick={versions.onOpen}
          >
            <Icon name="branch" />
            {t('versions')}
            {versions.changes > 0 && (
              <small title={t('changesWait')}>{formatCount(versions.changes, language)}</small>
            )}
          </button>
        )}
        {terminal && (
          <button
            className="quiet to-terminal"
            title={`${t('terminalHelp')} (${keysOf('terminal').join(' + ')})`}
            aria-pressed={terminal.isOpen}
            onClick={terminal.onToggle}
          >
            <Icon name="terminal" />
            {t('terminal')}
            {terminal.isBusy && (
              <i
                className="runs"
                role="img"
                aria-label={t('terminalRuns')}
                title={t('terminalRuns')}
              />
            )}
          </button>
        )}
        {!isOnPhone && (
          <button className="quiet" onClick={onTools}>
            <Icon name="tools" />
            {t('tools')} {toolProblems > 0 && <span className="badge">{toolProblems}</span>}
          </button>
        )}
        <button className="quiet" onClick={onUsage}>
          <Icon name="usage" />
          {t('usage')}
        </button>
        {!isOnPhone && !isCompact && (
          <button className="quiet" onClick={onArrange}>
            <Icon name="arrange" />
            {t('arrange')}
          </button>
        )}
        <button className="quiet" onClick={onSettings}>
          <Icon name="settings" />
          {t('settings')}
        </button>
      </div>
    </nav>
  );
}
