import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  accountIn,
  MAIN_ACCOUNT,
  MAX_ACCOUNTS,
  type Account,
  type AccountChoice,
  type ProviderId,
  type ProviderInfo,
  type Several,
} from '../shared/protocol.ts';
import { choicesOf, useAccountName, useSignIns, withChoice } from './accounts.ts';
import { copyText } from './clipboard.ts';
import type { Console } from './console.ts';
import { linkIn } from './consoles.ts';
import { PROVIDER } from './i18n.ts';
import { usePreferences } from './preferences.tsx';
import type { SendMessage } from './server.ts';
import { useSure } from './Sure.tsx';
import { TerminalScreen } from './Terminals.tsx';
import { Window } from './Window.tsx';

type Owner = ProviderInfo & { id: Several };

interface SelectProps {
  providers: ProviderInfo[];
  /** The AIs that are about to work. */
  used: ProviderId[];
  chosen: AccountChoice;
  onChange: (chosen: AccountChoice) => void;
}

/** Which account works, for each AI that has several. Nothing for the others. */
export function AccountSelects({ providers, used, chosen, onChange }: SelectProps) {
  const { t } = usePreferences();
  const nameOf = useAccountName();
  const shown = withChoice(providers, used);
  return shown.map((provider) => {
    const { id } = provider;
    const label = shown.length > 1 ? `${t('account')} ${PROVIDER[id].name}` : t('account');
    const value = accountIn(chosen, id);
    const ready = choicesOf(provider);
    const lost = ready.some((one) => one.id === value)
      ? undefined
      : provider.accounts?.find((one) => one.id === value);
    return (
      <label key={id}>
        <small>{label}</small>
        <select
          value={value}
          title={t('accountHelp')}
          onChange={({ target }) => onChange({ ...chosen, [id]: target.value })}
        >
          {ready.map((one) => (
            <option key={one.id} value={one.id}>
              {nameOf(one)}
            </option>
          ))}
          {lost && (
            <option value={lost.id} disabled>
              {nameOf(lost)} ({t('accountOut').toLowerCase()})
            </option>
          )}
        </select>
      </label>
    );
  });
}

interface SignInProps {
  provider: Owner;
  /** Null to add one. */
  account: string | null;
  send: SendMessage;
  onClose: () => void;
}

/** The official program signs in by itself, in its own console. Deskterity only shows it. */
export function SignIn({ provider, account, send, onClose }: SignInProps) {
  const { t } = usePreferences();
  const nameOf = useAccountName();
  const dialog = useRef<HTMLDialogElement>(null);
  const screen = useRef<Console | null>(null);
  const [isCopied, setIsCopied] = useState(false);
  const { id, accounts = [] } = provider;
  const [known] = useState(() => new Set(accounts.map((one) => one.id)));
  const [name, setName] = useState(
    t('accountNumber').replace('{number}', String(accounts.length + 1)),
  );
  const [isAsked, setIsAsked] = useState(false);
  const own = accounts.find((one) => (account === null ? !known.has(one.id) : one.id === account));
  const running = useSignIns()?.find(
    ({ signIn }) => signIn?.provider === id && signIn.account === own?.id,
  );
  const { program } = PROVIDER[id];
  const say = (words: string): string => words.replaceAll('{name}', program);
  const twin = accounts.find(
    (one) => one.id !== own?.id && one.isIn === true && one.email && one.email === own?.email,
  );
  const signIn = (): void => {
    if (own) send({ type: 'account-sign-in', provider: id, account: own.id });
  };
  // Already asked for by the button that opened this window.
  useEffect(() => {
    if (account !== null) signIn();
  }, []);
  // Closed in the middle, the program must not wait for ever.
  const last = useRef(running);
  last.current = running;
  const leave = (): void => {
    if (last.current) send({ type: 'terminal-close', terminalId: last.current.id });
    onClose();
  };

  const close = (isMain: boolean) => (
    <button
      type="button"
      className={isMain ? 'button primary' : 'button'}
      onClick={() => dialog.current?.close()}
    >
      {t(isMain ? 'close' : 'cancel')}
    </button>
  );
  const body = (): ReactNode => {
    if (!own)
      return (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim() === '') return;
            setIsAsked(send({ type: 'account-add', provider: id, name: name.trim() }));
          }}
        >
          <label>
            {t('accountName')}
            <input
              autoFocus
              value={name}
              maxLength={40}
              onFocus={({ currentTarget }) => currentTarget.select()}
              onChange={({ target }) => setName(target.value)}
            />
          </label>
          <p>{say(t('accountHow'))}</p>
          <div className="actions">
            {close(false)}
            <button className="button primary" disabled={isAsked || name.trim() === ''}>
              {t('goOn')}
            </button>
          </div>
        </form>
      );
    if (running)
      return (
        <>
          <p>{t('accountPage')}</p>
          <div className="acts">
            <button
              type="button"
              className="button"
              onClick={() => {
                const link = linkIn(screen.current?.read() ?? '');
                if (link !== null) void copyText(link).then(setIsCopied);
              }}
            >
              {t(isCopied ? 'copied' : 'copyLink')}
            </button>
          </div>
          <TerminalScreen
            key={running.id}
            terminalId={running.id}
            label={program}
            online
            send={send}
            onReady={(ready) => {
              screen.current = ready;
              ready?.focus();
            }}
          />
          <p className="hint">{say(t('accountCode'))}</p>
        </>
      );
    if (own.isIn === null) return <p role="status">{t('oneMoment')}</p>;
    if (!own.isIn)
      return (
        <>
          <p role="status">{t('accountMissed')}</p>
          <div className="actions">
            {close(false)}
            <button type="button" className="button primary" onClick={signIn}>
              {t('retry')}
            </button>
          </div>
        </>
      );
    return (
      <>
        <p role="status">
          <b>{t('accountIsIn').replace('{name}', nameOf(own))}</b>
          {own.email && ` ${own.email}`}
        </p>
        <p className={twin ? 'problem' : 'hint'}>
          {twin ? t('accountTwin').replace('{name}', nameOf(twin)) : t('accountNext')}
        </p>
        <div className="actions">
          {twin && (
            <button type="button" className="button" onClick={signIn}>
              {t('changeAccount')}
            </button>
          )}
          {close(true)}
        </div>
      </>
    );
  };

  const title = t(account === null ? 'addAccountTo' : 'signInTo');
  return (
    <Window ref={dialog} title={say(title)} className="sign-in" onClose={leave}>
      {body()}
    </Window>
  );
}

