import { useEffect, useState, type FormEvent } from 'react';
import type { ClientMessage, ProviderInfo } from '../shared/protocol.ts';
import { formatSize, INSTALL } from './i18n.ts';
import { usePreferences } from './preferences.tsx';
import { useSure } from './Sure.tsx';

/** Ollama may be installed while the page is open: it is then found alone. */
const LOOK_AGAIN_MS = 4000;

interface Props {
  provider: ProviderInfo;
  send: (message: ClientMessage) => void;
}

export function useSearchAgain(send: Props['send']): void {
  useEffect(() => {
    const timer = setInterval(() => send({ type: 'discover', only: 'local' }), LOOK_AGAIN_MS);
    return () => clearInterval(timer);
  }, [send]);
}

/** One step at a time towards an AI that runs on this computer. */
export function LocalGuide({ provider, send }: Props) {
  const { expert, language, t } = usePreferences();
  const [name, setName] = useState('');
  const { ask, sure } = useSure();
  useSearchAgain(send);

  const { local, models } = provider;
  if (!local) return null;
  const { hasEngine, servers, suggestion, offers, download, ignored } = local;
  const hasOllama = servers.includes('Ollama');
  const isHere = (model: string): boolean => models.some(({ id }) => id === `ollama/${model}`);
  const isAdvised = suggestion !== null && !isHere(suggestion.model);
  const others = offers.filter(({ model }) => model !== suggestion?.model || isHere(model));
  const pull = (model: string): void => send({ type: 'pull-model', model });
  const remove = (model: string, title: string): void =>
    ask({
      text: t('confirmRemoveModel'),
      yes: `${t('modelRemove')} ${title}`,
      onYes: () => send({ type: 'remove-model', model }),
    });
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    // People paste the whole address, or the command of the site.
    pull(name.trim().replace(/^(?:ollama (?:run|pull) )?(?:https?:\/\/)?/, ''));
    setName('');
  };

  return (
    <div className="local">
      {sure}
      {models.length === 0 && <p className="hint">{t('localHelp')}</p>}
      {!hasEngine && (
        <p className="step">
          {t('localEngine')}
          <a className="button" href={INSTALL.codex} target="_blank" rel="noreferrer">
            {t('install')}
          </a>
        </p>
      )}
      {servers.length === 0 && (
        <p className="step">
          {t('localInstall')}
          <a className="button" href={INSTALL.local} target="_blank" rel="noreferrer">
            {t('localGet')}
          </a>
        </p>
      )}
      {models.length > 0 && (
        <p>
          {t('localReady')}{' '}
          <b>
            {models
              .map((one) => (one.onlyTalks ? `${one.name} (${t('onlyTalks')})` : one.name))
              .join(', ')}
          </b>
          {models.some(({ onlyTalks }) => onlyTalks) && <small>{t('onlyTalksHelp')}</small>}
        </p>
      )}
      {download && (
        <div className="download">
          <span>
            {download.model} {download.percent} %
          </span>
          <progress max={100} value={download.percent} aria-label={download.model} />
          {download.problem !== null && (
            <p className="problem" role="alert">
              {t(/not exist|not found/i.test(download.problem) ? 'localOwnMissing' : 'localFailed')}{' '}
              {expert && download.problem}
            </p>
          )}
          <div className="actions">
            {download.problem !== null && (
              <button type="button" className="button" onClick={() => pull(download.model)}>
                {t('retry')}
              </button>
            )}
            <button type="button" className="button" onClick={() => send({ type: 'cancel-pull' })}>
              {t('cancel')}
            </button>
          </div>
        </div>
      )}
      {!download && hasOllama && isAdvised && (
        <p className="step">
          <span>
            {t('localAdvice')} <b>{suggestion.model}</b>
            {suggestion.isSlow && <small>{t('localSlow')}</small>}
          </span>
          <button type="button" className="button" onClick={() => pull(suggestion.model)}>
            {t('download')} ({formatSize(suggestion.size, language)})
          </button>
        </p>
      )}
      {suggestion === null && models.length === 0 && (
        <p className="problem">{t('localTooSmall')}</p>
      )}
      {hasOllama && others.length > 0 && (
        <details>
          <summary title={t('localMoreHelp')}>{t('localMore')}</summary>
          <ul className="offers">
            {others.map(({ model, name: title, maker, size, isSlow }) => (
              <li key={model}>
                <span>
                  <b>{title}</b>{' '}
                  <small>
                    {maker}
                    {isSlow && `, ${t('localSlowTag')}`}
                  </small>
                </span>
                {isHere(model) ? (
                  <button
                    type="button"
                    className="button"
                    aria-label={`${t('modelRemove')} ${title}`}
                    onClick={() => remove(model, title)}
                  >
                    {t('modelRemove')}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="button"
                    disabled={download !== null}
                    aria-label={`${t('download')} ${title}`}
                    onClick={() => pull(model)}
                  >
                    {t('download')} ({formatSize(size, language)})
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {expert && ignored > 0 && (
        <p className="hint">
          {t('localIgnored')} {ignored}
        </p>
      )}
      {hasOllama && !download && (
        <details>
          <summary>{t('localOwn')}</summary>
          <p className="hint">{t('localOwnHelp')}</p>
          <form className="other-model" onSubmit={submit}>
            <input
              aria-label={t('localOther')}
              placeholder={t('localOther')}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            <button className="button" disabled={!name.trim()}>
              {t('download')}
            </button>
          </form>
        </details>
      )}
    </div>
  );
}
