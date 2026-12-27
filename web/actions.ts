import { useEffect, useRef } from 'react';
import type { Conversation } from '../shared/protocol.ts';
import type { Action } from './Palette.tsx';
import { THEMES, usePreferences, type Theme } from './preferences.tsx';
import type { ServerState } from './server.ts';
import { ALSO, PARTS, partsHere } from './Settings.tsx';
import { pressed, type ShortcutId } from './shortcuts.ts';
import type { Windows } from './windows.ts';

/** What each shortcut does now. Null when there is nothing to do. */
export type Shortcuts = Record<ShortcutId, (() => void) | null>;

/** Not while a window is open: it has its own keys. */
export function useShortcuts(run: Shortcuts): void {
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const id = pressed(event);
      const action = id && latest.current[id];
      if (!action || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      action();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/** All that the search window can start, by its name. */
export function useActions(
  state: ServerState,
  current: Conversation | undefined,
  shortcuts: Shortcuts,
  { show, showSettings }: Windows,
): Action[] {
  const { language, expert, theme, t, change } = usePreferences();
  const doable = (id: ShortcutId, more: Omit<Action, 'id' | 'run' | 'shortcut'>): Action[] => {
    const run = shortcuts[id];
    return run ? [{ id, shortcut: id, run, ...more }] : [];
  };
  const colon = language === 'fr' ? ' : ' : ': ';
  const onComputer: Action[] = [
    { id: 'add', label: t('addProject'), icon: 'plus', run: () => show('add') },
    { id: 'tools', label: t('tools'), icon: 'tools', also: 'MCP', run: () => show('tools') },
    { id: 'import', label: t('importTalks'), icon: 'file', run: () => show('import') },
    { id: 'arrange', label: t('arrange'), icon: 'arrange', run: () => show('arrange') },
  ];
  return [
    ...doable('start', { label: t('newConversation'), icon: 'plus' }),
    ...doable('stop', { label: t('keyStop'), icon: 'stop' }),
    ...doable('terminal', {
      label: t('terminal'),
      icon: 'terminal',
      also: 'console shell powershell bash',
    }),
    ...doable('versions', {
      label: t('versions'),
      icon: 'branch',
      also: `git commit push github ${t('branch')}`,
    }),
    ...doable('review', { label: t('keyReview'), icon: 'file', also: t('goBack') }),
    ...(current
      ? [{ id: 'team', label: t('team'), icon: 'team', run: () => show('staff') } as const]
      : []),
    ...(state.isPhone ? [] : onComputer),
    { id: 'usage', label: t('usage'), icon: 'usage', run: () => show('usage') },
    { id: 'archives', label: t('archives'), icon: 'file', run: () => show('archives') },
    { id: 'scheduled', label: t('scheduled'), icon: 'clock', run: () => show('scheduled') },
    ...doable('settings', { label: t('settings'), icon: 'settings' }),
    ...partsHere(state.isPhone, state.phones !== null).map((part): Action => ({
      id: `settings-${part}`,
      label: `${t('settings')}${colon}${t(PARTS[part])}`,
      icon: 'settings',
      also: t(ALSO[part]),
      run: () => showSettings(part),
    })),
    {
      id: 'expert',
      label: t(expert ? 'toSimple' : 'toExpert'),
      icon: 'settings',
      run: () => change({ expert: !expert }),
    },
    ...(Object.keys(THEMES) as Theme[])
      .filter((one) => one !== theme)
      .map((one): Action => ({
        id: `theme-${one}`,
        label: `${t('theme')}${colon}${THEMES[one][language]}`,
        icon: 'manage',
        run: () => change({ theme: one }),
      })),
  ];
}