interface RowProps {
  provider: Owner;
  account: Account;
  send: SendMessage;
  onSignIn: () => void;
}

function Row({ provider, account, send, onSignIn }: RowProps) {
  const { t } = usePreferences();
  const { ask, sure } = useSure();
  const nameOf = useAccountName();
  const [isNaming, setIsNaming] = useState(false);
  const { id } = provider;
  const name = nameOf(account);
  const about = { provider: id, account: account.id };
  return (
    <li>
      {isNaming ? (
        <input
          autoFocus
          aria-label={t('accountName')}
          defaultValue={name}
          maxLength={40}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.currentTarget.value = name;
            event.currentTarget.blur();
          }}
          onBlur={({ currentTarget }) => {
            const next = currentTarget.value.trim();
            setIsNaming(false);
            if (next !== '' && next !== name) send({ type: 'account-edit', ...about, name: next });
          }}
        />
      ) : (
        <label>
          <input
            type="radio"
            name={`account-${id}`}
            checked={provider.account === account.id}
            disabled={!account.isFound}
            onChange={() => send({ type: 'account-use', ...about })}
          />
          <span>
            <b>{name}</b>
            <small>
              {account.isIn === null
                ? t('oneMoment')
                : account.isIn
                  ? (account.email ?? t('ready'))
                  : t('accountOut')}
            </small>
          </span>
        </label>
      )}
      <span className="acts">
        {account.isIn === false && (
          <button type="button" className="button" onClick={onSignIn}>
            {t('signIn')}
          </button>
        )}
        {!isNaming && (
          <button type="button" className="quiet" onClick={() => setIsNaming(true)}>
            {t('rename')}
          </button>
        )}
        {account.id !== MAIN_ACCOUNT && (
          <button
            type="button"
            className="quiet"
            onClick={() =>
              ask({
                text: t('removeAccount').replace('{name}', name),
                yes: t('remove'),
                onYes: () => send({ type: 'account-remove', ...about }),
              })
            }
          >
            {t('remove')}
          </button>
        )}
      </span>
      {sure}
    </li>
  );
}

/** The accounts of one AI, and which one new conversations take. */
export function AccountList({ provider, send }: { provider: Owner; send: SendMessage }) {
  const { t } = usePreferences();
  const canAdd = useSignIns() !== null;
  /** Null: another one. */
  const [signing, setSigning] = useState<{ account: string | null } | null>(null);
  const { accounts = [] } = provider;
  const [main] = accounts;
  if (!canAdd || !main) return null;
  // Alone and at work, it needs no line of its own.
  const isListed = accounts.length > 1 || main.isIn === false;
  return (
    <>
      {accounts.length < MAX_ACCOUNTS && (
        <button type="button" className="button" onClick={() => setSigning({ account: null })}>
          {t('addAccount')}
        </button>
      )}
      {isListed && (
        <div className="accounts">
          {accounts.length > 1 && <p className="hint">{t('accountForNew')}</p>}
          <ul>
            {accounts.map((account) => (
              <Row
                key={account.id}
                provider={provider}
                account={account}
                send={send}
                onSignIn={() => setSigning({ account: account.id })}
              />
            ))}
          </ul>
        </div>
      )}
      {signing && (
        <SignIn {...signing} provider={provider} send={send} onClose={() => setSigning(null)} />
      )}
    </>
  );
}
