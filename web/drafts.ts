import { useCallback, useEffect, useState } from 'react';
import { MAX_ATTACHMENTS, type Attachment } from '../shared/protocol.ts';

/** What the person began to write, in a conversation or for a new one. */
export interface Draft {
  text: string;
  files: Attachment[];
  /** These words take the place of a former message. */
  edit?: Edit;
}

export interface Edit {
  messageId: string;
  /** In another conversation: this one stays as it is. */
  isApart: boolean;
  restoresFiles: boolean;
  /** What the person was writing before. */
  before: Omit<Draft, 'edit'>;
}
type Drafts = Record<string, Draft>;

const KEY = 'deskterity-drafts';
/** The key of the next request, that has no conversation yet. */
export const NEW = 'new';
const MAX_DRAFTS = 30;
const EMPTY: Draft = { text: '', files: [] };

/** The last ones only: a conversation may have been deleted since. */
export function keep(drafts: Drafts, key: string, draft: Draft): Drafts {
  const { [key]: _, ...others } = drafts;
  if (draft.text === '' && draft.files.length === 0 && !draft.edit) return others;
  return Object.fromEntries([...Object.entries(others), [key, draft]].slice(-MAX_DRAFTS));
}

function read(): Drafts {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Drafts;
  } catch {
    return {};
  }
}

function write(key: string, draft: Draft): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(keep(read(), key, draft)));
  } catch {
    // A full or closed storage only loses the draft, once the page is closed.
  }
}

/** Tells the field that shows a draft that it changed elsewhere. */
const news = new EventTarget();

/** Joins a file to what the person began to write. */
export function join(key: string, file: Attachment): void {
  const draft = read()[key] ?? EMPTY;
  if (draft.files.length >= MAX_ATTACHMENTS) return;
  write(key, { ...draft, files: [...draft.files, file] });
  news.dispatchEvent(new Event(key));
}

/** Adds words to what the person began to write. */
export function say(key: string, text: string): void {
  const draft = read()[key] ?? EMPTY;
  write(key, { ...draft, text: [draft.text.trimEnd(), text].filter(Boolean).join('\n\n') });
  news.dispatchEvent(new Event(key));
}

/** The request was sent from another part of the page. */
export const forget = (key: string): void => write(key, EMPTY);

/** Nothing that was written is lost when the person looks elsewhere or closes the window. */
export function useDraft(key: string, first = '') {
  const [draft, setDraft] = useState<Draft>(() =>
    first === '' ? (read()[key] ?? EMPTY) : { text: first, files: [] },
  );
  useEffect(() => {
    const onNews = (): void => setDraft(read()[key] ?? EMPTY);
    news.addEventListener(key, onNews);
    return () => news.removeEventListener(key, onNews);
  }, [key]);
  const change = useCallback(
    (next: (draft: Draft) => Draft): void =>
      setDraft((known) => {
        const changed = next(known);
        write(key, changed);
        return changed;
      }),
    [key],
  );
  const setText = useCallback((text: string) => change((known) => ({ ...known, text })), [change]);
  const setFiles = useCallback(
    (next: (files: Attachment[]) => Attachment[]) =>
      change((known) => ({ ...known, files: next(known.files) })),
    [change],
  );
  const clear = useCallback(() => change(() => EMPTY), [change]);
  return { ...draft, setText, setFiles, clear, restore: change };
}
