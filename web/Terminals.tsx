import { useEffect, useRef, useState } from 'react';
import {
  MAX_TERMINALS,
  type Project,
  type TerminalInfo,
  type TerminalsState,
} from '../shared/protocol.ts';
import type { Console } from './console.ts';
import { Icon } from './Icon.tsx';
import { usePreferences } from './preferences.tsx';
import type { SendMessage } from './server.ts';
import { useSure } from './Sure.tsx';

/** The size of a console before the page has measured it. */
const FIRST = { columns: 100, rows: 24 };
/** The last one that was looked at in each project, also while they are hidden. */
const last = new Map<string, string>();

interface ScreenProps {
  terminalId: string;
  label: string;
  online: boolean;
  send: SendMessage;
  onReady: (console: Console | null) => void;
}

/** One console, drawn by xterm. It is only loaded when somebody opens a console. */
export function TerminalScreen({ terminalId, label, online, send, onReady }: ScreenProps) {
  const { theme, textSize, isCalm, t } = usePreferences();
  const { ask, sure } = useSure();
  const place = useRef<HTMLDivElement>(null);
  const shown = useRef<Console | null>(null);
  const latest = useRef({ label, onReady, ask, t });
  latest.current = { label, onReady, ask, t };

  useEffect(() => {
    if (!online) return;
    let isGone = false;
    void import('./console.ts').then(({ showConsole }) => {
      if (isGone || !place.current) return;
      shown.current = showConsole({
        place: place.current,
        terminalId,
        label: latest.current.label,
        isCalm,
        send,
        onLines: (count, onYes) => {
          const { ask: askFirst, t: say } = latest.current;
          askFirst({
            text: say('pasteLines').replace('{count}', String(count)),
            yes: say('paste'),
            onYes,
          });
        },
      });
      latest.current.onReady(shown.current);
    });
    return () => {
      isGone = true;
      shown.current?.dispose();
      shown.current = null;
      latest.current.onReady(null);
    };
  }, [terminalId, online, isCalm, send]);

  useEffect(() => shown.current?.restyle(), [theme, textSize]);

  return (
    <>
      {/* The inner one is measured: it has no margin of its own. */}
      <div className="console">
        <div ref={place} />
      </div>
      {sure}
    </>
  );
}

interface Props {
  terminals: TerminalsState;
  /** The last one that this page opened. */
  opened: string | null;
  projects: Project[];
  /** The project that is shown. */
  folder: string | null;
  online: boolean;
  send: SendMessage;
  /** Gives what is written there to the AI. */
  onTell: (text: string) => void;
  onClose: () => void;
}

/** The consoles of the person, under the rest of the window. */
export function Terminals(props: Props) {
  const { terminals, opened, projects, folder, online, send, onTell, onClose } = props;
  const { expert, t } = usePreferences();
  const { ask, sure } = useSure();
  const { list, shells } = terminals;
  const [chosen, setChosen] = useState<string | null>(null);
  /** Those opened before this one was shown are not news. */
  const seen = useRef(opened);
  const screen = useRef<Console | null>(null);
  /** The person has just asked for it: the keys go there. */
  const wantsKeys = useRef(true);

  const open = (shell?: string): void => {
    if (folder === null) return;
    wantsKeys.current = true;
    send({ type: 'terminal-open', folder, ...FIRST, ...(shell ? { shell } : {}) });
  };
  const choose = ({ id, folder: place }: TerminalInfo): void => {
    last.set(place, id);
    setChosen(id);
  };

  // Another project came in front: its own console comes with it, never the one of another.
  useEffect(() => {
    const here = list.filter((one) => one.folder === folder);
    const next = here.find(({ id }) => id === last.get(folder ?? '')) ?? here.at(-1);
    setChosen(next?.id ?? null);
  }, [folder]);
  // The button of the window opens a console at once, when the project has none.
  useEffect(() => {
    if (!list.some((one) => one.folder === folder)) open();
  }, []);
  useEffect(() => {
    const one = list.find(({ id }) => id === opened);
    if (!one || seen.current === opened) return;
    seen.current = opened;
    choose(one);
  }, [opened, list.length]);

  const shown = list.find(({ id }) => id === chosen);
  const nameOf = (one: string): string => projects.find((p) => p.folder === one)?.name ?? one;
  const labelOf = ({ folder: place, number }: TerminalInfo): string =>
    number === 1 ? nameOf(place) : `${nameOf(place)} ${number}`;
  const close = (one: TerminalInfo): void => {
    const onYes = (): void => {
      const next = list.findLast(({ id, folder: place }) => id !== one.id && place === one.folder);
      send({ type: 'terminal-close', terminalId: one.id });
      if (one.id === chosen) setChosen(next?.id ?? null);
      // Nothing is left to show.
      if (list.length === 1) onClose();
    };
    if (one.isBusy) ask({ text: t('terminalBusy'), yes: t('stopAndClose'), onYes });
    else onYes();
  };
  const isFull = list.length >= MAX_TERMINALS;

  return (
    <section className="terminals" aria-label={t('terminal')}>
      <header>
        <div className="tabs">
          {list.map((one) => {
            const label = labelOf(one);
            return (
              <span key={one.id} className="tab" data-chosen={one.id === chosen || undefined}>
                <button
                  aria-pressed={one.id === chosen}
                  title={`${one.shell}\n${one.folder}`}
                  onClick={() => {
                    wantsKeys.current = true;
                    choose(one);
                    screen.current?.focus();
                  }}
                >
                  {one.isBusy && <i className="runs" role="img" aria-label={t('terminalRuns')} />}
                  <span>{label}</span>
                </button>
                <button
                  className="shut"
                  aria-label={`${t('close')} ${label}`}
                  title={t('close')}
                  onClick={() => close(one)}
                >
                  <Icon name="cross" />
                </button>
              </span>
            );
          })}
          {folder !== null && !isFull && (
            <button
              className="quiet icon"
              aria-label={t('newTerminal')}
              title={t('newTerminal')}
              onClick={() => open()}
            >
              <Icon name="plus" />
            </button>
          )}
          {expert && folder !== null && !isFull && shells.length > 1 && (
            <select
              className="shells"
              aria-label={t('otherShell')}
              title={t('otherShell')}
              value=""
              onChange={({ target }) => open(target.value)}
            >
              <option value="" hidden>
                {t('otherShell')}
              </option>
              {shells.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          )}
        </div>
        {shown && (
          <button
            className="quiet"
            title={t('tellTerminalHelp')}
            onClick={() => {
              const text = screen.current?.read() ?? '';
              if (text !== '') onTell(text);
            }}
          >
            <Icon name="send" />
            {t('tellTerminal')}
          </button>
        )}
        <button
          className="quiet icon"
          aria-label={t('hideTerminal')}
          title={t('hideTerminal')}
          onClick={onClose}
        >
          <Icon name="down" />
        </button>
      </header>
      {shown ? (
        <TerminalScreen
          key={shown.id}
          terminalId={shown.id}
          label={`${t('terminal')} ${labelOf(shown)}`}
          online={online}
          send={send}
          onReady={(ready) => {
            screen.current = ready;
            if (ready && wantsKeys.current) ready.focus();
            if (ready) wantsKeys.current = false;
          }}
        />
      ) : (
        <div className="console empty">
          {folder !== null && (
            <button className="button" onClick={() => open()}>
              {t('openTerminalIn').replace('{name}', nameOf(folder))}
            </button>
          )}
        </div>
      )}
      {sure}
    </section>
  );
}
