import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  MAX_WISHES,
  projectOf,
  type ClientMessage,
  type Conversation,
  type Project,
} from '../shared/protocol.ts';
import { LeaveCopy } from './Apart.tsx';
import { fileNameOf, saveText, toMarkdown } from './export.ts';
import { formatPercent } from './i18n.ts';
import { fullnessOf, isBusy } from './model.ts';
import { useOnPhone } from './phone.ts';
import { usePreferences } from './preferences.tsx';
import type { SendMessage } from './server.ts';
import { useSure } from './Sure.tsx';
import { Window } from './Window.tsx';

interface ManageProps {
  title: string;
  name: string;
  onRename: (name: string) => void;
  /** The rest of what is written there. */
  onSave?: () => void;
  onClose: () => void;
  /** The button that removes it, away from the one that saves. */
  remove: ReactNode;
  children: ReactNode;
}

/** The same small window to rename or remove anything. */
function Manage({ title, name, onRename, onSave, onClose, remove, children }: ManageProps) {
  const { t } = usePreferences();
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState(name);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (text.trim() !== name) onRename(text.trim());
    onSave?.();
    dialog.current?.close();
  };

  return (
    <Window ref={dialog} title={title} onClose={onClose}>
      <form className="manage" onSubmit={submit}>
        <label>
          {t('name')}
          <input value={text} maxLength={60} onChange={(event) => setText(event.target.value)} />
        </label>
        {children}
        <div className="actions">
          {remove}
          <span className="end">
            <button type="button" className="button" onClick={() => dialog.current?.close()}>
              {t('cancel')}
            </button>
            <button className="button primary" disabled={!text.trim()}>
              {t('save')}
            </button>
          </span>
        </div>
      </form>
    </Window>
  );
}

interface ProjectProps {
  project: Project;
  send: (message: ClientMessage) => void;
  onClose: () => void;
}

export function ManageProject({ project, send, onClose }: ProjectProps) {
  const { t } = usePreferences();
  const { folder, name, wishes = '' } = project;
  const [text, setText] = useState(wishes);
  const { ask, sure } = useSure();
  return (
    <Manage
      title={t('manageProject')}
      name={name}
      onRename={(next) => send({ type: 'rename-project', folder, name: next })}
      onSave={() => {
        if (text.trim() !== wishes) send({ type: 'project-wishes', folder, wishes: text });
      }}
      onClose={onClose}
      remove={
        <>
          <button
            type="button"
            className="button danger"
            title={t('removeProjectHelp')}
            onClick={() =>
              ask({
                text: t('confirmRemoveProject'),
                yes: t('removeProject'),
                onYes: () => {
                  send({ type: 'remove-project', folder });
                  onClose();
                },
              })
            }
          >
            {t('removeProject')}
          </button>
          {sure}
        </>
      }
    >
      <label>
        {t('projectWishes')}
        <textarea
          rows={4}
          maxLength={MAX_WISHES}
          placeholder={t('projectWishesExample')}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      <div className="beside">
        <p className="hint">
          {t('projectFolder')} {folder}
        </p>
        <button
          type="button"
          className="button"
          onClick={() => send({ type: 'open-folder', folder })}
        >
          {t('openFolder')}
        </button>
      </div>
    </Manage>
  );
}

interface ConversationProps {
  conversation: Conversation;
  projects: Project[];
  send: SendMessage;
  onMove: (conversation: Conversation, folder: string) => void;
  onDelete: (conversation: Conversation) => void;
  onArchive: (conversation: Conversation) => void;
  onClose: () => void;
}

export function ManageConversation({
  conversation,
  projects,
  send,
  onMove,
  onDelete,
  onArchive,
  onClose,
}: ConversationProps) {
  const { language, t } = usePreferences();
  const isOnPhone = useOnPhone();
  const { id: conversationId, title, sessionId, isPinned = false } = conversation;
  const isArchived = conversation.isArchived === true;
  const act = (run: () => void) => (): void => {
    run();
    onClose();
  };
  const fullness = fullnessOf(conversation);
  const isWorking = isBusy(conversation);
  return (
    <Manage
      title={t('manageConversation')}
      name={title}
      onRename={(name) => send({ type: 'rename', conversationId, name })}
      onClose={onClose}
      remove={
        !isOnPhone && (
          <button
            type="button"
            className="button danger"
            title={t('deleteConversationHelp')}
            onClick={() => {
              onClose();
              onDelete(conversation);
            }}
          >
            {t('deleteConversation')}
          </button>
        )
      }
    >
      <label>
        {t('project')}
        <select
          value={projectOf(conversation)}
          title={t('moveHelp')}
          disabled={isWorking}
          onChange={({ target }) => {
            onMove(conversation, target.value);
            onClose();
          }}
        >
          {projects.map(({ folder, name }) => (
            <option key={folder} value={folder}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {!isOnPhone && (
        <LeaveCopy
          conversation={conversation}
          isDisabled={isWorking}
          send={send}
          onDone={onClose}
        />
      )}
      <div className="beside">
        {fullness !== null && (
          <p>
            {t('length')} <b>{formatPercent(fullness, language)}</b>
            <progress max={100} value={fullness} aria-label={t('length')} />
          </p>
        )}
        <button
          type="button"
          className="button"
          title={t('lengthHelp')}
          disabled={isWorking || sessionId === null}
          onClick={() => {
            send({ type: 'compact', conversationId });
            onClose();
          }}
        >
          {t('summarizeNow')}
        </button>
      </div>
      <div className="acts">
        {!isArchived && (
          <button
            type="button"
            className="button"
            onClick={act(() => send({ type: 'place', conversationId, isPinned: !isPinned }))}
          >
            {t(isPinned ? 'unpin' : 'pin')}
          </button>
        )}
        <button
          type="button"
          className="button"
          disabled={isWorking}
          onClick={act(() =>
            isArchived
              ? send({ type: 'place', conversationId, isArchived: false })
              : onArchive(conversation),
          )}
        >
          {t(isArchived ? 'unarchive' : 'archive')}
        </button>
        <button
          type="button"
          className="button"
          title={t('duplicateHelp')}
          onClick={act(() => send({ type: 'duplicate', conversationId }))}
        >
          {t('duplicate')}
        </button>
        <button
          type="button"
          className="button"
          title={t('exportHelp')}
          onClick={act(() => saveText(fileNameOf(title), toMarkdown(conversation, language)))}
        >
          {t('exportTalk')}
        </button>
      </div>
    </Manage>
  );
}
