import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { projectOf, type Conversation, type Found, type Project } from '../shared/protocol.ts';
import { flatten, placesOf, wordsOf } from '../shared/words.ts';
import { formatWhen } from './i18n.ts';
import { Icon, type IconName } from './Icon.tsx';
import { usePreferences } from './preferences.tsx';
import type { SendMessage } from './server.ts';
import { keysOf, type ShortcutId } from './shortcuts.ts';

/** Something that the person can do from anywhere. */
export interface Action {
  id: string;
  label: string;
  icon?: IconName;
  shortcut?: ShortcutId;
  /** Other words that people use for it. */
  also?: string;
  run: () => void;
}

export function Keys({ id }: { id: ShortcutId }) {
  return (
    <span className="keys">
      {keysOf(id).map((key) => (
        <kbd key={key}>{key}</kbd>
      ))}
    </span>
  );
}

/** The words that were looked for stand out. */
function Marked({ text, words }: { text: string; words: string[] }) {
  const parts: ReactNode[] = [];
  let from = 0;
  for (const [start, end] of placesOf(text, words)) {
    parts.push(text.slice(from, start), <mark key={start}>{text.slice(start, end)}</mark>);
    from = end;
  }
  return (
    <>
      {parts}
      {text.slice(from)}
    </>
  );
}

const PAUSE_MS = 120;
const RECENT = 6;

interface Props {
  actions: Action[];
  conversations: Conversation[];
  projects: Project[];
  /** What the program found, and for which words. */
  found: { text: string; results: Found[] } | null;
  send: SendMessage;
  onOpen: (conversationId: string, messageId: string | null) => void;
  onClose: () => void;
}

interface Row {
  id: string;
  run: () => void;
  view: ReactNode;
}

/** One field for everything: what was said, and what can be done. */
export function Palette(props: Props) {
  const { actions, conversations, projects, found, send, onOpen, onClose } = props;
  const { language, t } = usePreferences();
  const ref = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const [text, setText] = useState('');
  const [place, setPlace] = useState(0);
  useEffect(() => ref.current?.showModal(), []);
  const wanted = text.trim();
  useEffect(() => {
    if (wanted === '') return undefined;
    const timer = setTimeout(() => send({ type: 'search', text: wanted }), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [wanted]);

  const words = wordsOf(text);
  const now = Date.now();
  // The answer to the former letters stays until the next one: the list does not blink.
  const results = wanted === '' ? [] : (found?.results ?? []);
  const nameOf = (conversationId: string): string => {
    const one = conversations.find(({ id }) => id === conversationId);
    return projects.find(({ folder }) => one && folder === projectOf(one))?.name ?? '';
  };
  const go = (run: () => void) => (): void => {
    ref.current?.close();
    run();
  };
  const talk = ({ conversationId, messageId, title, text: said, at }: Found): Row => ({
    id: `${conversationId}/${messageId ?? ''}`,
    run: go(() => onOpen(conversationId, messageId)),
    view: (
      <>
        <span className="palette-main">
          <b>
            <Marked text={title} words={messageId === null ? words : []} />
          </b>
          {said !== '' && (
            <small>
              <Marked text={said} words={words} />
            </small>
          )}
        </span>
        <small>{nameOf(conversationId)}</small>
        <time>{formatWhen(at, now, language)}</time>
      </>
    ),
  });
  const recent = conversations
    .filter(({ isArchived }) => !isArchived)
    .slice(0, RECENT)
    .map(({ id: conversationId, title, messages, createdAt }): Found => ({
      conversationId,
      messageId: null,
      title,
      text: '',
      at: messages.at(-1)?.at ?? createdAt,
    }));
  const doable = actions.filter(({ label, also = '' }) => {
    const flat = flatten(`${label} ${also}`);
    return words.every((word) => flat.includes(word));
  });
  const sections: { title: string; rows: Row[] }[] = [
    {
      title: t(wanted === '' ? 'recent' : 'conversations'),
      rows: (wanted === '' ? recent : results.filter((one) => one.messageId === null)).map(talk),
    },
    {
      title: t('actions'),
      rows: doable.map(({ id: actionId, label, icon, shortcut, run }) => ({
        id: actionId,
        run: go(run),
        view: (
          <>
            {icon && <Icon name={icon} />}
            <span className="palette-main">
              <b>
                <Marked text={label} words={words} />
              </b>
            </span>
            {shortcut && <Keys id={shortcut} />}
          </>
        ),
      })),
    },
    { title: t('messages'), rows: results.filter((one) => one.messageId !== null).map(talk) },
  ].filter(({ rows }) => rows.length > 0);
  const rows = sections.flatMap((section) => section.rows);
  const current = Math.min(place, rows.length - 1);

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (rows.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setPlace((current + step + rows.length) % rows.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      rows[current]?.run();
    }
  };
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [current, wanted]);

  let index = -1;
  return (
    <dialog
      ref={ref}
      className="palette"
      aria-label={t('search')}
      onClose={onClose}
      // A click beside the window closes it, as everywhere for such a field.
      onClick={({ target }) => target === ref.current && ref.current?.close()}
    >
      <div className="palette-field">
        <Icon name="search" />
        <input
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={id}
          aria-activedescendant={rows.length > 0 ? `${id}-${current}` : undefined}
          aria-label={t('search')}
          placeholder={t('searchExample')}
          maxLength={200}
          value={text}
          onKeyDown={onKeyDown}
          onChange={(event) => {
            setText(event.target.value);
            setPlace(0);
          }}
        />
      </div>
      <div className="palette-list" ref={list} id={id} role="listbox" aria-label={t('search')}>
        {sections.map(({ title, rows: own }) => (
          <div key={title} role="group" aria-label={title}>
            <h3>{title}</h3>
            {own.map(({ id: rowId, run, view }) => {
              index += 1;
              const own = index;
              return (
                <div
                  key={rowId}
                  id={`${id}-${own}`}
                  role="option"
                  aria-selected={own === current}
                  onPointerMove={() => own !== current && setPlace(own)}
                  onClick={run}
                >
                  {view}
                </div>
              );
            })}
          </div>
        ))}
        {rows.length === 0 && found?.text === wanted && <p className="hint">{t('nothingFound')}</p>}
      </div>
    </dialog>
  );
}
