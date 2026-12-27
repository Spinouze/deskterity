import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon.tsx';
import { usePreferences } from './preferences.tsx';

export interface Picture {
  src: string;
  name: string;
}

interface Props {
  pictures: Picture[];
  first: number;
  onClose: () => void;
}

/** One image over the whole window. The arrows lead to the others. */
function Enlarged({ pictures, first, onClose }: Props) {
  const { t } = usePreferences();
  const ref = useRef<HTMLDialogElement>(null);
  const [place, setPlace] = useState(first);
  useEffect(() => ref.current?.showModal(), []);
  const shown = pictures[place] ?? pictures[0];
  const go = (by: number): void =>
    setPlace((now) => (now + by + pictures.length) % pictures.length);
  const isAlone = pictures.length < 2;
  return (
    <dialog
      ref={ref}
      className="enlarged"
      aria-label={shown?.name}
      onClose={(event) => {
        event.stopPropagation();
        onClose();
      }}
      onKeyDown={({ key }) => {
        if (!isAlone && (key === 'ArrowLeft' || key === 'ArrowRight'))
          go(key === 'ArrowLeft' ? -1 : 1);
      }}
      onClick={({ target }) => {
        if (!(target instanceof HTMLElement && target.closest('button'))) ref.current?.close();
      }}
    >
      {shown && <img src={shown.src} alt={shown.name} />}
      {!isAlone && (
        <div className="enlarged-steps">
          <button
            type="button"
            className="button icon"
            aria-label={t('former')}
            onClick={() => go(-1)}
          >
            <Icon name="left" />
          </button>
          <span>
            {place + 1} / {pictures.length}
          </span>
          <button
            type="button"
            className="button icon"
            aria-label={t('following')}
            onClick={() => go(1)}
          >
            <Icon name="right" />
          </button>
        </div>
      )}
      <button
        type="button"
        className="cross"
        aria-label={t('close')}
        onClick={() => ref.current?.close()}
      >
        <Icon name="cross" />
      </button>
    </dialog>
  );
}

/** Opens images in large. Gives what opens one, and the window to show. */
export function useEnlarged(pictures: Picture[]): [(src: string) => void, ReactNode] {
  const [first, setFirst] = useState<number | null>(null);
  const open = (src: string): void =>
    setFirst(
      Math.max(
        0,
        pictures.findIndex((one) => one.src === src),
      ),
    );
  return [
    open,
    first !== null && <Enlarged pictures={pictures} first={first} onClose={() => setFirst(null)} />,
  ];
}
