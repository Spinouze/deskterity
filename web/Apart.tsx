import { useEffect, useRef, useState } from 'react';
import type { Conversation, CopyCheck, GitProblem } from '../shared/protocol.ts';
import { counted, type Bilingual, type Language } from './i18n.ts';
import { Icon } from './Icon.tsx';
import { useOnPhone } from './phone.ts';
import { usePreferences } from './preferences.tsx';
import type { SendMessage, ServerState } from './server.ts';
import { useSure } from './Sure.tsx';
import { PROBLEM } from './versions.ts';

/** What only a copy can meet. The rest is told as for any version. */
const OWN: Partial<Record<GitProblem, Bilingual>> = {
  unsaved: {
    fr: 'Ces fichiers ont aussi changé dans le projet, sans être enregistrés. Enregistre-les d’abord.',
    en: 'These files also changed in the project, and are not saved. Save them first.',
  },
  'in-the-way': {
    fr: 'Ces fichiers existent déjà dans le projet, sans être enregistrés. Enregistre-les d’abord.',
    en: 'These files are already in the project, and are not saved. Save them first.',
  },
  clash: {
    fr: 'La copie et le projet ont changé les mêmes lignes. Le projet n’a pas bougé.',
    en: 'The copy and the project changed the same lines. The project did not move.',
  },
};
const MAX_NAMED = 6;

/** "3 files changed, 1 version". */
export function describeWaiting({ apart }: Conversation, language: Language): string {
  const { files = 0, versions = 0 } = apart?.waiting ?? {};
  return [
    files > 0 && counted('changedFiles', files, language),
    versions > 0 && counted('copyVersions', versions, language),
  ]
    .filter(Boolean)
    .join(', ');
}

interface Props {
  conversation: Conversation;
  joined: ServerState['joined'];
  send: SendMessage;
  /** Opens the versions of this folder. */
  onVersions: (folder: string) => void;
  /** Prepares these words for the agent. */
  onAsk: (text: string) => void;
}

