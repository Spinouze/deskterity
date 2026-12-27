import { useEffect, useRef, useState } from 'react';
import type {
  ChatMessage,
  Conversation,
  FileChange,
  FileDiff,
  ServerMessage,
} from '../shared/protocol.ts';
import { fileName, laterChanges } from './changes.ts';
import { counted } from './i18n.ts';
import { Icon } from './Icon.tsx';
import { useOnPhone } from './phone.ts';
import { usePreferences } from './preferences.tsx';
import type { SendMessage } from './server.ts';
import { Window } from './Window.tsx';

export const KIND = { added: 'fileAdded', changed: 'fileChanged', removed: 'fileRemoved' } as const;
/** The names that fit beside the button. */
const NAMED = 3;

interface NoteProps {
  request: ChatMessage;
  changes: FileChange[];
  onOpen: (messageId: string) => void;
}

/** Under an answer: the files that are not the same any more. */
export function ChangesNote({ request, changes, onOpen }: NoteProps) {
  const { language, t } = usePreferences();
  const names = changes.slice(0, NAMED).map(({ path }) => fileName(path));
  return (
    <p className="changes-note" data-undone={request.undoneBy !== undefined || undefined}>
      <button type="button" className="button" onClick={() => onOpen(request.id)}>
        <Icon name="file" />
        {counted('changedFiles', changes.length, language)}
      </button>
      <span>
        {request.undoneBy === undefined
          ? `${names.join(', ')}${changes.length > NAMED ? '…' : ''}`
          : t('wentBack')}
      </span>
    </p>
  );
}

export function Difference({ file }: { file: FileDiff }) {
  const { t } = usePreferences();
  if (!file.isText) return <p className="hint">{t('notText')}</p>;
  if (file.lines.length === 0)
    return <p className="hint">{t(file.kind === 'changed' ? 'onlyEnds' : 'emptyFile')}</p>;
  return (
    <ol className="difference">
      {file.lines.map(({ mark, text, old, new: now }, index) => {
        const isCut = old === undefined && now === undefined;
        return (
          <li key={index} data-mark={isCut ? 'cut' : mark}>
            <i aria-hidden="true">{old}</i>
            <i aria-hidden="true">{now}</i>
            <b>{isCut || mark === ' ' ? '' : mark}</b>
            <code>{text || ' '}</code>
          </li>
        );
      })}
    </ol>
  );
}

interface WindowProps {
  conversation: Conversation;
  messageId: string;
  /** What the program last told, maybe about another request. */
  review: Extract<ServerMessage, { type: 'changes' }> | null;
  /** An agent works in this project: nothing can be put back now. */
  isBusy: boolean;
  send: SendMessage;
  onClose: () => void;
}

/** Every file that a request changed, line by line, and the way back. */
export function ChangesWindow(props: WindowProps) {
  const { conversation, messageId, review, isBusy, send, onClose } = props;
  const { language, t } = usePreferences();
  const isOnPhone = useOnPhone();
  const ref = useRef<HTMLDialogElement>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const conversationId = conversation.id;
  useEffect(() => {
    send({ type: 'changes', conversationId, messageId });
  }, [conversationId, messageId]);

  const isKnown = review?.conversationId === conversationId && review.messageId === messageId;
  const files = isKnown ? review.files : undefined;
  const file = files?.find(({ path }) => path === chosen) ?? files?.[0];
  const { undoneBy } = conversation.messages.find(({ id }) => id === messageId) ?? {};
  const act = (message: Parameters<SendMessage>[0]): void => {
    if (send(message)) ref.current?.close();
  };

  return (
    <Window ref={ref} className="changes" title={t('changesTitle')} onClose={onClose}>
      {files === undefined && <p className="hint">{t('oneMoment')}</p>}
      {files === null && <p className="hint">{t('changesLost')}</p>}
      {files && file && (
        <>
          <div className="changes-files">
            <ul>
              {files.map(({ path, kind, added, removed, isText }) => (
                <li key={path}>
                  <button
                    type="button"
                    aria-current={path === file.path || undefined}
                    title={path}
                    onClick={() => setChosen(path)}
                  >
                    <b>{fileName(path)}</b>
                    <small>
                      <span>{t(KIND[kind])}</span>
                      {isText && added > 0 && <ins>+{added}</ins>}
                      {isText && removed > 0 && <del>−{removed}</del>}
                    </small>
                  </button>
                </li>
              ))}
            </ul>
            <section aria-label={file.path}>
              <header>
                <span>{file.path}</span>
                {file.kind !== 'removed' && !isOnPhone && (
                  <button
                    type="button"
                    className="quiet"
                    title={t('openFileHelp')}
                    onClick={() => send({ type: 'open-file', conversationId, path: file.path })}
                  >
                    {t('openFile')}
                  </button>
                )}
                {undoneBy === undefined && file.canRestore && files.length > 1 && (
                  <button
                    type="button"
                    className="quiet"
                    disabled={isBusy}
                    onClick={() =>
                      act({ type: 'undo', conversationId, messageId, files: [file.path] })
                    }
                  >
                    {t('goBackOne')}
                  </button>
                )}
              </header>
              {!file.canRestore && <p className="hint">{t('cannotGoBack')}</p>}
              <Difference file={file} />
            </section>
          </div>
          <footer>
            {undoneBy === undefined ? (
              <>
                <button
                  type="button"
                  className="button"
                  disabled={isBusy || !files.some(({ canRestore }) => canRestore)}
                  onClick={() => act({ type: 'undo', conversationId, messageId })}
                >
                  <Icon name="back" />
                  {t('goBack')}
                </button>
                <p className="hint">
                  {isBusy
                    ? t('goBackWait')
                    : `${counted('goBackHelp', files.length, language)}${
                        laterChanges(conversation.messages, messageId) ? ` ${t('goBackLater')}` : ''
                      }`}
                </p>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="button"
                  disabled={isBusy}
                  onClick={() => act({ type: 'redo', conversationId, messageId: undoneBy })}
                >
                  {t('bringBack')}
                </button>
                <p className="hint">{t(isBusy ? 'goBackWait' : 'wentBack')}</p>
              </>
            )}
          </footer>
        </>
      )}
    </Window>
  );
}
