import { useEffect, useRef, type ReactNode } from 'react';

const GAP = 8;

interface Props {
  /** What was clicked: the box opens beside it. */
  near: Element;
  label: string;
  className: string;
  role?: 'dialog' | 'alertdialog';
  onClose: () => void;
  children: ReactNode;
}

/** A small box beside a click. A click elsewhere closes it, and so does Escape. */
export function Bubble({ near, label, className, role = 'dialog', onClose, children }: Props) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const one = box.current;
    if (!one) return;
    one.showPopover();
    const put = (): void => {
      const place = near.getBoundingClientRect();
      const { offsetWidth: width, offsetHeight: height } = one;
      const below = place.bottom + GAP;
      const top = below + height + GAP <= innerHeight ? below : place.top - GAP - height;
      const most = innerHeight - height - GAP;
      one.style.left = `${Math.max(GAP, Math.min(place.left, innerWidth - width - GAP))}px`;
      one.style.top = `${Math.max(GAP, Math.min(top, most))}px`;
    };
    put();
    one.querySelector<HTMLElement>('[data-first]')?.focus();
    // What it shows may change while it is open.
    const watch = new ResizeObserver(put);
    watch.observe(one);
    return () => watch.disconnect();
  }, [near]);
  return (
    <div
      ref={box}
      className={className}
      popover="auto"
      role={role}
      aria-label={label}
      onToggle={({ newState, target, currentTarget }) =>
        target === currentTarget && newState === 'closed' && onClose()
      }
    >
      {children}
    </div>
  );
}
