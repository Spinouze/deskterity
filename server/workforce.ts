import { canJoin, strengthOf, type Means, type ModelChoice } from '../shared/config.ts';
import {
  accountIn,
  DEFAULT_MODEL,
  MAIN_ACCOUNT,
  seenBy,
  seenIn,
  SEVERAL,
  type AccountChoice,
  type Conversation,
  type ErrorCode,
  type ProviderId,
  type ProviderInfo,
  type Teammate,
} from '../shared/protocol.ts';
import { DIRECT, GOOGLE_API, OWN_CARD } from '../shared/services.ts';
import type { Accounts } from './accounts.ts';
import type { Films } from './films.ts';
import type { Provider, Providers } from './providers.ts';
import type { ToolHub } from './tools.ts';
import type { Vault } from './vault.ts';

interface WorkforceOptions {
  providers: Providers;
  accounts?: Accounts;
  tools: ToolHub;
  vault: Vault;
  films?: Films;
}

/** Who can work now: the AIs with the accounts of the person, the tools, and what makes media. */
export class Workforce {
  private readonly options: WorkforceOptions;

  constructor(options: WorkforceOptions) {
    this.options = options;
  }

  provider(id: ProviderId): Provider {
    return this.options.providers[id];
  }

  get infos(): ProviderInfo[] {
    return Object.values(this.options.providers).map(({ info }) => info);
  }

  /** Everybody who can work now. */
  get means(): Means {
    return { providers: this.infos, tools: this.options.tools.infos, direct: this.direct };
  }

  /** Those who make media without another AI or a tool, and can work now. */
  get direct(): string[] {
    const { vault, films } = this.options;
    return [
      ...(films?.isReady ? [OWN_CARD] : []),
      ...(vault.key(GOOGLE_API) === null ? [] : [GOOGLE_API]),
    ];
  }

  /** For small texts: a fast AI, of the brand that has the most quota left. */
  get lightest(): ModelChoice | null {
    const now = Date.now();
    const ready = this.means.providers.filter((info) => canJoin(info, now));
    const choices = ready
      .flatMap(({ id, models, quota }) => {
        const model = models.find((one) => strengthOf(id, one.id) === 'light' && !one.isOlder);
        return model ? [{ provider: id, model: model.id, used: quota?.fiveHour?.used ?? 0 }] : [];
      })
      .toSorted((a, b) => a.used - b.used);
    const [first] = choices;
    if (first) return { provider: first.provider, model: first.model };
    return ready[0] ? { provider: ready[0].id, model: DEFAULT_MODEL } : null;
  }

  /** An AI, with the account that a conversation chose. */
  infoOf(id: ProviderId, accounts: AccountChoice | undefined): ProviderInfo {
    return seenBy(this.provider(id).info, accountIn(accounts, id));
  }

  meansFor(accounts: AccountChoice | undefined): Means {
    const { means } = this;
    return { ...means, providers: seenIn(means.providers, accounts) };
  }

  canWork(conversation: Conversation, provider = conversation.provider): boolean {
    return this.infoOf(provider, conversation.accounts).isFound;
  }

  knowsAccounts(chosen: AccountChoice = {}): boolean {
    return SEVERAL.every((id) => {
      const wanted = accountIn(chosen, id);
      return wanted === MAIN_ACCOUNT || this.options.accounts?.find(id, wanted) !== undefined;
    });
  }

  /** What a new conversation writes down: what the person chose, or else the usual ones. */
  accountsFor(chosen: AccountChoice = {}): AccountChoice {
    const { accounts } = this.options;
    const all = SEVERAL.flatMap((id) => {
      const own = chosen[id];
      // A planned request may name an account that is gone since.
      const isKnown = own !== undefined && accounts?.find(id, own) !== undefined;
      const account = isKnown ? own : (accounts?.usual(id) ?? MAIN_ACCOUNT);
      return account === MAIN_ACCOUNT ? [] : [[id, account] as const];
    });
    return Object.fromEntries(all);
  }

  /** Only programs, models and tools that are here may join a team. */
  check(
    lead: { provider: ProviderId; model: string },
    team: Teammate[],
    makers: Conversation['makers'],
    accounts: AccountChoice | undefined,
  ): ErrorCode | undefined {
    for (const one of [lead, ...team]) {
      const info = this.infoOf(one.provider, accounts);
      if (!info.isFound) return 'agent-missing';
      if (one.model !== DEFAULT_MODEL && !info.models.some(({ id }) => id === one.model)) {
        return 'invalid-request';
      }
    }
    if (new Set(team.map(({ task }) => task)).size !== team.length) return 'invalid-request';
    const known = this.options.tools.infos.map(({ name }) => name);
    if (team.some(({ tool }) => tool !== undefined && !known.includes(tool))) {
      return 'invalid-request';
    }
    const isWrong = Object.entries(makers ?? {}).some(
      ([task, ref]) =>
        !DIRECT.some((one) => one.ref === ref && (one.makes as string[]).includes(task)),
    );
    return isWrong ? 'invalid-request' : undefined;
  }
}
