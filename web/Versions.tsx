import { useEffect, useRef, useState, type ReactNode } from 'react';
import type {
  Conversation,
  FileChange,
  GitAction,
  GitFile,
  GitVersion,
  ServerMessage,
} from '../shared/protocol.ts';
import { Bubble } from './Bubble.tsx';
import { Difference, KIND } from './Changes.tsx';
import { fileName } from './changes.ts';
import { counted, formatWhen } from './i18n.ts';
import { Icon } from './Icon.tsx';
import { useOnPhone } from './phone.ts';
import { usePreferences } from './preferences.tsx';
import type { SendMessage, ServerState } from './server.ts';
import { useSure } from './Sure.tsx';
import { isTaken, newPlace, PROBLEM, readTitle, titleFrom, type Ready } from './versions.ts';
import { Window } from './Window.tsx';

/** An agent, an editor or the terminal may change the files at any moment. */
const LOOK_MS = 4000;
const GET_GIT = 'https://git-scm.com/downloads';

type Rest<Action> = Action extends GitAction ? Omit<Action, 'folder'> : never;
type Act = (action: Rest<GitAction>) => void;
type News<Type extends ServerMessage['type']> = Extract<ServerMessage, { type: Type }>;

/** What the person began to write for each project, while this page is open. */
const texts = new Map<string, string>();

interface Props {
  folder: string;
  name: string;
  news: ServerState['git'];
  /** Where the work of this project was last asked. */
  conversation: Conversation | undefined;
  /** This folder is the copy of that conversation. */
  isCopy: boolean;
  send: SendMessage;
  /** Prepares these words for an agent. */
  onAsk: (text: string) => void;
  onClose: () => void;
}

/** The versions of a project: what changed, what was kept, and where it is sent. */
export function Versions(props: Props) {
  const { folder, name, news, conversation, isCopy, send, onAsk, onClose } = props;
  const { t } = usePreferences();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const look = (): void => {
      if (document.visibilityState === 'visible') send({ type: 'git-look', folder });
    };
    look();
    const timer = setInterval(look, LOOK_MS);
    return () => clearInterval(timer);
  }, [folder]);
  const state = news.seen?.folder === folder ? news.seen.git : null;
  return (
    <Window
      ref={ref}
      className="changes versions"
      title={t('versionsOf').replace('{name}', name)}
      onClose={onClose}
    >
      {state === null ? (
        <p className="hint">{t('oneMoment')}</p>
      ) : state.kind === 'ready' ? (
        <Kept
          key={folder}
          folder={folder}
          name={name}
          state={state}
          news={news}
          conversation={conversation}
          isCopy={isCopy}
          send={send}
          onAsk={(text) => {
            onAsk(text);
            ref.current?.close();
          }}
          onJoined={() => ref.current?.close()}
        />
      ) : (
        <Nothing folder={folder} state={state} send={send} />
      )}
    </Window>
  );
}

type Other = Exclude<News<'git'>['git'], Ready>;

/** Before the first version, or when Git cannot help. */
function Nothing({ folder, state, send }: { folder: string; state: Other; send: SendMessage }) {
  const { t } = usePreferences();
  const isOnPhone = useOnPhone();
  if (state.kind === 'failed') {
    return (
      <div className="no-version">
        <p>{t('gitFailed')}</p>
        <Words text={state.detail} />
      </div>
    );
  }
  const isMissing = state.kind === 'missing';
  return (
    <div className="no-version">
      <p>{t(isMissing ? 'gitMissing' : 'gitNone')}</p>
      {!isOnPhone &&
        (isMissing ? (
          <a className="button primary" href={GET_GIT} target="_blank" rel="noreferrer">
            {t('getGit')}
          </a>
        ) : (
          <button
            type="button"
            className="button primary"
            onClick={() => send({ type: 'git-start', folder })}
          >
            {t('startVersions')}
          </button>
        ))}
    </div>
  );
}

/** What Git wrote, for those who want it. */
function Words({ text }: { text: string }) {
  const { t } = usePreferences();
  if (text === '') return null;
  return (
    <details className="git-words">
      <summary>{t('gitSays')}</summary>
      <pre>{text}</pre>
    </details>
  );
}