/** The work of a copy waits for the person: without them, the project never has it. */
export function Apart({ conversation, joined, send, onVersions, onAsk }: Props) {
  const { language, t } = usePreferences();
  const isOnPhone = useOnPhone();
  const [isAdding, setIsAdding] = useState(false);
  const [ended, setEnded] = useState<ServerState['joined']>(null);
  /** What was told before this conversation was opened is over. */
  const seen = useRef(joined);
  const { id, apart, folder } = conversation;
  useEffect(() => {
    if (joined === seen.current || joined?.conversationId !== id) return;
    seen.current = joined;
    setIsAdding(false);
    setEnded(joined);
  }, [joined]);
  if (!apart) return null;
  const what = describeWaiting(conversation, language);
  const problem = ended?.problem ?? null;
  const isAdded = ended !== null && problem === null && what === '';
  if (what === '' && !isAdded) return null;
  /** The project itself must be put in order first. */
  const isProjectFirst =
    problem === 'unsaved' || problem === 'in-the-way' || problem === 'no-branch';
  const names = ended?.files.slice(0, MAX_NAMED).join(', ') ?? '';
  const askToJoin = (): void =>
    onAsk(
      t('askToJoinCopy')
        .replace('{to}', ended?.into ?? 'main')
        .replace('{files}', ended?.files.join(', ') ?? ''),
    );
  return (
    <div className="asleep apart-work" role="status">
      <p>
        <b>
          <Icon name={isAdded ? 'check' : 'copy'} />
          {t(isAdded ? 'copyAdded' : 'copyWaits')}
        </b>
        {what !== '' && <small>{what}</small>}
        {isAdded && names !== '' && (
          <small>
            {t('copyLeftOut')} {names}
          </small>
        )}
      </p>
      {isAdded ? (
        !isOnPhone && (
          <button
            type="button"
            className="button"
            title={t('leaveCopyHelp')}
            onClick={() => send({ type: 'copy-leave', conversationId: id, keeps: true })}
          >
            {t('leaveCopy')}
          </button>
        )
      ) : (
        <>
          <button type="button" className="button" onClick={() => onVersions(folder)}>
            {t('keyReview')}
          </button>
          <button
            type="button"
            className={problem === 'clash' || isProjectFirst ? 'button' : 'button primary'}
            title={t('addToProjectHelp')}
            disabled={isAdding}
            onClick={() => {
              setEnded(null);
              setIsAdding(send({ type: 'copy-join', conversationId: id }));
            }}
          >
            {t(isAdding ? 'oneMoment' : 'addToProject')}
          </button>
        </>
      )}
      {problem && (
        <div className="trouble" role="alert">
          <p>
            {(OWN[problem] ?? PROBLEM[problem])[language]}
            {names !== '' && <small>{names}</small>}
          </p>
          {problem === 'clash' && (
            <button type="button" className="button primary" onClick={askToJoin}>
              {t('askTheAgent')}
            </button>
          )}
          {isProjectFirst && (
            <button
              type="button"
              className="button primary"
              onClick={() => onVersions(apart.project)}
            >
              {t('projectVersions')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

interface LeaveProps {
  conversation: Conversation;
  isDisabled: boolean;
  send: SendMessage;
  onDone: () => void;
}

/** The end of a copy, from the window of its conversation. */
export function LeaveCopy({ conversation, isDisabled, send, onDone }: LeaveProps) {
  const { language, t } = usePreferences();
  const { ask, sure } = useSure();
  const { id: conversationId, apart, folder } = conversation;
  if (!apart) return null;
  const what = describeWaiting(conversation, language);
  const leave = (keeps: boolean): void => {
    if (send({ type: 'copy-leave', conversationId, keeps })) onDone();
  };
  return (
    <div className="copy-end">
      <p>
        <Icon name="copy" />
        {t('isApart')}
        {what !== '' && <small>{t('copyNotAdded').replace('{what}', what)}</small>}
      </p>
      <div className="acts">
        <button
          type="button"
          className="button"
          onClick={() => send({ type: 'open-folder', folder })}
        >
          {t('openFolder')}
        </button>
        <button
          type="button"
          className="button"
          title={
            what === '' ? t('leaveCopyHelp') : t('leaveCopyKeeps').replace('{branch}', apart.branch)
          }
          disabled={isDisabled}
          onClick={() => leave(true)}
        >
          {t('leaveCopy')}
        </button>
        {what !== '' && (
          <button
            type="button"
            className="button danger"
            disabled={isDisabled}
            onClick={() =>
              ask({
                text: t('dropCopySure').replace('{what}', what),
                yes: t('dropCopy'),
                onYes: () => leave(false),
              })
            }
          >
            {t('dropCopy')}
          </button>
        )}
      </div>
      {sure}
    </div>
  );
}

interface WhereProps {
  isApart: boolean;
  onChange: (isApart: boolean) => void;
}

export function WhereSelect({ isApart, onChange }: WhereProps) {
  const { t } = usePreferences();
  return (
    <label title={t('whereHelp')}>
      <small>{t('where')}</small>
      <select
        value={isApart ? 'copy' : 'project'}
        onChange={({ target }) => onChange(target.value === 'copy')}
      >
        <option value="project">{t('inProject')}</option>
        <option value="copy">{t('inCopy')}</option>
      </select>
    </label>
  );
}

interface NoteProps {
  isApart: boolean;
  /** An agent works in the project itself. */
  isBusyThere: boolean;
  check: CopyCheck | null;
  isCopying: boolean;
  onVersions: () => void;
}

/** What the person should know of the place that is chosen. Most of the time, nothing. */
export function WhereNote({ isApart, isBusyThere, check, isCopying, onVersions }: NoteProps) {
  const { language, t } = usePreferences();
  if (isCopying) {
    return (
      <p className="where-note" role="status">
        {t('copying')}
      </p>
    );
  }
  const unsaved = check?.kind === 'ready' ? check.unsaved : 0;
  const words = !isApart
    ? isBusyThere && t('busyThere')
    : check?.kind === 'no-git'
      ? t('copyNoGit')
      : check?.kind === 'no-versions'
        ? t('copyNoVersions')
        : [isBusyThere && t('copyBusy'), unsaved > 0 && counted('copyUnsaved', unsaved, language)]
            .filter(Boolean)
            .join(' ');
  if (!words) return null;
  return (
    <p className="where-note" role="status">
      {words}
      {isApart && (check?.kind === 'no-versions' || unsaved > 0) && (
        <button type="button" className="quiet" onClick={onVersions}>
          {t('projectVersions')}
        </button>
      )}
    </p>
  );
}
