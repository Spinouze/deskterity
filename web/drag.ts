import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { projectOf, type Conversation } from '../shared/protocol.ts';

/** A shorter move is a click. */
const START_PX = 6;
/** Near the ends of the list, it scrolls by itself. */
const EDGE_PX = 36;
const SCROLL_PX = 12;

export interface Dragged {
  conversation: Conversation;
  /** The folder of the project under the pointer, if it can receive the conversation. */
  target: string | null;
  x: number;
  y: number;
}

/** Moves a conversation to a project with the mouse. A finger scrolls the list instead. */
export function useDrag(onMove: (conversation: Conversation, folder: string) => void) {
  const [dragged, setDragged] = useState<Dragged | null>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const start = (event: PointerEvent<HTMLElement>, conversation: Conversation): void => {
    if (event.button !== 0 || event.pointerType === 'touch') return;
    const { clientX, clientY, currentTarget } = event;
    const list = currentTarget.closest('.projects');
    let last: Dragged | null = null;
    let scroll = 0;
    const show = (next: Dragged | null): void => {
      last = next;
      setDragged(next);
    };
    const timer = setInterval(() => scroll !== 0 && list?.scrollBy(scroll, scroll), 30);

    const move = ({ clientX: x, clientY: y }: globalThis.PointerEvent): void => {
      if (!last && Math.hypot(x - clientX, y - clientY) < START_PX) return;
      const place = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-folder]');
      const folder = place?.dataset.folder ?? null;
      show({ conversation, target: folder === projectOf(conversation) ? null : folder, x, y });
      const box = list?.getBoundingClientRect();
      scroll = !box
        ? 0
        : y < box.top + EDGE_PX
          ? -SCROLL_PX
          : y > box.bottom - EDGE_PX
            ? SCROLL_PX
            : 0;
    };
    const end = (isDropped: boolean): void => {
      stop.current?.();
      const target = last?.target;
      if (last) {
        // The click that follows would open the conversation.
        const ignore = (click: MouseEvent): void => click.stopPropagation();
        addEventListener('click', ignore, { capture: true, once: true });
        setTimeout(() => removeEventListener('click', ignore, { capture: true }));
      }
      show(null);
      if (isDropped && target) onMove(conversation, target);
    };
    const up = (): void => end(true);
    const cancel = (): void => end(false);
    const key = (pressed: KeyboardEvent): void => {
      if (pressed.key === 'Escape') cancel();
    };
    stop.current = () => {
      clearInterval(timer);
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', cancel);
      removeEventListener('blur', cancel);
      removeEventListener('keydown', key);
      stop.current = null;
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', cancel);
    addEventListener('blur', cancel);
    addEventListener('keydown', key);
  };
  return { dragged, start };
}
