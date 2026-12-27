import type { ProviderId } from './protocol.ts';

/** In US dollars, for a million tokens. */
export interface Rates {
  input: number;
  output: number;
  /** Read again from the cache. */
  read: number;
  /** Kept in the cache for some minutes. */
  write: number;
}
export interface Price extends Rates {
  /** Some models cost more when a request is long. */
  long?: Rates & { over: number };
}
/** By the name of the model. */
export type Prices = Readonly<Record<string, Price>>;

/** What one request used. The parts are never counted twice. */
export interface Request {
  input: number;
  cached: number;
  output: number;
  /** Put in the cache for some minutes, then for an hour or more. */
  written?: number;
  kept?: number;
}

/** Both Anthropic and OpenAI ask twice the price of the input to keep something for long. */
const KEPT = 2;
const MILLION = 1_000_000;

/** `claude-haiku-4-5-20251001`, `claude-opus-5-6[1m]` and `gemini-4-neon-high` are known names. */
const plainName = (model: string): string =>
  model
    .toLowerCase()
    .replace(/\[\w+\]$/, '')
    .replace(/-\d{8}$/, '')
    .replace(/^(gemini-.+)-(?:low|medium|high|xhigh)$/, '$1');

export const priceOf = (prices: Prices, model: string | null): Price | null =>
  model === null ? null : (prices[plainName(model)] ?? null);

/** What a request costs with a key, at the public price. Null when nobody knows the price. */
export function costOf(prices: Prices, model: string | null, used: Request): number | null {
  const price = priceOf(prices, model);
  if (!price) return null;
  const { input, cached, output, written = 0, kept = 0 } = used;
  const isLong = price.long && input + cached + written + kept > price.long.over;
  const rates = isLong && price.long ? price.long : price;
  const total =
    input * rates.input +
    cached * rates.read +
    written * rates.write +
    kept * rates.input * KEPT +
    output * rates.output;
  return total / MILLION;
}

/** The subscriptions of each AI, before taxes, in US dollars a month. Read on 2026-12-25. */
export const PLANS = {
  claude: [
    { name: 'Pro', price: 20 },
    { name: 'Max', price: 100 },
    { name: 'Ultra', price: 200 },
  ],
  codex: [
    { name: 'Go', price: 8 },
    { name: 'Plus', price: 20 },
    { name: 'Pro 100', price: 100 },
    { name: 'Pro 200', price: 200 },
    { name: 'Pro 500', price: 500 },
  ],
  gemini: [
    { name: 'AI Plus', price: 4.99 },
    { name: 'AI Pro', price: 19.99 },
    { name: 'AI Ultra 5x', price: 99.99 },
    { name: 'AI Ultra 20x', price: 199.99 },
  ],
} as const satisfies Partial<Record<ProviderId, { name: string; price: number }[]>>;
/** The AIs that a subscription opens. */
export type Subscribed = keyof typeof PLANS;
export const isSubscribed = (id: ProviderId): id is Subscribed => Object.hasOwn(PLANS, id);

/** The price of the plan that a program tells, like "Claude Max" or "plus". The first that fits. */
export function planPrice(id: ProviderId, plan: string | undefined): number | null {
  if (!isSubscribed(id) || plan === undefined) return null;
  const words = plan.toLowerCase().split(/[\s_-]+/);
  const fits = ({ name }: { name: string }): boolean =>
    name
      .toLowerCase()
      .split(' ')
      .some((word) => word !== 'ai' && words.includes(word));
  return PLANS[id].find(fits)?.price ?? null;
}

type Row = readonly [input: number, output: number, read: number, write?: number];
const toRates = ([input, output, read, write = input]: Row): Rates => ({
  input,
  output,
  read,
  write,
});
const only = (...row: Row): Price => toRates(row);
const until = (over: number, row: Row, long: Row): Price => ({
  ...toRates(row),
  long: { over, ...toRates(long) },
});
const openAi = (row: Row, long: Row): Price => until(272_000, row, long);

/**
 * The public prices on 2026-12-25, from models.dev, compared with the pages of Anthropic, OpenAI
 * and Google. Deskterity reads newer ones by itself: these are for a computer without internet.
 */
