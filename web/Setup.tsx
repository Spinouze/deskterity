import { useState } from 'react';
import { fromRef, ROUTED, suggestConfig, type Config } from '../shared/config.ts';
import type { ConfigState, ProviderInfo } from '../shared/protocol.ts';
import { AiList } from './AddAi.tsx';
import { ConfigEditor, ImportButton } from './ConfigEditor.tsx';
import { APPROVAL, LANGUAGES, TASK, type Language } from './i18n.ts';
import { LocalGuide } from './LocalGuide.tsx';
import logo from './logo.svg';
import { modelColor, modelLabel } from './model.ts';
import { isSignedOut } from './accounts.ts';
import { usePreferences } from './preferences.tsx';
import type { SendMessage } from './server.ts';

interface Props {
  providers: ProviderInfo[];
  settings: ConfigState;
  send: SendMessage;
}

function Summary({ config, providers }: { config: Config; providers: ProviderInfo[] }) {
  const { language, t } = usePreferences();
  return (
    <dl className="summary">
      {ROUTED.map((task) => {
        const choice = fromRef(config.models[task] ?? config.models.default);
        return [
          <dt key={task}>{TASK[task][language]}</dt>,
          <dd key={`${task}-model`} className="choice">
            <i style={{ background: modelColor(choice.provider, choice.model) }} />
            {modelLabel(providers, choice, t('defaultModel'))}
          </dd>,
        ];
      })}
      <dt>{t('approvals')}</dt>
      <dd>{APPROVAL[config.approvals].name[language]}</dd>
    </dl>
  );
}

/** The first start: the person, their AIs, then who does what. */
export function Setup({ providers, settings, send }: Props) {
  const { expert, language, change, t } = usePreferences();
  const [own, setOwn] = useState<Config | null>(null);
  const suggested = suggestConfig(providers);
  const config = own ?? suggested;
  const local = providers.find(({ id }) => id === 'local');
  const found = providers.filter(({ id, isFound }) => isFound && id !== 'online');
  const hasAi = found.length > 0;
  /** Somebody could answer now. */
  const isReady = found.some((info) => !isSignedOut(info));

  return (
    <div className="setup">
      <div className="welcome">
        <div className="brand">
          <img src={logo} alt="" />
          <span>
            <b>Desk</b>terity
          </span>
        </div>
        <h1>{t('setupWelcome')}</h1>
        <p>{t('setupText')}</p>

        <fieldset>
          <legend>{t('language')}</legend>
          {Object.entries(LANGUAGES).map(([code, name]) => (
            <button
              key={code}
              aria-pressed={code === language}
              onClick={() => change({ language: code as Language })}
            >
              <b>{name}</b>
            </button>
          ))}
        </fieldset>
        <fieldset>
          <legend>{t('level')}</legend>
          <button aria-pressed={!expert} onClick={() => change({ expert: false })}>
            <b>{t('simple')}</b>
          </button>
          <button aria-pressed={expert} onClick={() => change({ expert: true })}>
            <b>{t('expert')}</b>
          </button>
        </fieldset>

        <h2>{t('setupAis')}</h2>
        {!isReady && <p>{t('noAi')}</p>}
        <AiList providers={providers} send={send} />

        {local && (
          <details className="more" open={expert || local.isFound}>
            <summary>
              <b>{t('localTitle')}</b>
            </summary>
            <LocalGuide provider={local} send={send} />
          </details>
        )}

        <h2>{t('setupConfig')}</h2>
        {settings.problem !== null && (
          <p className="problem" role="alert">
            {t('configProblem')} {settings.file}
            {'\n'}
            {settings.problem}
          </p>
        )}
        <fieldset aria-label={t('setupConfig')}>
          <button aria-pressed={own === null} onClick={() => setOwn(null)}>
            <b>{t('doItForMe')}</b>
          </button>
          <button aria-pressed={own !== null} onClick={() => setOwn(config)}>
            <b>{t('doItMyself')}</b>
          </button>
        </fieldset>
        {own === null ? (
          hasAi && <Summary config={config} providers={providers} />
        ) : (
          <ConfigEditor config={own} providers={providers} onChange={setOwn} />
        )}
        <footer className="actions">
          <ImportButton onText={(yaml) => send({ type: 'import', yaml })} />
          <button
            className="button primary"
            disabled={!hasAi}
            onClick={() => send({ type: 'configure', config })}
          >
            {t('finish')}
          </button>
        </footer>
      </div>
    </div>
  );
}
