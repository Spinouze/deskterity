import { createReadStream } from 'node:fs';
import { appendFile, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { createZstdDecompress } from 'node:zlib';
import { z } from 'zod';
import { costOf, priceOf, type Request } from '../shared/prices.ts';
import {
  MAIN_ACCOUNT,
  PROVIDER_IDS,
  type Conversation,
  type ModelSpent,
  type ProviderId,
  type ProviderInfo,
  type QuotaWindow,
  type Spent,
} from '../shared/protocol.ts';
import type { Accounts } from './accounts.ts';
import type { Work } from './driver.ts';
import { claudeHome } from './old-claude.ts';
import type { PriceList } from './prices.ts';

const HOUR_MS = 3_600_000;
const FIVE_HOURS_MS = 5 * HOUR_MS;
const WEEK_MS = 7 * 24 * HOUR_MS;
/** Claude Code itself forgets older work. */
export const MONTH_MS = 30 * 24 * HOUR_MS;

const NEW_LINE = 10;
/** Longer lines hold pictures or files, never what a request used. */
const LONG = 2_000_000;

interface Entry extends Request {
  at: number;
  provider: ProviderId;
  model: string;
  /** Answered faster, for twice the price. */
  isFast?: boolean;
  /** Missing for the main one. */
  account?: string;
}

const codexPlaces = (home: string): string[] => [
  path.join(home, 'sessions'),
  path.join(home, 'archived_sessions'),
];
export const codexHomes = (): string[] =>
  codexPlaces(process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex'));

const count = z.number().min(0);
const claudeRow = z.object({
  timestamp: z.string(),
  requestId: z.string().nullish(),
  message: z.object({
    id: z.string(),
    model: z.string(),
    usage: z.object({
      input_tokens: count,
      output_tokens: count,
      cache_read_input_tokens: count.nullish(),
      cache_creation_input_tokens: count.nullish(),
      cache_creation: z.object({ ephemeral_1h_input_tokens: count.nullish() }).nullish(),
      speed: z.string().nullish(),
    }),
  }),
});
const codexUse = z.object({
  input_tokens: count,
  cached_input_tokens: count.default(0),
  cache_write_input_tokens: count.default(0),
  output_tokens: count,
});
const codexRow = z.object({
  timestamp: z.string(),
  payload: z.object({ response_id: z.string(), model: z.string(), usage: codexUse }),
});

/** Their own files tell all they did, whatever app asked for it. */
const KEEP_COUNT: ReadonlySet<ProviderId> = new Set(['claude', 'codex']);

type Found = [key: string, entry: Entry];

/** What Claude Code notes after each answer. The text of the conversation is never kept. */
export function readClaudeLine(line: Buffer): Found | null {
  if (!line.includes('"usage":{') || !line.includes('"type":"assistant"')) return null;
  const { data } = claudeRow.safeParse(parse(line));
  // Its own messages, like a quota that ran out, are signed "<synthetic>".
  if (!data || data.message.model.startsWith('<')) return null;
  const { id, model, usage } = data.message;
  const kept = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  const entry: Entry = {
    at: Date.parse(data.timestamp),
    provider: 'claude',
    model,
    input: usage.input_tokens,
    cached: usage.cache_read_input_tokens ?? 0,
    output: usage.output_tokens,
    written: Math.max(0, (usage.cache_creation_input_tokens ?? 0) - kept),
    kept,
    ...(usage.speed === 'fast' ? { isFast: true } : {}),
  };
  return [`${id} ${data.requestId ?? ''}`, entry];
}

/** What Codex notes after each answer: it counts the cache in what it reads. */
export function readCodexLine(line: Buffer): Found | null {
  if (!line.includes('"type":"token_usage_record"')) return null;
  const { data } = codexRow.safeParse(parse(line));
  if (!data) return null;
  const { response_id: id, model, usage } = data.payload;
  const { cached_input_tokens: cached, cache_write_input_tokens: written } = usage;
  const entry: Entry = {
    at: Date.parse(data.timestamp),
    provider: 'codex',
    model,
    input: Math.max(0, usage.input_tokens - cached - written),
    cached,
    output: usage.output_tokens,
    written,
  };
  return [id, entry];
}

function parse(line: Buffer | string): unknown {
  try {
    return JSON.parse(String(line));
  } catch {
    return null;
  }
}

/** Reads the complete lines after a place, and tells where the next ones will begin. */
async function follow(
  source: Readable,
  from: number,
  onLine: (line: Buffer) => void,
): Promise<number> {
  let parts: Buffer[] = [];
  let length = 0;
  for await (const chunk of source) {
    const bytes = chunk as Buffer;
    let start = 0;
    for (let at = bytes.indexOf(NEW_LINE); at !== -1; at = bytes.indexOf(NEW_LINE, start)) {
      length += at - start;
      const end = bytes.subarray(start, at);
      if (length <= LONG) onLine(parts.length === 0 ? end : Buffer.concat([...parts, end]));
      from += length + 1;
      parts = [];
      length = 0;
      start = at + 1;
    }
    length += bytes.length - start;
    if (length <= LONG) parts.push(bytes.subarray(start));
    else parts = [];
  }
  return from;
}

const noted = z.object({
  at: z.number(),
  provider: z.enum(PROVIDER_IDS),
  model: z.string(),
  input: count,
  cached: count,
  output: count,
});

/** The start of a quota that is running. Null when it is over, or not begun. */
const startOf = (window: QuotaWindow | null | undefined, length: number, now: number) =>
  window?.resetsAt == null || window.resetsAt <= now ? null : window.resetsAt - length;

interface Options {
  /** What the AIs that keep no count of their own used. */
  file: string;
  prices: PriceList;
  claude?: string;
  codex?: string[];
  /** Those that the person added keep their files apart. */
  accounts?: Pick<Accounts, 'folders'>;
}

/** Files of an AI, and the account that filled them. */
interface Root {
  root: string;
  read: (line: Buffer) => Found | null;
  account?: string;
}

/**
 * What the last month of work is worth at the public prices, whatever app asked for it: Claude
 * Code and Codex note what each answer used in their own files. They are read, never changed.
 */
export class Spending {
  private readonly options: Options;
  private readonly entries = new Map<string, Entry>();
  private writes: Promise<void> = Promise.resolve();
  /** How far each file was read. */
  private readonly places = new Map<string, { from: number; at: number }>();
  private reading: Promise<void> | null = null;
  /** Nothing was ever noted: the older conversations tell what they used. */
  private isNew = false;

  constructor(options: Options) {
    this.options = options;
  }

  async load(now = Date.now()): Promise<void> {
    await this.options.prices.load();
    const { file } = this.options;
    const text = await readFile(file, 'utf8').catch(() => null);
    this.isNew = text === null;
    const lines = (text ?? '').split('\n').filter(Boolean);
    const recent = lines.flatMap((line) => {
      const { data } = noted.safeParse(parse(line));
      return data && data.at >= now - MONTH_MS ? [data] : [];
    });
    for (const entry of recent) this.keep(entry);
    if (recent.length === lines.length) return;
    await writeFile(file, recent.map((one) => `${JSON.stringify(one)}\n`).join(''));
  }

  /** Some work was done here. Gives its price, when it is known. */
  use(provider: ProviderId, { model, input, cached, output }: Work): number | null {
    // The other AIs leave no trace on the computer: Deskterity keeps their count itself.
    if (!KEEP_COUNT.has(provider)) {
      this.note({ at: Date.now(), provider, model: model ?? '', input, cached, output });
    }
    return costOf(this.options.prices.now, model, { input, cached, output });
  }

  /** The conversations made before the prices were known. */
  priceOld(conversation: Conversation): void {
    const { provider, agents, team = [] } = conversation;
    const lead = { provider, model: agents[0]?.model ?? conversation.model };
    const rows = [
      { one: conversation, ...lead },
      ...team.map((one) => ({ one, provider: one.provider, model: one.model })),
    ];
    for (const { one, provider: brand, model } of rows) {
      if (!one.usage) continue;
      if (this.isNew && !KEEP_COUNT.has(brand)) {
        const { input, cached, output } = one.usage;
        this.note({ at: conversation.updatedAt, provider: brand, model, input, cached, output });
      }
      if (brand === 'claude' || one.cost !== null) continue;
      one.cost = costOf(this.options.prices.now, model, one.usage);
      if (one.usage.billing === 'api') one.usage.paid = one.cost ?? 0;
    }
  }

  async refresh(): Promise<boolean> {
    const { prices } = this.options;
    const isMissing = [...this.entries.values()].some(
      ({ model, provider }) => provider !== 'local' && priceOf(prices.now, model) === null,
    );
    return prices.refresh(isMissing);
  }

  private note(entry: Entry): void {
    this.keep(entry);
    this.writes = this.writes
      .then(() => appendFile(this.options.file, `${JSON.stringify(entry)}\n`))
      .catch((error: unknown) => console.error('Deskterity:', error));
  }

  private keep(entry: Entry): void {
    this.entries.set(`note ${this.entries.size} ${entry.at}`, entry);
  }

  async read(
    providers: Pick<ProviderInfo, 'id' | 'quota' | 'accounts'>[],
    now = Date.now(),
  ): Promise<Spent[]> {
    this.reading ??= this.look(now - MONTH_MS).finally(() => {
      this.reading = null;
    });
    await this.reading;
    // Each account has its own quota, and its own price.
    const rows = providers.flatMap(
      ({ id, quota, accounts = [] }): Pick<ProviderInfo, 'id' | 'quota' | 'account'>[] =>
        accounts.length > 1
          ? accounts.map((one) => ({ id, quota: one.quota, account: one.id }))
          : [{ id, quota }],
    );
    return rows.flatMap(({ id, quota, account }) => {
      const own = [...this.entries.values()].filter(
        (one) =>
          one.provider === id &&
          (account === undefined || (one.account ?? MAIN_ACCOUNT) === account) &&
          one.at >= now - MONTH_MS &&
          one.at <= now,
      );
      if (own.length === 0 && !quota) return [];
      // Work done elsewhere would make a part of a quota look worth nothing.
      const since = (start: number | null): number | null =>
        start === null || !KEEP_COUNT.has(id)
          ? null
          : this.sum(own.filter(({ at }) => at >= start));
      return [
        {
          provider: id,
          ...(account === undefined ? {} : { account }),
          fiveHour: since(startOf(quota?.fiveHour, FIVE_HOURS_MS, now)),
          week: since(startOf(quota?.week, WEEK_MS, now)),
          month: this.byModel(own),
        },
      ];
    });
  }

  private costOf(entry: Entry): number | null {
    const cost = costOf(this.options.prices.now, entry.model, entry);
    return cost === null ? null : cost * (entry.isFast ? 2 : 1);
  }

  private sum(entries: Entry[]): number {
    return entries.reduce((total, one) => total + (this.costOf(one) ?? 0), 0);
  }

  private byModel(entries: Entry[]): ModelSpent[] {
    const models = new Map<string, ModelSpent>();
    for (const one of entries) {
      const { model, input, cached, output, written = 0, kept = 0 } = one;
      const row = models.get(model) ?? { model, input: 0, cached: 0, output: 0, cost: null };
      row.input += input + written + kept;
      row.cached += cached;
      row.output += output;
      const cost = this.costOf(one);
      if (cost !== null) row.cost = (row.cost ?? 0) + cost;
      models.set(model, row);
    }
    return [...models.values()].toSorted((a, b) => (b.cost ?? 0) - (a.cost ?? 0));
  }

  private async look(since: number): Promise<void> {
    for (const [key, { at }] of this.entries) if (at < since) this.entries.delete(key);
    for (const place of this.roots) {
      for (const name of await readdir(place.root, { recursive: true }).catch(() => [])) {
        if (/\.jsonl(\.zst)?$/.test(name)) await this.readFile(name, since, place);
      }
    }
  }

  private get roots(): Root[] {
    const { claude = claudeHome(), codex = codexHomes(), accounts } = this.options;
    const claudes = accounts?.folders('claude') ?? [];
    const codexes = accounts?.folders('codex') ?? [];
    return [
      { root: claude, read: readClaudeLine },
      ...codex.map((root) => ({ root, read: readCodexLine })),
      ...claudes.map(({ id: account, folder }) => ({
        root: path.join(folder, 'projects'),
        read: readClaudeLine,
        account,
      })),
      ...codexes.flatMap(({ id: account, folder }) =>
        codexPlaces(folder).map((root) => ({ root, read: readCodexLine, account })),
      ),
    ];
  }

  private async readFile(
    name: string,
    since: number,
    { root, read, account }: Root,
  ): Promise<void> {
    const file = path.join(root, name);
    const known = this.places.get(file) ?? { from: 0, at: 0 };
    try {
      const { mtimeMs: at, size } = await stat(file);
      if (at < since || at === known.at) return;
      const onLine = (line: Buffer): void => {
        const found = read(line);
        if (!found || found[1].at < since) return;
        const [key, entry] = found;
        this.add(key, account === undefined ? entry : { ...entry, account });
      };
      if (file.endsWith('.zst')) {
        const whole = createReadStream(file);
        await follow(whole.pipe(createZstdDecompress()), 0, onLine);
        this.places.set(file, { from: 0, at });
        return;
      }
      // A shorter file was written anew.
      const start = size < known.from ? 0 : known.from;
      const source = createReadStream(file, { start, highWaterMark: 1 << 20 });
      this.places.set(file, { from: await follow(source, start, onLine), at });
    } catch {
      // Another program holds it: the next look will tell.
    }
  }

  /** The same answer is noted once per part, and again when a conversation is copied. */
  private add(key: string, entry: Entry): void {
    const known = this.entries.get(key);
    if (!known) this.entries.set(key, entry);
    else known.output = Math.max(known.output, entry.output);
  }
}
