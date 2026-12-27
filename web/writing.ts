import { useRef } from 'react';
import type { ChatMessage } from '../shared/protocol.ts';
import type { Preferences } from './preferences.tsx';

interface Pressed {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  nativeEvent: { isComposing: boolean };
}

/** The same key sends everywhere. While accents or signs are composed, Enter only ends them. */
export function isSendKey(event: Pressed, sendKey: Preferences['sendKey']): boolean {
  const { key, shiftKey, ctrlKey, metaKey, altKey, nativeEvent } = event;
  if (key !== 'Enter' || shiftKey || altKey || nativeEvent.isComposing) return false;
  return sendKey === 'enter' || ctrlKey || metaKey;
}

/** Gives the former messages back one by one, like a terminal does, from an empty field. */
export function useRecall(messages: ChatMessage[]) {
  /** The one that is in the field now. */
  const place = useRef<number | null>(null);
  return ({ key, shiftKey, ctrlKey, altKey }: Pressed, text: string): string | null => {
    if ((key !== 'ArrowUp' && key !== 'ArrowDown') || shiftKey || ctrlKey || altKey) return null;
    const said = messages.filter(({ from }) => from === 'user').map((one) => one.text);
    // Once changed, it is a text of its own: the arrows move inside it.
    if (text === '') place.current = said.length;
    else if (place.current === null || said[place.current] !== text) return null;
    const next = (place.current ?? said.length) + (key === 'ArrowUp' ? -1 : 1);
    if (next < 0 || next > said.length || (text === '' && key === 'ArrowDown')) return null;
    place.current = next;
    return said[next] ?? '';
  };
}