interface KeptProps extends Omit<Props, 'onClose'> {
  state: Ready;
  /** The work of the copy goes to its project: the discussion tells the end. */
  onJoined: () => void;
}
type View = 'changes' | 'versions' | 'place' | 'name';

function Kept(props: KeptProps) {
  const { folder, name, state, news, conversation, isCopy, send, onAsk, onJoined } = props;
  const { language, t } = usePreferences();
  const isOnPhone = useOnPhone();
  const waiting = isCopy ? conversation?.apart?.waiting : undefined;
  // The work of a copy may be saved already: its changes would seem to be nothing.
  const isSaved = waiting !== undefined && waiting.files === 0 && waiting.versions > 0;
  const [view, setView] = useState<View>(isSaved ? 'versions' : 'changes');
  const [doing, setDoing] = useState<GitAction['type'] | null>(null);
  const [ended, setEnded] = useState<News<'git-done'> | null>(null);
  /** What the program had told before this window opened is over. */
  const seen = useRef(news.done);
  /** The name of the version that takes everything back, as long as nobody changed it. */
  const returned = useRef('');
  useEffect(() => {
    if (news.done === seen.current || news.done?.folder !== folder) return;
    seen.current = news.done;
    setDoing(null);
    setEnded(news.done);
    if (news.done.problem !== null) return;
    if (news.done.action === 'git-connect' || news.done.action === 'git-name') setView('changes');
    if (news.done.action === 'git-return') {
      texts.set(folder, returned.current);
      setView('changes');
    }
    if (news.done.action === 'git-undo' && news.done.text !== undefined) {
      texts.set(folder, news.done.text);
      setView('changes');
    }
  }, [news.done]);
  const act: Act = (action) => {
    if (!send({ ...action, folder } as GitAction)) return;
    setDoing(action.type);
    setEnded(null);
    if (action.type === 'git-return') {
      const title = versions.find(({ id }) => id === action.version)?.title ?? '';
      returned.current = t('returnTitle').replace('{title}', readTitle(title, language));
    }
    // The person changes their mind: these words are for nothing now.
    if (action.type === 'git-discard' && texts.get(folder) === returned.current)
      texts.delete(folder);
  };

  const { branch, main, remote, files, versions, toSend, toReceive, unfinished } = state;
  const place = remote?.host;
  const isIdle = doing === null;
  const canSend = remote !== null && branch !== null && versions.length > 0;
  /** Only one thing is the next one to do. */
  const isNext = files.length === 0 && toSend > 0 && !isCopy;
  const canJoin = waiting !== undefined && waiting.files + waiting.versions > 0;
  const sides = ended?.action === 'git-join' ? main : `${remote?.name}/${branch}`;
  const askToJoin = (): void =>
    onAsk(
      t(unfinished ? 'askToEnd' : 'askToJoin')
        .replace('{from}', branch ?? '')
        .replace('{to}', sides ?? '')
        .replace('{files}', ended?.files.join(', ') ?? ''),
    );

  return (
    <>
      <div className="git-top">
        {isCopy ? (
          <span className="branch own" title={t('isApart')}>
            <Icon name="copy" />
            <span>{branch}</span>
          </span>
        ) : (
          <Branches state={state} canChange={isIdle && !isOnPhone} act={act} />
        )}
        <div className="segments">
          {(['changes', 'versions'] as const).map((one) => (
            <button
              key={one}
              type="button"
              aria-pressed={view === one}
              onClick={() => {
                setView(one);
                // What went well was read. A problem stays until something else is done.
                if (ended?.problem === null) setEnded(null);
              }}
            >
              {t(one === 'changes' ? 'toKeep' : 'versions')}
              {one === 'changes' && state.total > 0 && ` (${state.total})`}
            </button>
          ))}
        </div>
        <span className="apart" />
        {remote && !isOnPhone && !isCopy && (
          <button
            type="button"
            className="quiet"
            title={t('receiveHelp')}
            disabled={!isIdle || branch === null}
            onClick={() => act({ type: 'git-receive' })}
          >
            <Icon name="receive" />
            {t('receive')}
            {toReceive > 0 && ` (${toReceive})`}
          </button>
        )}
        {canSend && (!isCopy || toSend > 0) && (
          <button
            type="button"
            className={isNext ? 'button primary' : 'button'}
            title={remote.address}
            disabled={!isIdle || toSend === 0}
            onClick={() => act({ type: 'git-send' })}
          >
            <Icon name="send" />
            {place ? t('sendTo').replace('{place}', place) : t('sendVersions')}
            {toSend > 0 && ` (${toSend})`}
          </button>
        )}
        {isCopy && state.proposal && place && (
          <a
            className="button"
            href={state.proposal}
            target="_blank"
            rel="noreferrer"
            title={t('proposeHelp')}
          >
            {t('propose').replace('{place}', place)}
          </a>
        )}
        {canJoin && conversation && (
          <button
            type="button"
            className={files.length === 0 ? 'button primary' : 'button'}
            title={t('addToProjectHelp')}
            disabled={!isIdle}
            onClick={() => {
              if (send({ type: 'copy-join', conversationId: conversation.id })) onJoined();
            }}
          >
            {t('addToProject')}
          </button>
        )}
        {!remote && versions.length > 0 && !isOnPhone && !isCopy && (
          <button type="button" className="button" onClick={() => setView('place')}>
            <Icon name="send" />
            {t('sendTo').replace('{place}', 'GitHub')}
          </button>
        )}
      </div>

      {(doing === 'git-send' || doing === 'git-connect' || doing === 'git-receive') && (
        <p className="git-note" role="status">
          {t(isOnPhone ? 'oneMoment' : 'sending')}
        </p>
      )}
      {ended?.problem && (
        <div className="git-note" role="alert" data-problem>
          <p>
            {PROBLEM[ended.problem][language]}
            {ended.files.length > 0 && <small>{ended.files.slice(0, 8).join(', ')}</small>}
          </p>
          {ended.problem === 'clash' && (
            <button type="button" className="button" onClick={askToJoin}>
              {t('askAnAi')}
            </button>
          )}
          {ended.problem === 'no-place' && !isOnPhone && (
            <button type="button" className="button" onClick={() => setView('place')}>
              {t('changeAddress')}
            </button>
          )}
          <Words text={ended.detail} />
        </div>
      )}
      {ended && ended.problem === null && ended.action in DONE && (
        <p className="git-note" role="status">
          <Icon name="check" />
          {t(DONE[ended.action as keyof typeof DONE])}
        </p>
      )}
      {unfinished && (
        <div className="git-note">
          <p>{t(unfinished === 'join' ? 'unfinishedJoin' : 'unfinishedOther')}</p>
          {(unfinished === 'other' || files.some(({ isClash }) => isClash)) && (
            <button type="button" className="button" onClick={askToJoin}>
              {t('askAnAi')}
            </button>
          )}
        </div>
      )}
      {state.canBringBack && !isOnPhone && (
        <div className="git-note">
          <p>{t('putAside')}</p>
          <button
            type="button"
            className="button"
            disabled={!isIdle}
            onClick={() => act({ type: 'git-bring-back' })}
          >
            {t('bringBack')}
          </button>
        </div>
      )}

      {view === 'changes' && (
        <Changed
          folder={folder}
          state={state}
          news={news}
          suggestion={conversation ? titleFrom(conversation.messages) : ''}
          isIdle={isIdle}
          ended={ended}
          act={act}
          send={send}
          onName={() => setView('name')}
          conversation={conversation}
        />
      )}
      {view === 'versions' && (
        <Past folder={folder} state={state} news={news} isIdle={isIdle} act={act} send={send} />
      )}
      {view === 'place' && (
        <Place name={name} address={remote?.address ?? ''} isIdle={isIdle} act={act} />
      )}
      {view === 'name' && <Name author={state.author} isIdle={isIdle} act={act} />}
    </>
  );
}

