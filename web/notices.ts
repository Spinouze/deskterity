import { useEffect, useRef, useState } from 'react';
import type { Conversation } from '../shared/protocol.ts';
import { chime } from './chime.ts';
import { usePreferences } from './preferences.tsx';

export type Notice = 'noticeWaiting' | 'noticeDone' | 'noticeFailed' | 'noticeAsleep';

const isAtWork = ({ agents }: Conversation): boolean =>
  agents.some(({ status }) => status === 'working' || status === 'waiting');

/** What the person wants to know when they look elsewhere, from one state to the next. */
export function noticeOf(before: Conversation, after: Conversation): Notice | null {
  if (after.pending.length > before.pending.length) return 'noticeWaiting';
  if (!isAtWork(before) || isAtWork(after)) return null;
  switch (after.agents[0]?.status) {
    case 'done':
      return 'noticeDone';
    case 'failed':
      return 'noticeFailed';
    case 'sleeping':
      return 'noticeAsleep';
    default:
      // The person stopped the work: they already know.
      return null;
  }
}

/** The conversations that ended while another one was open, until the person opens them. */
export function useNews(conversations: Conversation[], currentId: string | undefined): Set<string> {
  const [news, setNews] = useState(new Set<string>());
  const before = useRef(new Map<string, Conversation>());
  useEffect(() => {
    const known = before.current;
    before.current = new Map(conversations.map((one) => [one.id, one]));
    const ended = conversations.filter((one) => {
      const old = known.get(one.id);
      return old !== undefined && noticeOf(old, one) === 'noticeDone';
    });
    if (ended.length === 0 && !(currentId !== undefined && news.has(currentId))) return;
    const next = new Set([...news, ...ended.map(({ id }) => id)]);
    if (currentId !== undefined) next.delete(currentId);
    setNews(next);
  }, [conversations, currentId]);
  return news;
}

/** Tells the person that an agent needs them, only when they are not looking. */
export function useNotices(conversations: Conversation[], onOpen: (id: string) => void): void {
  const { notifies, chimes, t } = usePreferences();
  const before = useRef(new Map<string, Conversation>());
  const open = useRef(onOpen);
  open.current = onOpen;
  useEffect(() => {
    const known = before.current;
    before.current = new Map(conversations.map((one) => [one.id, one]));
    if (!(notifies || chimes) || document.hasFocus()) return;
    for (const conversation of conversations) {
      const { id, title } = conversation;
      const old = known.get(id);
      const notice = old && noticeOf(old, conversation);
      if (!notice) continue;
      if (chimes) void chime(notice).catch(() => undefined);
      // The browser of a phone may not have them.
      if (!notifies || !('Notification' in window)) continue;
      if (Notification.permission !== 'granted') continue;
      // The same tag replaces the former notice of this conversation.
      const shown = new Notification(t(notice), { body: title, tag: id });
      shown.onclick = () => {
        window.focus();
        open.current(id);
        shown.close();
      };
    }
  }, [conversations]);
}
