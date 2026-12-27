import { useId, useState, type MouseEvent } from 'react';
import type { ProviderInfo, QuotaWindow } from '../shared/protocol.ts';
import { byAccount, useNameOf } from './accounts.ts';
import { formatDuration, formatPercent, PROVIDER, type Key } from './i18n.ts';
import { modelColor, moodOf, shadesOf } from './model.ts';
import { usePreferences } from './preferences.tsx';

/** Under this part, in percent, the end of the quota is near. */
const LOW = 10;
const WIDTH = 330;

const leftOf = ({ used }: QuotaWindow): number => Math.max(0, 100 - used);

function Bar({ left, color }: { left: number; color: string }) {
  return (
    <i className="bar">
      <i style={{ width: `${left}%`, background: color }} />
    </i>
  );
}

function Detail({ label, value, color }: { label: Key; value: QuotaWindow | null; color: string }) {
  const { language, t } = usePreferences();
  if (!value) return null;
  return (
    <li>
      <span>{t(label)}</span>
      <b>{formatPercent(leftOf(value), language)}</b>
      <Bar left={leftOf(value)} color={color} />
      {value.resetsAt !== null && (
        <small>
          {t('fullIn')} {formatDuration(value.resetsAt - Date.now(), language)}
        </small>
      )}
    </li>
  );
}

/** One short line for all the AIs. The details open with a click. */
export function Quotas({ providers }: { providers: ProviderInfo[] }) {
  const { language, t } = usePreferences();
  const id = useId();
  const nameOf = useNameOf();
  const [place, setPlace] = useState({ left: 0, top: 0 });
  const known = providers.flatMap((provider) => {
    const windows = [provider.quota?.fiveHour, provider.quota?.week].filter((one) => one != null);
    if (windows.length === 0) return [];
    // What runs out first is what stops the work.
    return [{ provider, left: Math.min(...windows.map(leftOf)) }];
  });
  if (known.length === 0) return null;

  const onClick = ({ currentTarget }: MouseEvent<HTMLButtonElement>): void => {
    const box = currentTarget.getBoundingClientRect();
    setPlace({
      left: Math.max(8, Math.min(box.left, innerWidth - WIDTH - 8)),
      top: box.bottom + 6,
    });
  };
  return (
    <>
      <button className="quotas" popoverTarget={id} title={t('quotaHelp')} onClick={onClick}>
        {known.map(({ provider, left }) => (
          <span key={provider.id} className={left < LOW ? 'low' : undefined}>
            {PROVIDER[provider.id].name}
            <Bar left={left} color={modelColor(provider.id, null)} />
            <b>{formatPercent(left, language)}</b>
          </span>
        ))}
      </button>
      <div className="quota-details" id={id} popover="auto" style={{ ...place, width: WIDTH }}>
        {known
          .flatMap(({ provider }) => byAccount(provider))
          .map(({ info, account }) => {
            const mood = moodOf(info);
            const color = modelColor(info.id, null);
            return (
              <section key={`${info.id} ${account?.id}`}>
                <h3>
                  {nameOf(info, account)}
                  {mood && <small>{t(mood)}</small>}
                </h3>
                <ul>
                  <Detail label="fiveHours" value={info.quota?.fiveHour ?? null} color={color} />
                  <Detail label="week" value={info.quota?.week ?? null} color={color} />
                </ul>
              </section>
            );
          })}
        <p className="shades" title={t('colorKey')}>
          {t('shadeLow')}
          <span aria-hidden="true">
            {known.map(({ provider: { id: brand } }) => (
              <span key={brand}>
                {shadesOf(brand).map((color) => (
                  <i key={color} style={{ background: color }} />
                ))}
              </span>
            ))}
          </span>
          {t('shadeHigh')}
        </p>
      </div>
    </>
  );
}