/** What deserves a word once it is done. The rest is seen at once. */
const DONE = {
  'git-save': 'versionKept',
  'git-send': 'versionsSent',
  'git-connect': 'versionsSent',
  'git-receive': 'versionsReceived',
  'git-join': 'branchJoined',
} as const;

interface BranchesProps {
  state: Ready;
  canChange: boolean;
  act: Act;
}

function Branches({ state, canChange, act }: BranchesProps) {
  const { t } = usePreferences();
  const [near, setNear] = useState<Element | null>(null);
  const { branch, branches, main, proposal, remote, unfinished } = state;
  const label = branch ?? t('noBranch');
  const close = (): void => setNear(null);
  const go = (action: Rest<GitAction>): void => {
    close();
    act(action);
  };
  return (
    <>
      <button
        type="button"
        className="button branch"
        title={t('branchHelp')}
        disabled={!canChange || unfinished !== null}
        aria-haspopup="dialog"
        onClick={({ currentTarget }) => setNear(near ? null : currentTarget)}
      >
        <Icon name="branch" />
        <span>{label}</span>
        <Icon name="down" />
      </button>
      {near && (
        <Bubble near={near} label={t('branch')} className="branches" onClose={close}>
          <ul>
            {branches.map((one) => (
              <li key={one}>
                <button
                  type="button"
                  aria-current={one === branch || undefined}
                  onClick={() =>
                    one === branch ? close() : go({ type: 'git-branch', name: one, isNew: false })
                  }
                >
                  {one}
                </button>
              </li>
            ))}
          </ul>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const name = String(new FormData(event.currentTarget).get('name')).trim();
              if (name) go({ type: 'git-branch', name, isNew: true });
            }}
          >
            <input
              name="name"
              placeholder={t('newBranch')}
              aria-label={t('newBranch')}
              maxLength={200}
              autoComplete="off"
              spellCheck={false}
            />
            <button className="button">{t('create')}</button>
          </form>
          {branch !== null && main !== null && branch !== main && (
            <div className="actions">
              <button
                type="button"
                className="button"
                title={t('joinHelp').replace('{name}', main)}
                onClick={() => go({ type: 'git-join' })}
              >
                {t('joinInto').replace('{name}', main)}
              </button>
              {proposal && remote?.host && (
                <a
                  className="button"
                  href={proposal}
                  target="_blank"
                  rel="noreferrer"
                  title={t('proposeHelp')}
                  onClick={close}
                >
                  {t('propose').replace('{place}', remote.host)}
                </a>
              )}
            </div>
          )}
        </Bubble>
      )}
    </>
  );
}

