import { useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { imageType } from '../shared/media.ts';
import { MAX_ATTACHMENTS, type Attachment } from '../shared/protocol.ts';
import { useEnlarged } from './Enlarged.tsx';
import { Icon } from './Icon.tsx';
import { usePreferences } from './preferences.tsx';

type Problem = 'attachTooMany' | 'attachTooBig' | 'attachFailed';

interface AttachOptions {
  files: Attachment[];
  setFiles: (next: (files: Attachment[]) => Attachment[]) => void;
}

/** An image of the clipboard has no name of its own. */
const nameOf = (file: File, now: Date): string => {
  if (file.name && !/^image\.\w+$/.test(file.name)) return file.name;
  const time = now.toTimeString().slice(0, 8).replaceAll(':', '-');
  return `image-${time}.${file.type.split('/')[1] ?? 'png'}`;
};

export async function upload(file: File): Promise<Attachment> {
  const response = await fetch('/files', {
    method: 'POST',
    headers: { 'X-Name': encodeURIComponent(nameOf(file, new Date())) },
    body: file,
  });
  if (!response.ok) throw new Error(String(response.status));
  return (await response.json()) as Attachment;
}

const LONG_TEXT = 6000;

const hasFiles = (event: DragEvent): boolean => event.dataTransfer.types.includes('Files');

/** Files join a message in three ways: with the button, pasted, or dropped on the page. */
export function useAttach({ files, setFiles }: AttachOptions) {
  const { t } = usePreferences();
  const [sending, setSending] = useState(0);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [isOver, setIsOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const add = async (list: File[]): Promise<void> => {
    const room = MAX_ATTACHMENTS - files.length;
    setProblem(list.length > room ? 'attachTooMany' : null);
    const wanted = list.slice(0, room);
    setSending((count) => count + wanted.length);
    for (const file of wanted) {
      try {
        const kept = await upload(file);
        setFiles((known) => [...known, kept]);
      } catch (error) {
        const isTooBig = error instanceof Error && error.message === '413';
        setProblem(isTooBig ? 'attachTooBig' : 'attachFailed');
      } finally {
        setSending((count) => count - 1);
      }
    }
  };

  const onPaste = (event: ClipboardEvent): void => {
    const { files: pasted } = event.clipboardData;
    // Some programs add a picture of the text that was copied: the words count more.
    const words = event.clipboardData.getData('text/plain');
    // A whole page of text would hide what the person asks about it.
    if (words.length > LONG_TEXT && files.length < MAX_ATTACHMENTS) {
      event.preventDefault();
      void add([new File([words], t('pastedName'), { type: 'text/plain' })]);
      return;
    }
    if (pasted.length === 0 || words.trim() !== '') return;
    event.preventDefault();
    void add([...pasted]);
  };

  /** For the element that receives what is dropped. */
  const drop = {
    'data-over': isOver ? t('dropHere') : undefined,
    onDragOver: (event: DragEvent): void => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setIsOver(true);
    },
    onDragLeave: (event: DragEvent<HTMLElement>): void => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsOver(false);
    },
    onDrop: (event: DragEvent): void => {
      setIsOver(false);
      if (!hasFiles(event)) return;
      event.preventDefault();
      void add([...event.dataTransfer.files]);
    },
  };

  const button = (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={({ target }) => {
          void add([...(target.files ?? [])]);
          // The same file can be chosen again.
          target.value = '';
        }}
      />
      <button
        type="button"
        className="button icon"
        title={t('attach')}
        aria-label={t('attach')}
        onClick={() => input.current?.click()}
      >
        <Icon name="attach" />
        <span className="word">{t('attach')}</span>
      </button>
    </>
  );

  const list = (files.length > 0 || sending > 0 || problem) && (
    <div className="given" aria-live="polite">
      {files.length > 0 && (
        <FileList
          files={files}
          onRemove={(id) => setFiles((known) => known.filter((file) => file.id !== id))}
        />
      )}
      {sending > 0 && <p className="hint">{t('attaching')}</p>}
      {problem && <p className="hint problem">{t(problem)}</p>}
    </div>
  );

  return { button, list, onPaste, drop, isSending: sending > 0 };
}

interface FileListProps {
  files: Attachment[];
  onRemove?: (id: string) => void;
}

/** The images as they are, the other files by their name. */
export function FileList({ files, onRemove }: FileListProps) {
  const { t } = usePreferences();
  const pictures = files
    .filter(({ name }) => imageType(name) !== null)
    .map(({ id, name }) => ({ src: `/files/${id}`, name }));
  const [enlarge, enlarged] = useEnlarged(pictures);
  return (
    <>
      {enlarged}
      <ul className="files">
        {files.map(({ id, name }) => {
          const isImage = imageType(name) !== null;
          return (
            <li key={id} data-image={isImage || undefined}>
              {isImage ? (
                <span>
                  <button
                    type="button"
                    className="enlarge"
                    title={name}
                    onClick={() => enlarge(`/files/${id}`)}
                  >
                    <img src={`/files/${id}`} alt={name} />
                  </button>
                </span>
              ) : (
                <span title={name}>
                  <Icon name="file" />
                  <b>{name}</b>
                </span>
              )}
              {onRemove && (
                <button
                  type="button"
                  title={t('remove')}
                  aria-label={`${t('remove')} ${name}`}
                  onClick={() => onRemove(id)}
                >
                  <Icon name="cross" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
