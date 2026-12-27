import { useEffect, useRef, useState } from 'react';
import type { Known, SendMessage, ServerState } from './server.ts';

/** A choice that is kept when the page is loaded again, for this tab only. */
export function useKept(name: string): [string | null, (value: string | null) => void] {
  const [value, setValue] = useState(() => sessionStorage.getItem(name));
  useEffect(() => {
    if (value === null) sessionStorage.removeItem(name);
    else sessionStorage.setItem(name, value);
  }, [value]);
  return [value, setValue];
}

/** Asks for all of the conversation that the page shows: it only receives the others in brief. */
export function useWhole(current: Known | undefined, send: SendMessage, isOnline: boolean): void {
  const asked = useRef<string | null>(null);
  const isWhole = current !== undefined && !current.isBrief && !current.isStale;
  useEffect(() => {
    const isAsked = asked.current === current?.id;
    asked.current = null;
    if (!current || (isAsked && isWhole)) return;
    if (send({ type: 'open', conversationId: current.id })) asked.current = current.id;
  }, [current?.id, isWhole, isOnline]);
}

/** Something would be lost by loading the page again. */
const isInUse = (): boolean =>
  document.querySelector('dialog[open]') !== null ||
  [...document.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>('textarea, #message')].some(
    ({ value }) => value !== '',
  );

/** The tab tells how many questions wait, and follows the version of Deskterity. */
export function useTab({ build, isOutdated }: ServerState, waiting: number): void {
  useEffect(() => {
    const name = build === null ? 'Deskterity' : 'Deskterity test';
    document.title = waiting > 0 ? `(${waiting}) ${name}` : name;
  }, [waiting, build]);
  useEffect(() => {
    if (isOutdated && !isInUse()) location.reload();
  }, [isOutdated]);
}
