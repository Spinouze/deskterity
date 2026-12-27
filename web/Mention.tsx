import { useEffect, useId, useState, type KeyboardEvent, type SyntheticEvent } from 'react';
import type { ServerMessage } from '../shared/protocol.ts';
import { usePreferences } from './preferences.tsx';
import type { SendMessage } from './server.ts';

export type Names = Extract<ServerMessage, { type: 'files' }>;

interface Options {
  /** The project. Null when it does not exist yet. */
  folder: string | null;
  text: string;
  setText: (text: string) => void;
  names: Names | null;
  send: SendMessage;
}

const PAUSE_MS = 70;

/** The word after "@" that ends at the cursor, and where it starts. */
export function mentionAt(text: string, caret: number): { start: number; word: string } | null {
  const [, word] = /(?:^|\s)@([^\s@"]{0,80})$/.exec(text.slice(0, caret)) ?? [];
  return word === undefined ? null : { start: caret - word.length, word };
}

/** A name with a space would end at its first word. */
export const asMention = (name: string): string => (/\s/.test(name) ? `"${name}"` : name);

/** After "@", the files of the project come by themselves. */
export function useMention({ folder, text, setText, names, send }: Options) {
  const { t } = usePreferences();
  const id = useId();
  const [at, setAt] = useState<{ start: number; word: string } | null>(null);
  const [place, setPlace] = useState(0);
  const word = at?.word;
  useEffect(() => {
    if (word === undefined || folder === null) return undefined;
    setPlace(0);
    const timer = setTimeout(() => send({ type: 'files', folder, text: word }), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [word, folder]);

  // The answer to the former letters stays until the next one: the list does not blink.
  const files = at && names?.folder === folder ? names.files : [];
  const chosen = files[Math.min(place, files.length - 1)];

  const look = ({ currentTarget }: SyntheticEvent<HTMLTextAreaElement>): void => {
    const { value, selectionStart, selectionEnd } = currentTarget;
    const next = selectionStart === selectionEnd ? mentionAt(value, selectionStart) : null;
    setAt((now) => (now?.start === next?.start && now?.word === next?.word ? now : next));
  };
  const pick = (name: string, field: HTMLTextAreaElement | null): void => {
    if (!at) return;
    const before = `${text.slice(0, at.start)}${asMention(name)} `;
    setText(before + text.slice(at.start + at.word.length).replace(/^ /, ''));
    setAt(null);
    // Once the field holds the new text.
    setTimeout(() => {
      field?.focus();
      field?.setSelectionRange(before.length, before.length);
    });
  };
  /** True when the key was for the list. */
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (chosen === undefined || event.nativeEvent.isComposing) return false;
    const { key, currentTarget } = event;
    if (key === 'ArrowDown') setPlace((place + 1) % files.length);
    else if (key === 'ArrowUp') setPlace((place - 1 + files.length) % files.length);
    else if (key === 'Enter' || key === 'Tab') pick(chosen, currentTarget);
    else if (key === 'Escape') setAt(null);
    else return false;
    event.preventDefault();
    return true;
  };

  const isOpen = chosen !== undefined;
  const list = isOpen && (
    <ul className="mention" id={id} role="listbox" aria-label={t('projectFiles')}>
      {files.map((name, index) => (
        <li
          key={name}
          id={`${id}-${index}`}
          role="option"
          aria-selected={name === chosen}
          title={name}
          // The field keeps the cursor.
          onPointerDown={(event) => event.preventDefault()}
          onClick={(event) =>
            pick(name, event.currentTarget.closest('form')?.querySelector('textarea') ?? null)
          }
        >
          <b>{name.slice(name.lastIndexOf('/') + 1)}</b>
          <small>{name.slice(0, Math.max(0, name.lastIndexOf('/')))}</small>
        </li>
      ))}
    </ul>
  );
  const field = {
    // The selection alone is not always told while the person types.
    onInput: look,
    onSelect: look,
    onBlur: () => setAt(null),
    'aria-controls': isOpen ? id : undefined,
    'aria-activedescendant': isOpen ? `${id}-${files.indexOf(chosen)}` : undefined,
  };
  return { list, field, onKey };
}
