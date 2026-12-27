import { useEffect, useState, type ReactNode } from 'react';
import { projectOf, type Conversation } from '../shared/protocol.ts';
import { counted, quote } from './i18n.ts';
import { isBusy } from './model.ts';
import { usePreferences } from './preferences.tsx';
import type { SendMessage, ServerState } from './server.ts';
import type { useSure } from './Sure.tsx';

/** What only its copy has. */
const holdsWork = (conversation: Conversation | undefined): boolean => {
  const { files = 0, versions = 0 } = conversation?.apart?.waiting ?? {};
  return files + versions > 0;
};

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

interface RegretsOptions {
  state: ServerState;
  send: SendMessage;
  current: Conversation | undefined;
  ask: ReturnType<typeof useSure>['ask'];
  /** The conversation that was shown is no longer in the list. */
  onGone: () => void;
}

interface Regrets {
  move: (conversation: Conversation, to: string) => void;
  archive: (conversation: Conversation) => void;
  remove: (conversation: Conversation) => void;
  notices: ReactNode;
}

/** Moves, puts away and deletes conversations, and lets the person take it back for a moment. */
export function useRegrets({ state, send, current, ask, onGone }: RegretsOptions): Regrets {
  const { language, t } = usePreferences();
  const [moved, setMoved] = useState<Move | null>(null);
  const [filed, setFiled] = useState<Pick<Conversation, 'id' | 'title'> | null>(null);
  const [deleted, setDeleted] = useState<Conversation[]>([]);
  const [seenReturn, setSeenReturn] = useState<ServerState['undone']>(null);
  const back = state.undone?.conversationId === current?.id ? state.undone : null;
  const nameOf = (one: string): string =>
    state.projects.find(({ folder }) => folder === one)?.name ?? one;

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
    if (id === current?.id) onGone();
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

  const notices = (
    <>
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
          {quote(moved.title, language)} {t('movedTo')} <b>{nameOf(moved.to)}</b>. {t('movedFiles')}{' '}
          <b>{nameOf(moved.from)}</b>.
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
            for (const { id } of deleted) send({ type: 'restore', conversationId: id });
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
    </>
  );
  return { move, archive, remove, notices };
}