interface ChangedProps {
  folder: string;
  state: Ready;
  news: ServerState['git'];
  suggestion: string;
  isIdle: boolean;
  ended: News<'git-done'> | null;
  act: Act;
  send: SendMessage;
  onName: () => void;
  conversation: Conversation | undefined;
}

/** What is not in a version yet. */
function Changed(props: ChangedProps) {
  const { folder, state, news, suggestion, isIdle, ended, act, send, onName, conversation } = props;
  const { language, t } = usePreferences();
  const isOnPhone = useOnPhone();
  const { ask, sure } = useSure();
  const [chosen, setChosen] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [shown, setShown] = useState<string | null>(null);
  const [text, setText] = useState(() => texts.get(folder) ?? suggestion);
  const [isWriting, setIsWriting] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  const { files, unfinished, joinText } = state;
  const write = (next: string): void => {
    texts.set(folder, next);
    setText(next);
  };

  const heard = useRef(news.text);
  useEffect(() => {
    if (news.text === heard.current || news.text?.folder !== folder) return;
    heard.current = news.text;
    setIsWriting(false);
    setHasFailed(news.text.text === null);
    if (news.text.text !== null) write(news.text.text);
  }, [news.text]);
  // The next version has other words.
  useEffect(() => {
    if (ended?.problem !== null || ended.action !== 'git-save') return;
    write('');
    setChosen(new Map());
  }, [ended]);
  useEffect(() => {
    if (unfinished === 'join' && joinText && !texts.get(folder)) setText(joinText);
  }, [unfinished, joinText]);

  const taken = files.filter((file) => isTaken(file, chosen));
  const paths = taken.map(({ path }) => path);
  const file = files.find(({ path }) => path === shown) ?? taken[0] ?? files[0];
  const all = useRef<HTMLInputElement>(null);
  const isPartly = taken.length > 0 && taken.length < files.length;
  useEffect(() => {
    if (all.current) all.current.indeterminate = isPartly;
  }, [isPartly]);
  if (!file) return <p className="git-empty">{t('nothingToKeep')}</p>;

  const canSave =
    isIdle &&
    text.trim() !== '' &&
    unfinished !== 'other' &&
    (paths.length > 0 || unfinished === 'join') &&
    !(unfinished === 'join' && files.some(({ isClash }) => isClash));
  return (
    <>
      <div className="changes-files">
        <div className="git-list">
          <header>
            <label>
              <input
                ref={all}
                type="checkbox"
                checked={taken.length === files.length}
                onChange={() => {
                  const isOn = !isPartly && taken.length === 0;
                  // The keys are never taken with the rest: each one is a choice of its own.
                  setChosen(new Map(files.map((one) => [one.path, isOn && !one.isSecret])));
                }}
              />
              {counted('chosenFiles', taken.length, language)}
            </label>
            {!isOnPhone && state.versions.length > 0 && !unfinished && (
              <button
                type="button"
                className="quiet"
                aria-label={t('putBackChosen')}
                title={t('putBackChosen')}
                disabled={!isIdle || paths.length === 0}
                onClick={() =>
                  ask({
                    text: counted('putBackSure', paths.length, language),
                    yes: t('putBack'),
                    onYes: () => act({ type: 'git-discard', paths }),
                  })
                }
              >
                <Icon name="back" />
              </button>
            )}
          </header>
          <ul>
            {files.map((one) => (
              <Line
                key={one.path}
                file={one}
                isTaken={isTaken(one, chosen)}
                isShown={one === file}
                onTake={(isOn) => setChosen(new Map([...chosen, [one.path, isOn]]))}
                onShow={(button) => {
                  setShown(one.path);
                  bringIn(button);
                }}
              />
            ))}
          </ul>
          {state.total > files.length && (
            <p className="hint">{t('moreFiles').replace('{count}', String(files.length))}</p>
          )}
        </div>
        <section aria-label={file.path}>
          <header>
            <span>{file.path}</span>
            {!isOnPhone && (
              <>
                {conversation && file.kind !== 'removed' && (
                  <button
                    type="button"
                    className="quiet"
                    title={t('openFileHelp')}
                    onClick={() =>
                      send({
                        type: 'open-file',
                        conversationId: conversation.id,
                        path: file.path,
                      })
                    }
                  >
                    {t('openFile')}
                  </button>
                )}
                {file.isUnknown && (
                  <button
                    type="button"
                    className="quiet"
                    title={t('leaveOutHelp')}
                    disabled={!isIdle}
                    onClick={() => act({ type: 'git-ignore', path: file.path })}
                  >
                    {t('leaveOut')}
                  </button>
                )}
                {state.versions.length > 0 && !unfinished && (
                  <button
                    type="button"
                    className="quiet"
                    title={t(file.kind === 'added' ? 'putBackNew' : 'putBackHelp')}
                    disabled={!isIdle}
                    onClick={() => act({ type: 'git-discard', paths: [file.path] })}
                  >
                    {t('putBack')}
                  </button>
                )}
              </>
            )}
          </header>
          {file.isSecret && <p className="hint">{t('maySecretHelp')}</p>}
          <Lines
            folder={folder}
            path={file.path}
            version={null}
            news={news}
            send={send}
            of={state}
          />
        </section>
      </div>
      <form
        className="git-save"
        onSubmit={(event) => {
          event.preventDefault();
          if (canSave) act({ type: 'git-save', paths, text });
        }}
      >
        <div>
          <textarea
            rows={2}
            value={text}
            maxLength={5000}
            aria-label={t('keepLabel')}
            placeholder={t('keepExample')}
            onChange={({ target }) => write(target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return;
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }}
          />
          <p>
            <button
              type="button"
              className="quiet"
              title={t('writeWithAiHelp')}
              disabled={isWriting || paths.length === 0}
              onClick={() => {
                setHasFailed(false);
                setIsWriting(send({ type: 'git-suggest', folder, paths, language }));
              }}
            >
              <Icon name="manage" />
              {t(isWriting ? 'aiWrites' : 'writeWithAi')}
            </button>
            {!state.author && !isOnPhone && (
              <button type="button" className="quiet" onClick={onName}>
                {t('signVersions')}
              </button>
            )}
            {hasFailed && <span role="alert">{t('aiWroteNothing')}</span>}
          </p>
        </div>
        <button
          className="button primary"
          title={text.trim() === '' ? t('keepFirst') : undefined}
          disabled={!canSave}
        >
          {t('keepVersion')}
        </button>
      </form>
      {sure}
    </>
  );
}

