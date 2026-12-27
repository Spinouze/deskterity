import type { KeyboardEvent, PointerEvent } from 'react';
import type { Key } from './i18n.ts';
import { LIMITS, usePreferences, type Edge, type Zone } from './preferences.tsx';

const LABELS: Record<Zone, Key> = {
  chat: 'resizeChat',
  side: 'resizeSide',
  portrait: 'resizePortrait',
  terminal: 'resizeTerminal',
};

/** A line to drag, to give more or less room to a zone. Also moves with the arrow keys. */
export function Splitter({ zone }: { zone: Zone }) {
  const { sizes, shown, resize, t } = usePreferences();
  const edge: Edge = zone === 'portrait' ? 'left' : zone === 'terminal' ? 'bottom' : shown[zone];
  const isAcross = edge === 'top' || edge === 'bottom';
  const direction = edge === 'left' || edge === 'top' ? 1 : -1;

  /** The size on the screen, which the person may never have chosen. */
  const measure = (line: HTMLElement): { size: number; whole: number } => {
    // The order in the page never changes, wherever the zones are shown.
    const isAfter = zone === 'chat' || zone === 'terminal';
    const target = isAfter ? line.nextElementSibling : line.previousElementSibling;
    const [box, around] = [target, line.parentElement].map((one) => one?.getBoundingClientRect());
    return isAcross
      ? { size: box?.height ?? 0, whole: around?.height ?? 1 }
      : { size: box?.width ?? 0, whole: around?.width ?? 1 };
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    const line = event.currentTarget;
    const { size, whole } = measure(line);
    const place = (one: { clientX: number; clientY: number }): number =>
      isAcross ? one.clientY : one.clientX;
    const start = place(event);
    line.setPointerCapture(event.pointerId);
    line.onpointermove = (move) =>
      resize(zone, ((size + (place(move) - start) * direction) / whole) * 100);
    line.onlostpointercapture = () => {
      line.onpointermove = null;
    };
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Home') return resize(zone, null);
    const [less, more] = isAcross ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
    if (event.key !== less && event.key !== more) return;
    event.preventDefault();
    const { size, whole } = measure(event.currentTarget);
    resize(zone, (size / whole) * 100 + (event.key === more ? 2 : -2) * direction);
  };

  const [min, max] = LIMITS[zone];
  return (
    <div
      className={`splitter for-${zone}${isAcross ? ' across' : ''}`}
      role="separator"
      tabIndex={0}
      aria-orientation={isAcross ? 'horizontal' : 'vertical'}
      aria-label={t(LABELS[zone])}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.round(sizes[zone] ?? min)}
      title={t('resizeHint')}
      onPointerDown={onPointerDown}
      onDoubleClick={() => resize(zone, null)}
      onKeyDown={onKeyDown}
    />
  );
}
