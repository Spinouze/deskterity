import { useContext, useEffect, useMemo, useRef } from 'react';
import { PLACES, type Phone, type PhoneKind, type Place, type Tunnel } from '../shared/protocol.ts';
import { formatWhen, type Key } from './i18n.ts';
import { PhonesContext } from './phone.ts';
import { usePreferences } from './preferences.tsx';
import { pathOf, qrOf } from './qr.ts';
import type { SendMessage } from './server.ts';
import { StartupSwitch } from './Startup.tsx';

/** What cameras need around a code to find it. */
const MARGIN = 4;

function QrImage({ text, label }: { text: string; label: string }) {
  const code = useMemo(() => qrOf(text), [text]);
  if (!code) return null;
  const size = code.length + MARGIN * 2;
  return (
    <svg
      className="qr"
      viewBox={`${-MARGIN} ${-MARGIN} ${size} ${size}`}
      role="img"
      aria-label={label}
    >
      <path d={pathOf(code)} />
    </svg>
  );
}

const KIND: Record<PhoneKind, Key> = {
  iphone: 'phoneIphone',
  ipad: 'phoneIpad',
  android: 'phoneAndroid',
  other: 'phoneOther',
};
const PLACE: Record<Place, { name: Key; help: Key }> = {
  home: { name: 'phoneHome', help: 'phoneHomeHelp' },
  anywhere: { name: 'phoneAnywhere', help: 'phoneAnywhereHelp' },
};

function PlaceChoice({ place, onChoose }: { place: Place; onChoose: (place: Place) => void }) {
  const { t } = usePreferences();
  return (
    <>
      <div className="segments" role="group" aria-label={t('phoneWhere')}>
        {PLACES.map((one) => (
          <button
            key={one}
            type="button"
            aria-pressed={one === place}
            onClick={() => onChoose(one)}
          >
            {t(PLACE[one].name)}
          </button>
        ))}
      </div>
      <p className="hint">{t(PLACE[place].help)}</p>
    </>
  );
}

/** What to do with the phone in hand, one gesture at a time. */
function Pairing({ door, account }: { door: string | null; account: string | null }) {
  const { t } = usePreferences();
  if (door === null) return <p className="problem">{t('phoneNoNetwork')}</p>;
  return (
    <div className="pairing">
      <QrImage text={door} label={t('phoneCode')} />
      <div>
        <ol>
          {account === null ? (
            <li>{t('phoneSameWifi')}</li>
          ) : (
            <>
              <li>{t('phoneGetTailscale')}</li>
              <li>
                {t('phoneSameAccount')} {account && <b>{account}</b>}
              </li>
            </>
          )}
          <li>{t('phoneScan')}</li>
          <li>{t('phoneTouch')}</li>
        </ol>
        <p className="hint">
          {t('phoneOnce')} {account === null && t('phoneFirewall')}
        </p>
      </div>
    </div>
  );
}

/** What is left to do before the phone finds this computer from anywhere. */
function Connecting({ tunnel }: { tunnel: Tunnel }) {
  const { t } = usePreferences();
  if (tunnel.state === 'failed') return <p className="problem">{t('tunnelFailed')}</p>;
  if (tunnel.state !== 'sign-in' && tunnel.state !== 'approve') {
    return <p role="status">{t('tunnelStarting')}</p>;
  }
  const isNew = tunnel.state === 'sign-in';
  return (
    <>
      <p>{t(isNew ? 'tunnelSignIn' : 'tunnelApprove')}</p>
      <div className="acts">
        <a
          className="button primary"
          href={isNew ? tunnel.url : 'https://login.tailscale.com/admin/machines'}
          target="_blank"
          rel="noreferrer"
        >
          {t(isNew ? 'tunnelConnect' : 'tunnelOpen')}
        </a>
      </div>
    </>
  );
}

function PhoneRow({ phone, onRemove }: { phone: Phone; onRemove: () => void }) {
  const { language, t } = usePreferences();
  const { kind, seenAt, isHere } = phone;
  return (
    <li>
      <span>
        <b>{t(KIND[kind])}</b>{' '}
        <small>
          {isHere
            ? t('phoneHere')
            : `${t('phoneSeen')} ${formatWhen(seenAt, Date.now(), language)}`}
        </small>
      </span>
      <button type="button" className="button" title={t('phoneRemoveHelp')} onClick={onRemove}>
        {t('remove')}
      </button>
    </li>
  );
}

/** Lets the person see their agents from a phone, and choose which ones may come in. */
export function PhoneSettings({ send }: { send: SendMessage }) {
  const { t } = usePreferences();
  const access = useContext(PhonesContext);
  const isInviting = access?.isInviting === true;
  // The code is worth something as long as the person looks at it.
  const leave = useRef<() => void>(() => undefined);
  leave.current = () => {
    if (isInviting) send({ type: 'phones', action: 'hide' });
  };
  useEffect(() => () => leave.current(), []);
  if (!access) return null;
  const { isOn, place, tunnel, phones, door } = access;
  const account = place === 'anywhere' && tunnel?.state === 'ready' ? tunnel.account : null;
  const isReady = place === 'home' || account !== null;
  return (
    <div className="phones">
      <section>
        <p className="hint">{t('phoneHelp')}</p>
        <label className="check">
          <input
            type="checkbox"
            checked={isOn}
            onChange={({ target }) =>
              send({ type: 'phones', action: target.checked ? 'on' : 'off' })
            }
          />
          {t('phoneAccess')}
        </label>
        {tunnel && (
          <PlaceChoice
            place={place}
            onChoose={(one) => send({ type: 'phone-place', place: one })}
          />
        )}
      </section>
      {isOn && (
        <section>
          {!isReady ? (
            tunnel && <Connecting tunnel={tunnel} />
          ) : isInviting ? (
            <Pairing door={door} account={account} />
          ) : (
            <div className="acts">
              <button
                type="button"
                className={phones.length === 0 ? 'button primary' : 'button'}
                onClick={() => send({ type: 'phones', action: 'invite' })}
              >
                {t('phoneAdd')}
              </button>
            </div>
          )}
        </section>
      )}
      {phones.length > 0 && (
        <section>
          <h3>{t('phoneAllowed')}</h3>
          <ul className="offers">
            {phones.map((phone) => (
              <PhoneRow
                key={phone.id}
                phone={phone}
                onRemove={() => send({ type: 'remove-phone', id: phone.id })}
              />
            ))}
          </ul>
          <p className="hint">{t('phoneLimits')}</p>
        </section>
      )}
      {isOn && (
        <>
          <section>
            <p className="hint">{t('phoneStays')}</p>
            <StartupSwitch send={send} />
          </section>
          {account !== null && (
            <section>
              <h3>{t('tunnelAccount')}</h3>
              <div className="acts">
                {account && <span>{account}</span>}
                <button
                  type="button"
                  className="button"
                  title={t('tunnelForgetHelp')}
                  onClick={() => send({ type: 'phones', action: 'forget' })}
                >
                  {t('tunnelForget')}
                </button>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
