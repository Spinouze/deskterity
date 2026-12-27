import { stat, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { KNOWN_PRICES, type Prices } from '../shared/prices.ts';
import { readSaved, replaceFile } from './saved.ts';

/** A public list, kept by developers. Nothing about the person is sent there. */
const LIST = 'https://models.dev/api.json';
const MAKERS = ['anthropic', 'openai', 'google'] as const;
const DAY_MS = 24 * 3_600_000;
/** Prices seldom move, and a new model asks for the list sooner. */
const OLD_MS = 7 * DAY_MS;
const WAIT_MS = 20_000;

const amount = z.number().min(0).max(10_000);
const rates = z.object({ input: amount, output: amount, read: amount, write: amount });
const saved = z.record(
  z.string().max(200),
  rates.extend({ long: rates.extend({ over: z.number().positive() }).optional() }),
);

const listed = z.object({
  input: amount,
  output: amount,
  cache_read: amount.optional(),
  cache_write: amount.optional(),
});
const maker = z.object({
  models: z.record(
    z.string(),
    z.looseObject({
      cost: listed
        .extend({
          tiers: z
            .array(listed.extend({ tier: z.object({ type: z.string(), size: z.number() }) }))
            .optional()
            .catch(undefined),
        })
        .optional()
        .catch(undefined),
    }),
  ),
});

const toRates = ({
  input,
  output,
  cache_read: read = input,
  cache_write: write = input,
}: z.infer<typeof listed>) => ({ input, output, read, write });

/** Keeps the models that a subscription may give. */
export function parsePrices(list: unknown): Prices {
  const makers = z.partialRecord(z.enum(MAKERS), maker).parse(
    // The list holds many other sellers.
    Object.fromEntries(MAKERS.map((id) => [id, (list as Record<string, unknown>)[id]])),
  );
  const prices: Record<string, z.infer<typeof saved>[string]> = {};
  for (const { models } of Object.values(makers)) {
    for (const [id, { cost }] of Object.entries(models)) {
      if (!cost || cost.input + cost.output === 0) continue;
      const long = cost.tiers?.find(({ tier }) => tier.type === 'context');
      prices[id] = {
        ...toRates(cost),
        ...(long ? { long: { over: long.tier.size, ...toRates(long) } } : {}),
      };
    }
  }
  return prices;
}

/** The public prices of the models. The ones of this version are enough without internet. */
export class PriceList {
  now: Prices = KNOWN_PRICES;
  private readAt = 0;
  private triedAt = 0;
  private readonly file: string;
  private readonly read: typeof fetch;

  constructor(file: string, read: typeof fetch = fetch) {
    this.file = file;
    this.read = read;
  }

  async load(): Promise<void> {
    const known = await readSaved(this.file, saved);
    if (!known) return;
    this.now = { ...KNOWN_PRICES, ...known };
    this.readAt = (await stat(this.file)).mtimeMs;
  }

  /** Asks the list again when it is old, or when a model is not in it. True when it changed. */
  async refresh(isMissing: boolean, now = Date.now()): Promise<boolean> {
    if (now - this.triedAt < DAY_MS || now - this.readAt < (isMissing ? DAY_MS : OLD_MS))
      return false;
    this.triedAt = now;
    try {
      const answer = await this.read(LIST, { signal: AbortSignal.timeout(WAIT_MS) });
      if (!answer.ok) return false;
      const prices = parsePrices(await answer.json());
      if (Object.keys(prices).length === 0) return false;
      const draft = `${this.file}.tmp`;
      await writeFile(draft, JSON.stringify(prices));
      await replaceFile(draft, this.file);
      this.now = { ...KNOWN_PRICES, ...prices };
      this.readAt = now;
      return true;
    } catch {
      return false; // Without internet, the known prices are enough.
    }
  }
}
