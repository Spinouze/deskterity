import type { ClientMessage, ProviderInfo } from '../shared/protocol.ts';
import { usePreferences } from './preferences.tsx';
import { useSearchAgain } from './LocalGuide.tsx';

interface Props {
  provider: ProviderInfo;
  send: (message: ClientMessage) => void;
}

/** The open models that are too large for a computer. Nothing is added without a click. */
export function OnlineGuide({ provider, send }: Props) {
  const { t } = usePreferences();
  useSearchAgain(send);
  const { online, models } = provider;
  if (!online) return null;
  const added = new Set(models.map(({ id }) => id));

  return (
    <div className="local">
      <p className="hint">{t('onlineHelp')}</p>
      {!online.hasEngine && <p className="hint">{t('localEngine')}</p>}
      {!online.hasServer && <p className="hint">{t('onlineNeedsOllama')}</p>}
      {online.signInUrl !== null && (
        <p className="step">
          {t('onlineSignIn')}
          <a className="button" href={online.signInUrl} target="_blank" rel="noreferrer">
            {t('signIn')}
          </a>
        </p>
      )}
      {online.hasServer && (
        <ul className="offers">
          {online.offers.map(({ model, name, maker }) => {
            const isAdded = added.has(`ollama/${model}`);
            return (
              <li key={model}>
                <span>
                  <b>{name}</b> <small>{maker}</small>
                </span>
                <button
                  type="button"
                  className="button"
                  aria-label={`${t(isAdded ? 'remove' : 'modelAdd')} ${name}`}
                  onClick={() => send({ type: isAdded ? 'remove-model' : 'pull-model', model })}
                >
                  {t(isAdded ? 'remove' : 'modelAdd')}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <a href="https://ollama.com/pricing" target="_blank" rel="noreferrer">
        {t('onlinePrices')}
      </a>
    </div>
  );
}
