import { useRef, useState, type ReactNode } from 'react';
import { MAIN_ACCOUNT, type Installable, type ProviderInfo } from '../shared/protocol.ts';
import { useSignIns } from './accounts.ts';
import { INSTALL, PROVIDER } from './i18n.ts';
import { usePreferences } from './preferences.tsx';
import type { SendMessage } from './server.ts';
import { TerminalScreen } from './Terminals.tsx';
import { Window } from './Window.tsx';

const MAKER: Record<Installable, string> = {
  claude: 'Anthropic',
  codex: 'OpenAI',
  gemini: 'Google',
};

/** What people call the account that each one asks for. */
export const ACCOUNT: Record<Installable, string> = {
  claude: 'Claude',
  codex: 'ChatGPT',
  gemini: 'Google',
};

/** The part of an address that says who is there. */
const siteOf = (command: string): string => /https:\/\/([^/\s]+)/.exec(command)?.[1] ?? '';

interface Props {
  provider: ProviderInfo & { id: Installable };
  send: SendMessage;
  /** Its accounts sign in on their own. */
  onSignIn: () => void;
  onClose: () => void;
}

/** From nothing to an AI that works: its official installer, then the account of the person. */
export function InstallAi({ provider, send, onSignIn, onClose }: Props) {
  const { t } = usePreferences();
  const dialog = useRef<HTMLDialogElement>(null);
  const [isAsked, setIsAsked] = useState(false);
  const { id, installs = '', isFound, isOut, accounts } = provider;
  const { program } = PROVIDER[id];
  const say = (words: string): string =>
    words
      .replaceAll('{name}', program)
      .replaceAll('{maker}', MAKER[id])
      .replaceAll('{account}', ACCOUNT[id]);
  const running = useSignIns()?.find(({ setUp }) => setUp?.provider === id);
  const { step, hasWorked } = running?.setUp ?? {};

  const start = (next: 'install' | 'sign-in'): void => {
    setIsAsked(send({ type: 'set-up', provider: id, step: next }));
  };
  // Closed in the middle, the work goes on. Once it is over, nobody needs its console.
  const leave = (): void => {
    if (running && hasWorked !== undefined)
      send({ type: 'terminal-close', terminalId: running.id });
    onClose();
  };
  const close = (isMain: boolean) => (
    <button
      type="button"
      className={isMain ? 'button primary' : 'button'}
      onClick={() => dialog.current?.close()}
    >
      {t(isMain ? 'close' : hasWorked === undefined && !running ? 'cancel' : 'close')}
    </button>
  );
  const screen = running && (
    <TerminalScreen
      key={running.id}
      terminalId={running.id}
      label={program}
      online
      send={send}
      onReady={(ready) => ready?.focus()}
    />
  );

  const body = (): ReactNode => {
    if (running && hasWorked === undefined)
      return (
        <>
          <p role="status">
            <b>{t(step === 'install' ? 'installing' : 'signInPage')}</b>
          </p>
          <p className="hint">{t(step === 'install' ? 'installWait' : 'accountCode')}</p>
          {screen}
          <div className="actions">{close(false)}</div>
        </>
      );
    if (hasWorked === false)
      return (
        <>
          <p role="alert">{t(step === 'install' ? 'installFailed' : 'accountMissed')}</p>
          {screen}
          {step === 'install' && (
            <p>
              <a href={INSTALL[id]} target="_blank" rel="noreferrer">
                {t('installSelf')}
              </a>
            </p>
          )}
          <div className="actions">
            {close(false)}
            <button
              type="button"
              className="button primary"
              onClick={() => start(step ?? 'install')}
            >
              {t('retry')}
            </button>
          </div>
        </>
      );
    const mainAccount = accounts?.find((one) => one.id === MAIN_ACCOUNT);
    const isIn = accounts ? mainAccount?.isIn === true : isOut !== true;
    if (isFound && isIn)
      return (
        <>
          <p role="status">
            <b>{say(t('installReady'))}</b>
          </p>
          <div className="actions">{close(true)}</div>
        </>
      );
    if (isFound)
      return (
        <>
          <p role="status">
            <b>{say(t('installDone'))}</b>
          </p>
          <p>{say(t('installNext'))}</p>
          <div className="actions">
            {close(false)}
            <button
              type="button"
              className="button primary"
              onClick={() => (accounts ? onSignIn() : start('sign-in'))}
            >
              {t('signIn')}
            </button>
          </div>
        </>
      );
    return (
      <>
        <p>{say(t('installHow')).replace('{site}', siteOf(installs))}</p>
        <details className="more">
          <summary>{t('seeCommand')}</summary>
          <code>{installs}</code>
        </details>
        <div className="actions">
          {close(false)}
          <button
            type="button"
            className="button primary"
            disabled={isAsked}
            onClick={() => start('install')}
          >
            {t('installAi')}
          </button>
        </div>
      </>
    );
  };

  return (
    <Window
      ref={dialog}
      title={say(t(isFound ? 'signInTo' : 'installTitle'))}
      className="sign-in"
      onClose={leave}
    >
      {body()}
    </Window>
  );
}
