import { useEffect, useId, type ReactNode, type RefObject } from 'react';
import { Alert } from './Alert.tsx';
import { Icon } from './Icon.tsx';
import { useOnPhone } from './phone.ts';
import { usePreferences } from './preferences.tsx';

interface Props {
  /** For those that close it themselves, once something is chosen. */
  ref: RefObject<HTMLDialogElement | null>;
  title: string;
  className?: string;
  onClose: () => void;
  /** Says no when something would be lost, and asks the person. */
  mayClose?: () => boolean;
  children: ReactNode;
}

/** A window over the app: its title and its cross stay in view while the rest scrolls. */
export function Window(props: Props) {
  const { ref, title, className, onClose, mayClose = () => true, children } = props;
  const { t } = usePreferences();
  const id = useId();
  const isOnPhone = useOnPhone();
  useEffect(() => {
    ref.current?.showModal();
    // On its first field, the keyboard would cover half of it before the person reads it.
    if (isOnPhone) ref.current?.focus();
  }, [ref]);
  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      className={className}
      aria-labelledby={id}
      onClose={(event) => event.target === event.currentTarget && onClose()}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        // A small box that is open closes first.
        if (event.currentTarget.querySelector(':popover-open') || mayClose()) return;
        event.preventDefault();
      }}
    >
      <h2 id={id}>{title}</h2>
      <Alert isInWindow />
      <div className="inside-window">{children}</div>
      {/* The last one in the page: a window opens on its first field, not on its cross. */}
      <button
        type="button"
        className="cross"
        aria-label={t('close')}
        title={t('close')}
        onClick={() => mayClose() && ref.current?.close()}
      >
        <Icon name="cross" />
      </button>
    </dialog>
  );
}
