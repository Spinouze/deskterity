import { useRef, useState } from 'react';
import {
  hasSeveral,
  INSTALLABLE,
  MAIN_ACCOUNT,
  type Installable,
  type ProviderInfo,
} from '../shared/protocol.ts';
import { AccountList, SignIn } from './Accounts.tsx';
import { isSignedOut, useSignIns } from './accounts.ts';
import { INSTALL, PROVIDER } from './i18n.ts';
import { ACCOUNT, InstallAi } from './InstallAi.tsx';
import { LocalGuide } from './LocalGuide.tsx';
import { modelColor } from './model.ts';
import { usePreferences } from './preferences.tsx';
import type { SendMessage } from './server.ts';
import { Window } from './Window.tsx';

interface ListProps {
  providers: ProviderInfo[];
  send: SendMessage;
}

const canInstall = (info: ProviderInfo): info is ProviderInfo & { id: Installable } =>
  (INSTALLABLE as readonly string[]).includes(info.id) && info.installs !== undefined;

/** The programs that are here, and how to install the others. */
export function AiList({ providers, send }: ListProps) {
  const { t } = usePreferences();
  const consoles = useSignIns();
  const canAdd = consoles !== null;
  const [opened, setOpened] = useState<{ id: Installable; isIn: boolean } | null>(null);
  const isInstalling = (id: ProviderInfo['id']): boolean =>
    consoles?.some(({ setUp }) => setUp?.provider === id && setUp.hasWorked === undefined) ?? false;
  const stateOf = (info: ProviderInfo): string => {
    if (isInstalling(info.id)) return t('installing');
    if (info.isFound) return t(isSignedOut(info) ? 'accountOut' : 'ready');
    if (!canInstall(info)) return t('notInstalled');
    return `${t('notInstalled')} (${t('worksWith').replace('{account}', ACCOUNT[info.id])})`;
  };
  /** What this AI still needs, that Deskterity can start. */
  const needOf = ({ id, isFound, isOut }: ProviderInfo): 'install' | 'sign-in' | null => {
    if (isInstalling(id) || !isFound) return 'install';
    return isOut ? 'sign-in' : null;
  };
  const shown = providers.filter(canInstall).find(({ id }) => id === opened?.id);
  return (
    <>
      <ul className="ais">
        {providers
          .filter(({ id }) => id !== 'local' && id !== 'online')
          .map((info) => ({ info, need: needOf(info), ...info }))
          .map(({ info, need, id, isFound, accounts }) => (
            <li key={id}>
              <i style={{ background: modelColor(id, null) }} />
              <b>{PROVIDER[id].program}</b>
              <span>{stateOf(info)}</span>
              {canAdd && canInstall(info) && need && (
                <button
                  type="button"
                  className="button"
                  onClick={() => setOpened({ id: info.id, isIn: false })}
                >
                  {t(need === 'sign-in' ? 'signIn' : isInstalling(id) ? 'installSee' : 'installAi')}
                </button>
              )}
              {!canAdd && !isFound && (
                <a href={INSTALL[id]} target="_blank" rel="noreferrer">
                  {t('install')}
                </a>
              )}
              {hasSeveral(id) && (isFound || accounts?.some((one) => one.isFound)) && (
                <AccountList provider={{ ...info, id }} send={send} />
              )}
              {id === 'gemini' && isFound && canAdd && <p className="hint">{t('oneAccount')}</p>}
            </li>
          ))}
      </ul>
      <div className="actions">
        <button type="button" className="button" onClick={() => send({ type: 'discover' })}>
          {t('searchAgain')}
        </button>
      </div>
      {shown && opened && !opened.isIn && (
        <InstallAi
          provider={shown}
          send={send}
          onSignIn={() => setOpened({ id: opened.id, isIn: true })}
          onClose={() => setOpened(null)}
        />
      )}
      {shown && opened?.isIn && hasSeveral(shown.id) && (
        <SignIn
          provider={{ ...shown, id: shown.id }}
          account={MAIN_ACCOUNT}
          send={send}
          onClose={() => setOpened(null)}
        />
      )}
    </>
  );
}

/** The same, with the AIs that work on the computer itself. */
export function AiHelp({ providers, send }: ListProps) {
  const { t } = usePreferences();
  const local = providers.find(({ id }) => id === 'local');
  return (
    <>
      <AiList providers={providers} send={send} />
      {local && (
        <>
          <h3>{t('localTitle')}</h3>
          <LocalGuide provider={local} send={send} />
        </>
      )}
    </>
  );
}

/** Another AI for the workshop. */
export function AddAi({ providers, send, onClose }: ListProps & { onClose: () => void }) {
  const { t } = usePreferences();
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <Window ref={dialog} title={t('addAi')} onClose={onClose}>
      <AiHelp providers={providers} send={send} />
    </Window>
  );
}
