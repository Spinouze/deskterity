import type { Key } from './i18n.ts';

interface Shortcut {
  /** What it does, in the list of the settings. */
  label: Key;
  /** The place of the key: with Alt, some keyboards give another letter. */
  code: string;
  /** Command on a Mac. */
  ctrl?: true;
  alt?: true;
  /** What is written on the key, when the code does not tell it. */
  key?: string;
}

/** Chosen among those that no browser takes for itself. */
export const SHORTCUTS = {
  search: { label: 'search', code: 'KeyK', ctrl: true },
  start: { label: 'newConversation', code: 'KeyN', alt: true },
  message: { label: 'keyMessage', code: 'KeyM', alt: true },
  above: { label: 'keyAbove', code: 'ArrowUp', alt: true, key: '↑' },
  below: { label: 'keyBelow', code: 'ArrowDown', alt: true, key: '↓' },
  terminal: { label: 'terminal', code: 'KeyT', alt: true },
  versions: { label: 'versions', code: 'KeyG', alt: true },
  review: { label: 'keyReview', code: 'KeyR', alt: true },
  stop: { label: 'keyStop', code: 'KeyS', alt: true },
  settings: { label: 'settings', code: 'Comma', ctrl: true, key: ',' },
} satisfies Record<string, Shortcut>;
export type ShortcutId = keyof typeof SHORTCUTS;

const isMac = (): boolean =>
  typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.userAgent);

/** The keys to press, as they are written on them. */
export function keysOf(id: ShortcutId, onMac = isMac()): string[] {
  const { ctrl, alt, code, key }: Shortcut = SHORTCUTS[id];
  return [
    ...(ctrl ? [onMac ? '⌘' : 'Ctrl'] : []),
    ...(alt ? [onMac ? '⌥' : 'Alt'] : []),
    key ?? code.replace(/^Key/, ''),
  ];
}

type Pressed = Pick<KeyboardEvent, 'code' | 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

/** The shortcut that was pressed, if any. */
export function pressed(event: Pressed): ShortcutId | null {
  if (event.shiftKey) return null;
  for (const [id, shortcut] of Object.entries(SHORTCUTS)) {
    const { ctrl, alt, code, key }: Shortcut = shortcut;
    // The letter that is written on the key counts with Ctrl: K is not at the same place everywhere.
    const isKey = ctrl
      ? event.key.toLowerCase() === (key ?? code.slice(3).toLowerCase())
      : event.code === code;
    const isCtrl = event.ctrlKey || event.metaKey;
    if (isKey && isCtrl === Boolean(ctrl) && event.altKey === Boolean(alt)) return id as ShortcutId;
  }
  return null;
}