export const KNOWN_PRICES: Prices = {
  'claude-sonnet-5-6': only(2, 10, 0.1, 2.5),
  'claude-opus-5-6': only(4, 20, 0.2, 5),
  'claude-fable-5-2': only(8, 40, 0.2, 10),
  'claude-haiku-5-5': until(100_000, [0.1, 0.5, 0.01, 0.125], [0.5, 2.5, 0.05, 0.625]),
  'claude-sonnet-5-5': only(2, 10, 0.1, 2.5),
  'claude-opus-5-5': only(4, 20, 0.2, 5),
  'claude-fable-5-1': only(10, 50, 0.25, 12.5),
  'claude-opus-5': only(5, 25, 0.5, 6.25),
  'claude-sonnet-5': only(2, 10, 0.2, 2.5),
  'claude-fable-5': only(10, 50, 1, 12.5),
  'claude-opus-4-8': only(5, 25, 0.5, 6.25),
  'claude-opus-4-7': only(5, 25, 0.5, 6.25),
  'claude-sonnet-4-6': only(3, 15, 0.3, 3.75),
  'claude-opus-4-6': only(5, 25, 0.5, 6.25),
  'claude-opus-4-5': only(5, 25, 0.5, 6.25),
  'claude-haiku-4-5': only(1, 5, 0.1, 1.25),
  'gpt-6.3-astra': openAi([8, 40, 0.4, 10], [16, 60, 0.8, 20]),
  'gpt-6.2-astra': openAi([8, 40, 0.4, 10], [16, 60, 0.8, 20]),
  'gpt-6.2-sol': openAi([2, 10, 0.1, 2.5], [4, 15, 0.2, 5]),
  'gpt-6.1-terra': openAi([1, 5, 0.05, 1.25], [2, 7.5, 0.1, 2.5]),
  'gpt-6.1-sol': openAi([2, 10, 0.1, 2.5], [4, 15, 0.2, 5]),
  'gpt-6-astra': openAi([10, 50, 1, 12.5], [20, 75, 2, 25]),
  'gpt-6-sol': openAi([2, 10, 0.2, 2.5], [4, 15, 0.4, 5]),
  'gpt-6-luna': openAi([0.1, 0.5, 0.01, 0.125], [0.2, 0.75, 0.02, 0.25]),
  'gpt-5.6': openAi([5, 30, 0.5, 6.25], [10, 45, 1, 12.5]),
  'gpt-5.6-sol': openAi([5, 30, 0.5, 6.25], [10, 45, 1, 12.5]),
  'gpt-5.6-terra': openAi([2, 12, 0.2, 2.5], [4, 18, 0.4, 5]),
  'gpt-5.6-luna': openAi([0.2, 1.2, 0.02, 0.25], [0.4, 1.8, 0.04, 0.5]),
  'gpt-5.5': openAi([5, 30, 0.5], [10, 45, 1]),
  'gpt-5.4': openAi([2.5, 15, 0.25], [5, 22.5, 0.5]),
  'gpt-5.4-mini': only(0.75, 4.5, 0.075),
  'gpt-5.4-nano': only(0.2, 1.25, 0.02),
  'gpt-5.3-codex': only(1.75, 14, 0.175),
  'gpt-5.2': only(1.75, 14, 0.175),
  'gpt-5.1': only(1.25, 10, 0.125),
  'gemini-helium': only(1.5, 7.5, 0.075),
  'gemini-4-neon': only(3, 15, 0.15),
  'gemini-4-hydrogen': only(1.5, 7.5, 0.075),
  'gemini-4-carbon': only(4, 20, 0.2),
  'gemini-4-argon': only(4, 20, 0.2),
  'gemini-3.8-flash': only(1.5, 7.5, 0.15),
  'gemini-3.7-flash': only(1.5, 7.5, 0.15),
  'gemini-3.6-flash': only(1.5, 7.5, 0.15),
  'gemini-3.5-flash': only(1.5, 7.5, 0.15),
  'gemini-3.5-flash-lite': only(0.3, 2.5, 0.03),
  'gemini-3.1-flash-lite': only(0.25, 1.5, 0.025),
  'gemini-3.1-pro-preview': until(200_000, [2, 12, 0.2], [4, 18, 0.4]),
  'gemini-3-flash-preview': only(0.5, 3, 0.05),
};
