import { useState } from 'react';
import type { Config } from '../shared/config.ts';
import { isSubscribed, PLANS, planPrice, type Subscribed } from '../shared/prices.ts';
import {
  hasSeveral,
  MAIN_ACCOUNT,
  type Account,
  type ClientMessage,
  type ProviderInfo,
  type QuotaWindow,
  type Spent,
} from '../shared/protocol.ts';
import { byAccount, useNameOf } from './accounts.ts';
import {
  formatAbout,
  formatCost,
  formatDuration,
  formatPercent,
  PROVIDER,
  type Key,
} from './i18n.ts';
import { modelColor, modelName, worthOf } from './model.ts';
import { useOnPhone } from './phone.ts';
import { usePreferences } from './preferences.tsx';

/** One quota: what is left of it, and what that is worth. */
function Gauge({
  label,
  quota,
  spent,
  color,
}: {
  label: Key;
  quota: QuotaWindow | null | undefined;
  /** In dollars, since this quota began. */
  spent: number | null;
  color: string;
}) {
  const { language, t } = usePreferences();
  if (!quota) return null;
  const left = Math.max(0, 100 - quota.used);
  const worth = worthOf(quota, spent);
  return (
    <li>
      <span>{t(label)}</span>
      <b>
        {formatPercent(left, language)} {t('remaining')}
      </b>
      <i className="bar">
        <i style={{ width: `${left}%`, background: color }} />
      </i>
      {worth && (
        <small>
          {`${t('roughly')} ${formatAbout(worth.left, language)} ${t('outOf')} ${formatAbout(worth.whole, language)}`}
        </small>
      )}
      {quota.resetsAt !== null && quota.resetsAt > Date.now() && (
        <small>
          {t('refillsIn')} {formatDuration(quota.resetsAt - Date.now(), language)}
        </small>
      )}
    </li>
  );
}

/** What the person pays each month. The program often tells the plan, but not always its size. */
function PlanChoice({
  id,
  price,
  onChange,
}: {
  id: Subscribed;
  price: number | null;
  onChange: (price: number) => void;
}) {
  const { language, t } = usePreferences();
  const [isTyping, setIsTyping] = useState(false);
  const plans: readonly { name: string; price: number }[] = PLANS[id];
  const isKnown = plans.some((plan) => plan.price === price);
  if (isTyping) {
    return (
      <input
        type="number"
        min={0}
        max={10_000}
        step="any"
        autoFocus
        aria-label={t('planAmount')}
        placeholder={t('planAmount')}
        defaultValue={price ?? undefined}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
        onBlur={({ currentTarget: { value, valueAsNumber, validity } }) => {
          setIsTyping(false);
          if (value !== '' && validity.valid) onChange(valueAsNumber);
        }}
      />
    );
  }
  return (
    <select
      aria-label={`${t('subscription')}, ${PROVIDER[id].name}`}
      value={price ?? ''}
      onChange={({ target: { value } }) =>
        value === 'other' ? setIsTyping(true) : onChange(Number(value))
      }
    >
      {price === null && <option value="">{t('choosePlan')}</option>}
      {plans.map((plan) => (
        <option key={plan.name} value={plan.price}>
          {plan.name}, {formatAbout(plan.price, language)}
        </option>
      ))}
      {price !== null && !isKnown && <option value={price}>{formatAbout(price, language)}</option>}
      <option value="other">{t('otherAmount')}</option>
    </select>
  );
}

interface CardProps {
  provider: ProviderInfo;
  /** One of several. */
  account: Account | undefined;
  spent: Spent | undefined;
  config: Config | null;
  onPlan: (id: Subscribed, price: number, account: string | undefined) => void;
}

