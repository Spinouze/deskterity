import { flushSync } from 'react-dom';
import type { TerminalInfo } from '../shared/protocol.ts';
import { upload } from './Attach.tsx';
import { join } from './drafts.ts';
import { useKept } from './opened.ts';
import { usePreferences } from './preferences.tsx';
import type { ServerState } from './server.ts';

/** Where the person writes: to the agents, or a new request. */
export const focusMessage = (): void => {
  document.querySelector<HTMLElement>('#message, .order textarea')?.focus();
};

interface Consoles {
  list: TerminalInfo[];
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  /** The keys go there first. From there, it goes away. */
  onKey: () => void;
  /** Gives a text of a console to the agents. */
  tell: (text: string) => void;
}

/** The consoles of the person, under the discussion. */
export function useConsoles(state: ServerState, draftId: string): Consoles {
  const { isCompact, t } = usePreferences();
  // The page may be loaded again while a program runs there.
  const [kept, setKept] = useKept('deskterity-terminal');
  const isOpen = kept !== null;
  const setIsOpen = (next: boolean): void => setKept(next ? '1' : null);
  return {
    // Those that sign in or install an AI are shown with it.
    list: state.terminals?.list.filter(({ signIn, setUp }) => !signIn && !setUp) ?? [],
    isOpen,
    setIsOpen,
    onKey: () => {
      const field = document.querySelector<HTMLElement>('.terminals textarea');
      if (!isOpen) return setIsOpen(true);
      if (field && document.activeElement !== field) return field.focus();
      setIsOpen(false);
      focusMessage();
    },
    tell: (text) => {
      // On a small window, the message is behind the console.
      if (isCompact) flushSync(() => setIsOpen(false));
      focusMessage();
      // As a file: the message stays free for what the person asks about it.
      upload(new File([text], `${t('terminal').toLowerCase()}.txt`)).then(
        (file) => join(draftId, file),
        (error: unknown) => console.error('Deskterity:', error),
      );
    },
  };
}
