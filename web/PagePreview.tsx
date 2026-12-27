import { useState } from 'react';
import type { ClientMessage, Conversation, Preview, RunningApp } from '../shared/protocol.ts';
import { useOnPhone } from './phone.ts';
import { usePreferences } from './preferences.tsx';

/** A page may run its own programs, but cannot leave its frame or open windows. */
const SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-pointer-lock';

export type Send = (message: ClientMessage) => void;

const addressOf = (host: string, page = ''): string =>
  `http://${host}.localhost:${location.port}/${page.split('/').map(encodeURIComponent).join('/')}`;

interface FrameProps {
  address: string;
  version: string;
  title: string;
  isSmall?: boolean;
}

/** Keeps the former page until the new one is ready, so that nothing flashes. */
function Frame({ address, version, title, isSmall = false }: FrameProps) {
  const [ready, setReady] = useState(version);
  return (
    <span className={isSmall ? 'frame small' : 'frame'}>
      {[...new Set([ready, version])].map((one) => (
        <iframe
          key={`${address} ${one}`}
          className={one === version && one !== ready ? 'coming' : undefined}
          src={address}
          title={title}
          sandbox={SANDBOX}
          tabIndex={isSmall ? -1 : undefined}
          aria-hidden={isSmall}
          onLoad={() => one === version && setReady(version)}
        />
      ))}
    </span>
  );
}

/** The page as it is on the screen of a desk: to look at, not to touch. */
export function SmallPage({ preview }: { preview: Preview }) {
  const { t } = usePreferences();
  const { host, page, version } = preview;
  return <Frame isSmall address={addressOf(host, page)} version={version} title={t('page')} />;
}

/** The app as it is on the screen of a desk. */
export function SmallApp({ app: { host, version } }: { app: RunningApp }) {
  const { t } = usePreferences();
  return <Frame isSmall address={addressOf(host)} version={String(version)} title={t('app')} />;
}

/** These addresses only exist on the computer. */
function OnComputer() {
  const { t } = usePreferences();
  return (
    <div className="page">
      <div className="app-state">
        <p>{t('onComputer')}</p>
      </div>
    </div>
  );
}

const APP_STATE = {
  starting: 'appStarting',
  stopped: 'appStopped',
  failed: 'appFailed',
} as const;

interface AppViewProps {
  conversation: Conversation;
  app: RunningApp;
  send: Send;
}

/** The app that runs, to look at and to try. */
export function AppView({ conversation, app, send }: AppViewProps) {
  const { expert, t } = usePreferences();
  const isOnPhone = useOnPhone();
  const [turn, setTurn] = useState(0);
  const { command, host, output, status, version } = app;
  const address = addressOf(host);
  const conversationId = conversation.id;
  const turnTo = (isOn: boolean): void => send({ type: 'app', conversationId, isOn });
  const isWorking = conversation.agents.some(
    (agent) => agent.status === 'working' || agent.status === 'waiting',
  );

  if (isOnPhone) return <OnComputer />;
  return (
    <div className="page">
      <div className="page-bar">
        {expert && <span>{command}</span>}
        {status === 'running' && (
          <>
            <button className="button" onClick={() => setTurn(turn + 1)}>
              {t('reload')}
            </button>
            <a className="button" href={address} target="_blank" rel="noreferrer">
              {t('openPage')}
            </a>
          </>
        )}
        {status === 'running' || status === 'starting' ? (
          <button className="button" onClick={() => turnTo(false)}>
            {t('stopApp')}
          </button>
        ) : (
          <button className="button" onClick={() => turnTo(true)}>
            {t('startApp')}
          </button>
        )}
      </div>
      {status === 'running' ? (
        <Frame address={address} version={`${version}/${turn}`} title={t('app')} />
      ) : (
        <div className="app-state" role="status">
          <p>{t(APP_STATE[status])}</p>
          {status === 'failed' && (
            <>
              <button
                className="button primary"
                disabled={isWorking}
                onClick={() =>
                  send({
                    type: 'send',
                    conversationId,
                    text: `${t('repairApp')}\n\n\`\`\`\n${output}\n\`\`\``,
                  })
                }
              >
                {t('askRepair')}
              </button>
              <pre>{output}</pre>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** The page to look at and to try, with its own bar. */
export function PageView({ preview }: { preview: Preview }) {
  const { t } = usePreferences();
  const isOnPhone = useOnPhone();
  const { pages, host, onlineHost, version, needsInternet } = preview;
  const [chosen, setChosen] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(false);
  const [turn, setTurn] = useState(0);
  const page = chosen !== null && pages.includes(chosen) ? chosen : preview.page;
  const address = addressOf(isOnline ? onlineHost : host, page);

  if (isOnPhone) return <OnComputer />;
  return (
    <div className="page">
      <div className="page-bar">
        {pages.length > 1 ? (
          <select
            aria-label={t('page')}
            value={page}
            onChange={(event) => setChosen(event.target.value)}
          >
            {pages.map((one) => (
              <option key={one}>{one}</option>
            ))}
          </select>
        ) : (
          <span>{page}</span>
        )}
        <button className="button" onClick={() => setTurn(turn + 1)}>
          {t('reload')}
        </button>
        <a className="button" href={address} target="_blank" rel="noreferrer">
          {t('openPage')}
        </a>
      </div>
      {needsInternet.includes(page) && !isOnline && (
        <p className="page-note">
          <span>{t('pageOffline')}</span>
          <button className="button" onClick={() => setIsOnline(true)}>
            {t('pageOnline')}
          </button>
        </p>
      )}
      <Frame address={address} version={`${version}/${turn}`} title={page} />
    </div>
  );
}