function Card({ provider, account, spent, config, onPlan }: CardProps) {
  const { language, t } = usePreferences();
  const nameOf = useNameOf();
  const isOnPhone = useOnPhone();
  const { id, quota, billing, plan } = provider;
  const color = modelColor(id, null);
  const month = spent?.month ?? [];
  const api = month.reduce((total, { cost }) => total + (cost ?? 0), 0);
  const subscription = isSubscribed(id) && billing !== 'api' ? id : null;
  // The settings only hold the price of the first one.
  const isAdded = account !== undefined && account.id !== MAIN_ACCOUNT;
  const told = subscription && (isAdded ? account.price : config?.plans?.[subscription]);
  const price = subscription && (told ?? planPrice(id, plan));
  // Only these two note all their work on the computer, whatever app asked for it.
  const isWhole = id === 'claude' || id === 'codex';
  const gain = price === null ? 0 : api - price;
  return (
    <section>
      <h4>
        <i style={{ background: color }} />
        {nameOf(provider, account)}
      </h4>
      {quota && (
        <ul>
          <Gauge
            label="fiveHours"
            quota={quota.fiveHour}
            spent={spent?.fiveHour ?? null}
            color={color}
          />
          <Gauge label="week" quota={quota.week} spent={spent?.week ?? null} color={color} />
        </ul>
      )}
      <dl>
        <div className="head">
          <dt>{t('lastMonth')}</dt>
        </div>
        <div>
          <dt>{t('withApi')}</dt>
          <dd>{spent ? formatCost(api, language) : '…'}</dd>
        </div>
        {subscription && (
          <div>
            <dt>{t('subscription')}</dt>
            <dd>
              {isOnPhone || !config ? (
                price === null ? (
                  t('unknownPrice')
                ) : (
                  formatCost(price, language)
                )
              ) : (
                <PlanChoice
                  id={subscription}
                  price={price}
                  onChange={(value) => onPlan(subscription, value, account?.id)}
                />
              )}
            </dd>
          </div>
        )}
        {spent && price !== null && (gain > 0 || isWhole) && (
          <div className={gain > 0 ? 'gain' : undefined}>
            <dt>{t(gain > 0 ? 'planSaves' : 'apiSaves')}</dt>
            <dd>{formatCost(Math.abs(gain), language)}</dd>
          </div>
        )}
      </dl>
      {!isWhole && <p className="hint">{t('onlyHere')}</p>}
      {month.length > 0 && (
        <details>
          <summary>{t('byModel')}</summary>
          <dl>
            {month.map(({ model, cost }) => (
              <div key={model}>
                <dt>{modelName(id, model || null)}</dt>
                <dd>{cost === null ? t('unknownPrice') : formatCost(cost, language)}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </section>
  );
}

interface Props {
  providers: ProviderInfo[];
  spent: Spent[] | null;
  config: Config | null;
  send: (message: ClientMessage) => unknown;
}

/** Each AI: its quotas, what they are worth, and whether the subscription is a good deal. */
export function QuotaCards({ providers, spent, config, send }: Props) {
  const { t } = usePreferences();
  const shown = providers
    .filter(
      ({ id, quota }) =>
        id !== 'local' && (quota || spent?.some(({ provider }) => provider === id)),
    )
    .flatMap(byAccount);
  if (shown.length === 0) return null;
  const onPlan: CardProps['onPlan'] = (id, price, account = MAIN_ACCOUNT) => {
    if (account !== MAIN_ACCOUNT && hasSeveral(id)) {
      send({ type: 'account-edit', provider: id, account, price });
    } else if (config) {
      send({ type: 'configure', config: { ...config, plans: { ...config.plans, [id]: price } } });
    }
  };
  return (
    <>
      <div className="quota-cards">
        {shown.map(({ info, account }) => (
          <Card
            key={`${info.id} ${account?.id}`}
            provider={info}
            account={account}
            spent={spent?.find(
              (one) =>
                one.provider === info.id &&
                (!account || (one.account ?? MAIN_ACCOUNT) === account.id),
            )}
            config={config}
            onPlan={onPlan}
          />
        ))}
      </div>
      <p className="hint">{t('worthHelp')}</p>
    </>
  );
}
