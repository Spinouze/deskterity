import { useState, type ReactNode } from 'react';
import { Bubble } from './Bubble.tsx';
import { usePreferences } from './preferences.tsx';

interface Asked {
  text: string;
  /** The button that does it, with the exact action. */
  yes: string;
  onYes: () => void;
}

/** Asks before what cannot be undone: a small box beside the click, never a second window. */
function Sure({ text, yes, onYes, near, onClose }: Asked & { near: Element; onClose: () => void }) {
  const { t } = usePreferences();
  return (
    <Bubble near={near} label={text} className="sure" role="alertdialog" onClose={onClose}>
      {/* It may stand inside a label, which would take the click for its own field. */}
      <div onClick={(event) => event.preventDefault()}>
        <p>{text}</p>
        <div className="actions">
          <button
            type="button"
            className="button danger"
            onClick={() => {
              onClose();
              onYes();
            }}
          >
            {yes}
          </button>
          <button type="button" className="button" data-first onClick={onClose}>
            {t('cancel')}
          </button>
        </div>
      </div>
    </Bubble>
  );
}

/** `ask` opens the box beside what was just used. `sure` is the box, to put in the page. */
export function useSure(): { ask: (asked: Asked) => void; sure: ReactNode } {
  const [asked, setAsked] = useState<(Asked & { near: Element }) | null>(null);
  return {
    ask: (next) => setAsked({ ...next, near: document.activeElement ?? document.body }),
    sure: asked && <Sure {...asked} onClose={() => setAsked(null)} />,
  };
}
