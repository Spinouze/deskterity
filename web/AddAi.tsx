import { useRef } from 'react';
import { hasSeveral, type ProviderInfo } from '../shared/protocol.ts';
import { AccountList } from './Accounts.tsx';
import { useSignIns } from './accounts.ts';
import { INSTALL, PROVIDER } from './i18n.ts';
import { LocalGuide } from './LocalGuide.tsx';
import { modelColor } from './model.ts';
import { usePreferences } from './preferences.tsx';
import type { SendMessage } from './server.ts';
import { Window } from './Window.tsx';

interface ListProps {
  providers: ProviderInfo[];
  send: SendMessage;
}

/** The programs that are here, and how to install the others. */
export function AiList({ providers, send }: ListProps) {
  const { t } = usePreferences();
  const canAdd = useSignIns() !== null;
  return (
    <>
      <ul className="ais">
        {providers
          .filter(({ id }) => id !== 'local' && id !== 'online')
          .map(({ id, isFound, ...rest }) => (
            <li key={id}>
              <i style={{ background: modelColor(id, null) }} />
              <b>{PROVIDER[id].program}</b>
              <span>{t(isFound ? 'ready' : 'notInstalled')}</span>
              {!isFound && (
                <a href={INSTALL[id]} target="_blank" rel="noreferrer">
                  {t('install')}
                </a>
              )}
              {hasSeveral(id) && (isFound || rest.accounts?.some((one) => one.isFound)) && (
                <AccountList provider={{ id, isFound, ...rest }} send={send} />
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