interface LineProps {
  file: GitFile;
  isTaken: boolean;
  isShown: boolean;
  onTake: (isOn: boolean) => void;
  onShow: (button: HTMLElement) => void;
}

/** On a small screen, what was chosen in a list opens further down. */
const bringIn = (button: HTMLElement): void => {
  const files = button.closest('.changes-files');
  requestAnimationFrame(() =>
    files?.querySelector('section')?.scrollIntoView({ block: 'nearest' }),
  );
};

function Line({ file, isTaken: isOn, isShown, onTake, onShow }: LineProps) {
  const { t } = usePreferences();
  const { path, kind, added, removed, isClash, isSecret } = file;
  return (
    <li>
      <input
        type="checkbox"
        checked={isOn}
        disabled={isClash}
        aria-label={`${t('take')} ${path}`}
        onChange={({ target }) => onTake(target.checked)}
      />
      <button
        type="button"
        aria-current={isShown || undefined}
        title={path}
        onClick={({ currentTarget }) => onShow(currentTarget)}
      >
        <b>
          {fileName(path)} <i>{path.split('/').slice(0, -1).join('/')}</i>
        </b>
        <small>
          {isClash ? (
            <strong>{t('clashing')}</strong>
          ) : isSecret ? (
            <strong>{t('maySecret')}</strong>
          ) : (
            <span>{t(KIND[kind])}</span>
          )}
          {added > 0 && <ins>+{added}</ins>}
          {removed > 0 && <del>−{removed}</del>}
        </small>
      </button>
    </li>
  );
}

