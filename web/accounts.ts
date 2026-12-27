import { createContext, useContext } from 'react';
import {
  hasSeveral,
  seenBy,
  seenIn,
  type Account,
  type AccountChoice,
  type ProviderId,
  type ProviderInfo,
  type Several,
  type TerminalInfo,
} from '../shared/protocol.ts';
import { PROVIDER } from './i18n.ts';
import { usePreferences } from './preferences.tsx';

/** The AIs that sign in or are installed now. Null where none can be: on a phone. */
export const SignInsContext = createContext<TerminalInfo[] | null>(null);
export const useSignIns = (): TerminalInfo[] | null => useContext(SignInsContext);

/** Its program is here, but it waits for the person at the door. */
export const isSignedOut = ({ isOut, accounts }: ProviderInfo): boolean =>
  isOut === true || (accounts?.every(({ isIn }) => isIn === false) ?? false);

/** Those that can work. With a single one, there is nothing to choose. */
export function choicesOf(provider: ProviderInfo | undefined): Account[] {
  const ready = provider?.accounts?.filter(({ isFound }) => isFound) ?? [];
  return ready.length > 1 ? ready : [];
}

/** The accounts of a new conversation, until the person takes others. */
export const usualOf = (providers: ProviderInfo[]): AccountChoice =>
  Object.fromEntries(providers.flatMap(({ id, account }) => (account ? [[id, account]] : [])));

/** Every AI with the accounts that a conversation has. */
export const seenWith = (
  providers: ProviderInfo[],
  conversation: { accounts?: AccountChoice } | undefined,
): ProviderInfo[] => (conversation ? seenIn(providers, conversation.accounts) : providers);

/** The same AI once for each account that works, or only once. */
export const byAccount = (provider: ProviderInfo): { info: ProviderInfo; account?: Account }[] => {
  const own = choicesOf(provider);
  return own.length === 0
    ? [{ info: provider }]
    : own.map((account) => ({ info: seenBy(provider, account.id), account }));
};

/** Without a name of its own, the first account still needs one beside the others. */
export function useAccountName(): (account: Account) => string {
  const { t } = usePreferences();
  return ({ name }) => name || t('mainAccount');
}

/** "Claude", or "Claude, Travail" beside other accounts. */
export function useNameOf(): (info: ProviderInfo, account: Account | undefined) => string {
  const nameOf = useAccountName();
  return ({ id }, account) =>
    account ? `${PROVIDER[id].name}, ${nameOf(account)}` : PROVIDER[id].name;
}

/** The AIs among these for which the person can choose an account. */
export const withChoice = (
  providers: ProviderInfo[],
  used: ProviderId[],
): (ProviderInfo & { id: Several })[] =>
  providers.filter(
    (one): one is ProviderInfo & { id: Several } =>
      hasSeveral(one.id) && used.includes(one.id) && choicesOf(one).length > 0,
  );
