import { useEffect, useState } from 'react';
import { quotaBack, takeover, type Config } from '../shared/config.ts';
import type { Conversation, ProviderInfo } from '../shared/protocol.ts';
import { formatDuration, formatSoon, PROVIDER } from './i18n.ts';
import { usePreferences } from './preferences.tsx';
import type { SendMessage } from './server.ts';

interface Props {
  conversation: Conversation;
  providers: ProviderInfo[];
  config: Config | null;
  send: SendMessage;
}

const MINUTE = 60_000;

/** The work stopped in the middle, without a quota or without Deskterity: the person says what next. */
export function Asleep({ conversation, providers, config, send }: Props) {
  const { language, t } = usePreferences();
  const { id, provider, wakesAt, isCut } = conversation;
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), MINUTE / 2);
    return () => clearInterval(timer);
  }, [id]);
  const { name } = PROVIDER[provider];
  const quota = providers.find((one) => one.id === provider)?.quota ?? null;
  const back = quotaBack(conversation, quota);
  const next = takeover(config?.fallbacks ?? [], providers, provider, now);
  const goOn = (how: 'relay' | 'again' | 'wait' | 'stay') => (): void => {
    send({ type: 'go-on', conversationId: id, how });
  };

  if (wakesAt !== undefined)
    return (
      <div className="asleep" role="status">
        <p>
          <b>{t('resumesAt').replace('{when}', formatSoon(wakesAt, now, language))}</b>
          <small>{t('resumesHelp')}</small>
        </p>
        <button type="button" className="button" onClick={goOn('stay')}>
          {t('cancel')}
        </button>
      </div>
    );
  if (isCut)
    return (
      <div className="asleep" role="status">
        <p>
          <b>{t('wasCut')}</b>
        </p>
        <button type="button" className="button primary" onClick={goOn('again')}>
          {t('goOn')}
        </button>
      </div>
    );
  const isBack = back !== null && back <= now;
  return (
    <div className="asleep" role="status">
      <p>
        <b>{t(isBack ? 'quotaIsBack' : 'quotaIsOut').replace('{name}', name)}</b>
        {back !== null && !isBack && (
          <small>{t('quotaBackIn').replace('{time}', formatDuration(back - now, language))}</small>
        )}
      </p>
      {isBack ? (
        <button type="button" className="button primary" onClick={goOn('again')}>
          {t('goOn')}
        </button>
      ) : (
        back !== null && (
          <button type="button" className="button" title={t('resumesHelp')} onClick={goOn('wait')}>
            {t('waitForQuota')}
          </button>
        )
      )}
      {next && !isBack && (
        <button type="button" className="button primary" onClick={goOn('relay')}>
          {t('goOnWith').replace('{name}', PROVIDER[next].name)}
        </button>
      )}
    </div>
  );
}
