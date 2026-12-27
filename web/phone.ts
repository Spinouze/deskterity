import { createContext, useContext, useEffect } from 'react';
import type { PhoneAccess } from '../shared/protocol.ts';

/** This page is on a phone: what only the computer may do is not shown. */
export const OnPhoneContext = createContext(false);
export const useOnPhone = (): boolean => useContext(OnPhoneContext);

/** The phones that may come in. Null where it cannot be done. */
export const PhonesContext = createContext<PhoneAccess | null>(null);

/** Less of the page than this is left when the keyboard is open. */
const TYPING = 0.75;

/** Keeps the whole page above the keyboard: some phones only slide it out of sight. */
export function useKeyboard(isOnPhone: boolean): void {
  useEffect(() => {
    const view = window.visualViewport;
    if (!isOnPhone || !view) return undefined;
    const root = document.documentElement;
    let width = 0;
    let tallest = 0;
    const fit = (): void => {
      // The person looks closer: nothing moves under their fingers.
      if (view.scale > 1.01) return;
      if (view.width !== width) tallest = 0;
      width = view.width;
      tallest = Math.max(tallest, view.height);
      root.style.setProperty('--page-height', `${view.height}px`);
      root.toggleAttribute('data-typing', view.height < tallest * TYPING);
      window.scrollTo(0, 0);
    };
    fit();
    view.addEventListener('resize', fit);
    return () => {
      view.removeEventListener('resize', fit);
      root.style.removeProperty('--page-height');
      root.removeAttribute('data-typing');
    };
  }, [isOnPhone]);
}
