import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  accountIn,
  MAIN_ACCOUNT,
  SEVERAL,
  type AccountMessage,
  type ErrorCode,
  type ProviderId,
  type Several,
} from '../shared/protocol.ts';
import { SIGN_IN, signOut, type Accounts } from './accounts.ts';
import type { MediaStore } from './media.ts';
import { keepNotes } from './outside.ts';
import type { Pages, Send } from './pages.ts';
import { note } from './providers.ts';
import type { Session } from './session.ts';
import type { Terminals } from './terminals.ts';
import type { Workforce } from './workforce.ts';

/** The program may want to tell its own server first. */
const SIGN_OUT_MS = 15_000;
const run = promisify(execFile);

interface AccountDeskOptions {
  accounts?: Accounts;
  terminals?: Terminals;
  media: MediaStore;
  workforce: Workforce;
  pages: Pages;
  sessions: () => Session[];
  /** How an AI starts with an account. */
  startWith: (id: ProviderId, account: string) => Parameters<Session['loseAccount']>[3];
}

/** The accounts of each AI. Its own program signs in: Deskterity never sees a password. */
export class AccountDesk {
  private readonly options: AccountDeskOptions;

  constructor(options: AccountDeskOptions) {
    this.options = options;
  }

  async receive(message: AccountMessage, send: Send): Promise<ErrorCode | undefined> {
    const { accounts, workforce } = this.options;
    if (!accounts || send.isPhone) return 'account-refused';
    const { provider } = message;
    if (message.type === 'account-add') {
      const made = await accounts.add(provider, message.name);
      if (!made) return 'account-refused';
      this.settle(provider);
      return this.signIn(provider, made.id, send);
    }
    const { account } = message;
    const { info } = workforce.provider(provider);
    const known = info.accounts?.find(({ id }) => id === account);
    if (!known) return 'invalid-request';
    switch (message.type) {
      case 'account-sign-in':
        // The one that the person already had is left alone: another sign-in would take its place.
        if (account === MAIN_ACCOUNT && known.isIn === true) return 'invalid-request';
        return this.signIn(provider, account, send);
      case 'account-edit': {
        const { name, price } = message;
        await accounts.edit(provider, account, {
          ...(name === undefined ? {} : { name }),
          ...(price === undefined ? {} : { price }),
        });
        break;
      }
      case 'account-use':
        if (!known.isFound) return 'agent-missing';
        await accounts.use(provider, account);
        break;
      case 'account-remove': {
        const problem = await this.remove(accounts, provider, account);
        if (problem) return problem;
        break;
      }
    }
    this.settle(provider);
    return undefined;
  }

  /** The accounts of an AI changed: everybody sees it. */
  settle(id: Several): void {
    const { accounts, media, workforce } = this.options;
    for (const { folder } of accounts?.folders(id) ?? []) {
      if (id === 'codex') media.lookIn(path.join(folder, 'generated_images'));
      else keepNotes(folder);
    }
    workforce.provider(id).recount?.();
    this.tell(id);
  }

  /** An account may have left while this conversation was put away. */
  checkIn(session: Session): void {
    for (const id of SEVERAL) {
      const account = accountIn(session.log.conversation.accounts, id);
      if (!this.options.workforce.knowsAccounts({ [id]: account }))
        this.leave(session, id, account);
    }
  }

  private tell(id: Several): void {
    const { workforce, pages } = this.options;
    pages.broadcast({ type: 'provider', provider: workforce.provider(id).info });
  }

  /** The program of the AI does it by itself. Deskterity only learns whether it worked. */
  private async signIn(
    provider: Several,
    account: string,
    send: Send,
  ): Promise<ErrorCode | undefined> {
    const { accounts, terminals, workforce } = this.options;
    const { info, find, discover } = workforce.provider(provider);
    const file = find?.() ?? null;
    if (file === null) return 'agent-missing';
    if (!accounts || !terminals) return 'terminal-refused';
    const tell = (): void => this.tell(provider);
    const onEnd = (): void => {
      if (!accounts.find(provider, account)) return;
      note(info, account, { isIn: null });
      tell();
      discover(account)
        .catch((error: unknown) => {
          console.error('Deskterity:', error);
          note(info, account, { isIn: false });
        })
        .finally(tell);
    };
    note(info, account, { isIn: null });
    tell();
    const problem = await terminals.signIn(
      {
        who: { provider, account },
        file,
        args: SIGN_IN[provider],
        folder: accounts.folderOf(provider, account) ?? os.homedir(),
        env: accounts.around(provider, account, process.env),
        onEnd,
      },
      send,
    );
    if (problem) onEnd();
    return problem;
  }

  /** Its conversations stay here, and go on with the usual account. */
  private async remove(
    accounts: Accounts,
    provider: Several,
    account: string,
  ): Promise<ErrorCode | undefined> {
    if (account === MAIN_ACCOUNT) return 'invalid-request';
    const sessions = this.options.sessions();
    const isAtWork = sessions.some(
      ({ log }) => log.isBusy && accountIn(log.conversation.accounts, provider) === account,
    );
    if (isAtWork) return 'account-busy';
    this.options.terminals?.leaveSignIn({ provider, account });
    for (const session of sessions) this.leave(session, provider, account);
    const file = this.options.workforce.provider(provider).find?.() ?? null;
    const env = accounts.around(provider, account, process.env);
    const args = signOut(provider);
    if (file !== null && args !== null)
      await run(file, args, { env, timeout: SIGN_OUT_MS, windowsHide: true }).catch(
        (error: unknown) => console.error('Deskterity:', error),
      );
    await accounts.remove(provider, account);
    return undefined;
  }

  private leave(session: Session, provider: Several, account: string): void {
    const { next } = session.log.conversation;
    if (next?.accounts && accountIn(next.accounts, provider) === account) delete next.accounts;
    const usual = this.options.accounts?.usual(provider) ?? MAIN_ACCOUNT;
    const other = usual === account ? MAIN_ACCOUNT : usual;
    session.loseAccount(provider, account, other, this.options.startWith(provider, other));
  }
}