interface LinesProps {
  folder: string;
  path: string;
  version: string | null;
  news: ServerState['git'];
  send: SendMessage;
  /** When it changes, the file may have changed too. */
  of?: Ready;
}

/** One file, line by line. What is known stays in view until the rest comes. */
function Lines({ folder, path, version, news, send, of }: LinesProps): ReactNode {
  const { t } = usePreferences();
  useEffect(() => {
    send({ type: 'git-file', folder, path, version });
  }, [folder, path, version, of]);
  const known = news.file;
  const isIt = known?.folder === folder && known.path === path && known.version === version;
  if (!isIt) return <p className="hint">{t('oneMoment')}</p>;
  return known.file ? <Difference file={known.file} /> : <p className="hint">{t('changesLost')}</p>;
}

interface PastProps {
  folder: string;
  state: Ready;
  news: ServerState['git'];
  isIdle: boolean;
  act: Act;
  send: SendMessage;
}

/** What was kept until now. */
function Past({ folder, state, news, isIdle, act, send }: PastProps) {
  const { language, t } = usePreferences();
  const [chosen, setChosen] = useState<string | null>(null);
  const { versions, remote } = state;
  const version = versions.find(({ id }) => id === chosen) ?? versions[0];
  const now = Date.now();
  if (!version) return <p className="git-empty">{t('noVersion')}</p>;
  return (
    <div className="changes-files">
      <div className="git-list">
        <ul>
          {versions.map(({ id, title, author, at, isSent }) => (
            <li key={id}>
              <button
                type="button"
                aria-current={id === version.id || undefined}
                title={title}
                onClick={({ currentTarget }) => {
                  setChosen(id);
                  bringIn(currentTarget);
                }}
              >
                <b>{readTitle(title, language)}</b>
                <small>
                  <span>
                    {author}, {formatWhen(at, now, language)}
                  </span>
                  {remote && !isSent && <em>{t('notSent')}</em>}
                </small>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <One
        key={version.id}
        folder={folder}
        version={version}
        isLast={version === versions[0]}
        canChange={isIdle && !state.unfinished}
        news={news}
        act={act}
        send={send}
      />
    </div>
  );
}

interface OneProps {
  folder: string;
  version: GitVersion;
  isLast: boolean;
  canChange: boolean;
  news: ServerState['git'];
  act: Act;
  send: SendMessage;
}

function One({ folder, version, isLast, canChange, news, act, send }: OneProps) {
  const { expert, language, t } = usePreferences();
  const isOnPhone = useOnPhone();
  const [open, setOpen] = useState<string | null>(null);
  const { id, text, isSent, isJoin } = version;
  const title = readTitle(version.title, language);
  useEffect(() => {
    send({ type: 'git-version', folder, version: id });
  }, [folder, id]);
  const known = news.version;
  const files: FileChange[] | null | undefined =
    known?.folder === folder && known.version === id ? known.files : undefined;
  return (
    <section className="git-one" aria-label={title}>
      <header>
        <div>
          <b>{title}</b>
          {expert && <code>{id.slice(0, 8)}</code>}
        </div>
        {!isOnPhone && isLast && !isSent && !isJoin && (
          <button
            type="button"
            className="quiet"
            title={t('undoVersionHelp')}
            disabled={!canChange}
            onClick={() => act({ type: 'git-undo', version: id })}
          >
            {t('undoVersion')}
          </button>
        )}
        {!isOnPhone && !isLast && (
          <button
            type="button"
            className="button"
            title={t('returnToHelp')}
            disabled={!canChange}
            onClick={() => act({ type: 'git-return', version: id })}
          >
            <Icon name="back" />
            {t('returnTo')}
          </button>
        )}
      </header>
      <div>
        {text !== '' && <p className="git-text">{text}</p>}
        {files === undefined && <p className="hint">{t('oneMoment')}</p>}
        {files?.map(({ path, kind }) => {
          const isOpen = path === open;
          return (
            <div key={path} className="git-file">
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setOpen(isOpen ? null : path)}
              >
                <Icon name={isOpen ? 'down' : 'right'} />
                <span>{path}</span>
                <small>{t(KIND[kind])}</small>
              </button>
              {isOpen && <Lines folder={folder} path={path} version={id} news={news} send={send} />}
            </div>
          );
        })}
      </div>
    </section>
  );
}

interface PlaceProps {
  name: string;
  address: string;
  isIdle: boolean;
  act: Act;
}

/** Where the versions go: the person makes the place, and gives its address. */
function Place({ name, address, isIdle, act }: PlaceProps) {
  const { t } = usePreferences();
  return (
    <form
      className="git-form"
      onSubmit={(event) => {
        event.preventDefault();
        const given = String(new FormData(event.currentTarget).get('address')).trim();
        if (given) act({ type: 'git-connect', address: given });
      }}
    >
      <ol>
        <li>
          <p>{t('placeMake')}</p>
          <a className="button" href={newPlace(name)} target="_blank" rel="noreferrer">
            {t('placeOpen')}
          </a>
        </li>
        <li>
          <label>
            {t('placeAddress')}
            <input
              name="address"
              defaultValue={address}
              placeholder="https://github.com/…"
              maxLength={500}
              autoComplete="off"
              spellCheck={false}
              required
            />
          </label>
        </li>
      </ol>
      <button className="button primary" disabled={!isIdle}>
        {t('sendVersions')}
      </button>
    </form>
  );
}

/** Who signs the versions. */
function Name({ author, isIdle, act }: { author: Ready['author']; isIdle: boolean; act: Act }) {
  const { t } = usePreferences();
  return (
    <form
      className="git-form"
      onSubmit={(event) => {
        event.preventDefault();
        const given = new FormData(event.currentTarget);
        const [name = '', email = ''] = ['name', 'email'].map((one) =>
          String(given.get(one)).trim(),
        );
        if (name) act({ type: 'git-name', name, email });
      }}
    >
      <label>
        {t('signName')}
        <input name="name" defaultValue={author?.name ?? ''} maxLength={100} required />
      </label>
      <label>
        {t('signEmail')}
        <input name="email" type="email" defaultValue={author?.email ?? ''} maxLength={200} />
      </label>
      <p className="hint">{t('signHelp')}</p>
      <button className="button primary" disabled={!isIdle}>
        {t('save')}
      </button>
    </form>
  );
}
