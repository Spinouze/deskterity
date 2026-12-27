import {
  appendFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { workSince, type Counted } from '../server/drivers/claude.ts';
import { PriceList } from '../server/prices.ts';
import { MONTH_MS, Spending } from '../server/spending.ts';
import { costOf, KNOWN_PRICES, planPrice } from '../shared/prices.ts';
import type { Conversation, ProviderInfo } from '../shared/protocol.ts';
import { totalOf, usageOf, worthOf } from '../web/model.ts';

const MILLION = 1_000_000;
const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-25T22:00:00Z');

let home = '';
beforeEach(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), 'deskterity-spending-'));
});
afterEach(() => rm(home, { recursive: true, force: true }));

describe('the price of some work', () => {
  const million = { input: MILLION, cached: 0, output: 0 };
  it('follows the public price of each model', () => {
    const used = { input: 50_000, cached: 40_000, output: 15_000 };
    // 50 000 at 4 $, 40 000 at 0.20 $ and 15 000 at 20 $, for a million.
    expect(costOf(KNOWN_PRICES, 'claude-opus-5-6', used)).toBeCloseTo(0.508);
    expect(
      costOf(KNOWN_PRICES, 'claude-opus-5-6', { ...million, input: 0, written: MILLION }),
    ).toBe(5);
    expect(costOf(KNOWN_PRICES, 'claude-opus-5-6', { ...million, input: 0, kept: MILLION })).toBe(
      8,
    );
  });
  it('knows that long requests cost more with some models', () => {
    const short = { input: 90_000, cached: 0, output: 0 };
    expect(costOf(KNOWN_PRICES, 'claude-haiku-5-5', short)).toBeCloseTo(0.009);
    expect(costOf(KNOWN_PRICES, 'claude-haiku-5-5', { ...short, cached: 20_000 })).toBeCloseTo(
      0.046,
    );
    expect(costOf(KNOWN_PRICES, 'claude-opus-5-6', million)).toBe(4);
  });
  it('knows a model under all its names, and never guesses', () => {
    for (const [name, price] of [
      ['claude-haiku-4-5-20251001', 1],
      ['claude-opus-5-6[1m]', 4],
      ['gemini-4-neon-high', 3],
    ] as const) {
      expect(costOf(KNOWN_PRICES, name, million)).toBe(price);
    }
    expect(costOf(KNOWN_PRICES, 'claude-opus-9', million)).toBeNull();
    expect(costOf(KNOWN_PRICES, null, million)).toBeNull();
  });
  it('knows the price of the plan that a program tells', () => {
    expect(planPrice('claude', 'Claude Max')).toBe(100);
    expect(planPrice('codex', 'plus')).toBe(20);
    expect(planPrice('codex', 'free_workspace')).toBeNull();
    expect(planPrice('gemini', undefined)).toBeNull();
    expect(planPrice('local', 'pro')).toBeNull();
  });
});

describe('the list of prices', () => {
  const list = {
    anthropic: {
      models: {
        'claude-new-9': {
          cost: {
            input: 1,
            output: 2,
            cache_read: 0.1,
            tiers: [{ input: 3, output: 4, tier: { type: 'context', size: 1000 } }],
          },
        },
        odd: { cost: { input: 'free' } },
      },
    },
    openai: { models: {} },
    google: { models: {} },
    other: { surprise: true },
  };
  const answer = (value: unknown, ok = true) =>
    vi.fn(async () => ({ ok, json: async () => value }) as Response);

  it('learns new models, keeps them, and does not ask again for days', async () => {
    const read = answer(list);
    const prices = new PriceList(path.join(home, 'prices.json'), read);
    await prices.load();
    expect(await prices.refresh(false, NOW)).toBe(true);
    expect(prices.now['claude-new-9']).toEqual({
      input: 1,
      output: 2,
      read: 0.1,
      write: 1,
      long: { over: 1000, input: 3, output: 4, read: 3, write: 3 },
    });
    expect(prices.now['claude-opus-5-6']).toBeDefined();
    expect(await prices.refresh(true, NOW + HOUR)).toBe(false);
    expect(read).toHaveBeenCalledTimes(1);
    const later = new PriceList(path.join(home, 'prices.json'), read);
    await later.load();
    expect(later.now['claude-new-9']?.input).toBe(1);
  });
  it('stays with what it knows when the list is away or strange', async () => {
    for (const read of [
      answer({}, false),
      answer({ anthropic: 3 }),
      vi.fn(async () => Promise.reject(new Error('offline'))),
    ]) {
      const prices = new PriceList(path.join(home, 'prices.json'), read);
      expect(await prices.refresh(true, NOW)).toBe(false);
      expect(prices.now).toBe(KNOWN_PRICES);
    }
  });
});

const claudeLine = (id: string, at: number, output: number, more = {}): string =>
  JSON.stringify({
    type: 'assistant',
    timestamp: new Date(at).toISOString(),
    requestId: `req-${id}`,
    message: {
      id,
      model: 'claude-opus-5-6',
      content: [{ type: 'text', text: 'private' }],
      usage: { input_tokens: 0, output_tokens: output, ...more },
    },
  });
const codexLine = (id: string, at: number, output: number): string =>
  JSON.stringify({
    timestamp: new Date(at).toISOString(),
    type: 'token_usage_record',
    payload: {
      response_id: id,
      model: 'gpt-6.3-astra',
      usage: {
        input_tokens: 1000,
        cached_input_tokens: 1000,
        cache_write_input_tokens: 0,
        output_tokens: output,
      },
    },
  });

describe('what the month of work is worth', () => {
  const claude = { id: 'claude', quota: null } as Pick<ProviderInfo, 'id' | 'quota'>;
  const codex = { id: 'codex', quota: null } as Pick<ProviderInfo, 'id' | 'quota'>;
  const setUp = async () => {
    const roots = { claude: path.join(home, 'claude'), codex: path.join(home, 'codex') };
    await mkdir(path.join(roots.claude, 'project', 'subagents'), { recursive: true });
    await mkdir(path.join(roots.codex, '2026'), { recursive: true });
    const prices = new PriceList(path.join(home, 'prices.json'), vi.fn());
    const spending = new Spending({
      file: path.join(home, 'spent.jsonl'),
      prices,
      claude: roots.claude,
      codex: [roots.codex, path.join(home, 'missing')],
    });
    await spending.load(NOW);
    const file = path.join(roots.claude, 'project', 'one.jsonl');
    return { spending, roots, file };
  };
  const write = async (file: string, lines: string[]): Promise<void> => {
    await writeFile(file, lines.map((line) => `${line}\n`).join(''));
    await utimes(file, new Date(NOW), new Date(NOW));
  };

  it('counts each answer once, whatever app asked for it', async () => {
    const { spending, roots, file } = await setUp();
    // One answer is noted once for each of its parts, and again in a copy of the conversation.
    await write(file, [
      claudeLine('a', NOW - HOUR, 10),
      claudeLine('a', NOW - HOUR, MILLION),
      '{"type":"user","message":{"content":"\\"usage\\":{ is only a word here"}}',
      'not json "usage":{ "type":"assistant"',
    ]);
    await write(path.join(roots.claude, 'project', 'copy.jsonl'), [
      claudeLine('a', NOW - HOUR, MILLION),
    ]);
    await write(path.join(roots.claude, 'project', 'subagents', 'agent.jsonl'), [
      claudeLine('b', NOW - 6 * HOUR, 0, {
        cache_creation_input_tokens: 2 * MILLION,
        cache_creation: { ephemeral_1h_input_tokens: MILLION },
      }),
      claudeLine('c', NOW - 6 * HOUR, MILLION, { speed: 'fast' }),
      claudeLine('d', NOW - MONTH_MS - HOUR, MILLION),
    ]);
    await write(path.join(roots.codex, '2026', 'one.jsonl'), [codexLine('x', NOW - HOUR, 1000)]);
    const before = await stat(file);
    const [mine, theirs] = await spending.read(
      [
        {
          ...claude,
          quota: {
            fiveHour: { used: 50, resetsAt: NOW + 3 * HOUR },
            week: { used: 5, resetsAt: NOW - HOUR },
          },
        },
        codex,
      ],
      NOW,
    );
    // Only what came after the start of the quota counts for it. A quota that is over has no value.
    expect(mine?.fiveHour).toBeCloseTo(20);
    expect(mine?.week).toBeNull();
    // 20 $ of answers, 5 $ and 8 $ of cache, and 40 $ of a faster answer.
    expect(mine?.month).toHaveLength(1);
    expect(mine?.month[0]?.cost).toBeCloseTo(73);
    expect(theirs?.month[0]).toMatchObject({ model: 'gpt-6.3-astra', input: 0, cached: 1000 });
    expect(theirs?.month[0]?.cost).toBeCloseTo(0.0404);
    // The files of the other apps are only read.
    expect((await stat(file)).mtimeMs).toBe(before.mtimeMs);
  });

  it('only reads what is new', async () => {
    const { spending, file } = await setUp();
    await write(file, [claudeLine('a', NOW, MILLION)]);
    const cost = async () => (await spending.read([claude], NOW))[0]?.month[0]?.cost;
    expect(await cost()).toBeCloseTo(20);
    // The last line is still being written.
    const next = claudeLine('b', NOW, MILLION);
    await appendFile(file, next.slice(0, 50));
    expect(await cost()).toBeCloseTo(20);
    await appendFile(file, `${next.slice(50)}\n`);
    await utimes(file, new Date(NOW + 1000), new Date(NOW + 1000));
    expect(await cost()).toBeCloseTo(40);
  });

  it('keeps the count of the AIs that keep none', async () => {
    const { spending } = await setUp();
    const work = { model: 'gemini-4-neon-low', input: MILLION, cached: 0, output: 0 };
    expect(spending.use('gemini', work)).toBe(3);
    expect(spending.use('claude', { ...work, model: 'claude-opus-5-6' })).toBe(4);
    const gemini = { id: 'gemini', quota: null } as const;
    await vi.waitFor(async () =>
      expect(await readFile(path.join(home, 'spent.jsonl'), 'utf8')).toContain('neon'),
    );
    const again = new Spending({
      file: path.join(home, 'spent.jsonl'),
      prices: new PriceList(path.join(home, 'prices.json'), vi.fn()),
      claude: home,
      codex: [],
    });
    await again.load();
    const [spent] = await again.read([gemini]);
    expect(spent?.month).toMatchObject([{ model: 'gemini-4-neon-low', cost: 3 }]);
    // A month later, it is forgotten.
    await again.load(Date.now() + MONTH_MS + HOUR);
    expect(await readFile(path.join(home, 'spent.jsonl'), 'utf8')).toBe('');
  });

  it('gives a price to older conversations', async () => {
    const { spending } = await setUp();
    const usage = { input: MILLION, cached: 0, output: 0, paid: 0 };
    const conversation = {
      updatedAt: NOW,
      provider: 'codex',
      model: 'default',
      agents: [{ model: 'gpt-6.2-sol' }],
      cost: null,
      usage,
      team: [
        { provider: 'gemini', model: 'gemini-4-neon', cost: null, usage: { ...usage } },
        { provider: 'local', model: 'mine', cost: null, usage: { ...usage } },
      ],
    } as unknown as Conversation;
    spending.priceOld(conversation);
    expect(conversation.cost).toBeCloseTo(4);
    expect(conversation.team?.map(({ cost }) => cost)).toEqual([3, null]);
    // The month of an AI that keeps no count begins with them.
    const [gemini] = await spending.read([{ id: 'gemini', quota: null }], NOW);
    expect(gemini?.month).toMatchObject([{ model: 'gemini-4-neon', cost: 3 }]);
  });
});

describe('the models of a conversation', () => {
  const sums = (output: number, dollars: number) => ({ input: 0, cached: 0, output, dollars });
  it('gives to each model what it did since the last count', () => {
    const before: Counted = { all: sums(10, 1), models: new Map([['opus', sums(10, 1)]]) };
    const now: Counted = {
      all: sums(17, 1.6),
      models: new Map([
        ['opus', sums(15, 1.5)],
        ['haiku', sums(2, 0.1)],
      ]),
    };
    expect(workSince(before, now)).toMatchObject([
      { model: 'opus', output: 5, dollars: 0.5 },
      { model: 'haiku', output: 2 },
    ]);
    // An older conversation never told its models: nothing is counted twice.
    const old: Counted = { all: sums(10, 1), models: new Map() };
    const [only, ...others] = workSince(old, now);
    expect(only).toMatchObject({ model: 'opus', output: 7 });
    expect(only?.dollars).toBeCloseTo(0.6);
    expect(others).toEqual([]);
  });

  it('shows them all, and what no price is known for', () => {
    const conversation = {
      provider: 'claude',
      model: 'opus',
      agents: [{ model: 'claude-opus-5-6' }],
      cost: 3,
      usage: {
        input: 30,
        cached: 0,
        output: 0,
        paid: 1,
        billing: 'api',
        models: {
          'claude-haiku-5-5': { input: 10, cached: 0, output: 0, cost: 0.5 },
          'claude-opus-5-6[1m]': { input: 5, cached: 0, output: 0, cost: 0.5 },
        },
      },
      team: [
        {
          provider: 'codex',
          model: 'codex-auto-review',
          cost: null,
          usage: { input: 5, cached: 0, output: 0, paid: 0, billing: 'subscription' },
        },
      ],
    } as unknown as Conversation;
    const rows = usageOf([conversation], []);
    expect(rows[0]).toMatchObject({ input: 30, cost: 3, paid: 1 });
    expect(rows[0]?.models).toMatchObject([
      { input: 20, cost: 2.5 },
      { model: 'claude-haiku-5-5', input: 10, cost: 0.5 },
    ]);
    expect(totalOf(rows)).toMatchObject({ api: 3, paid: 1, covered: 2, tokens: 35 });
    expect(totalOf(rows).unpriced).toHaveLength(1);
  });

  it('tells what a quota is worth once enough of it was used', () => {
    expect(worthOf({ used: 60, resetsAt: 1 }, 90)).toEqual({ whole: 150, left: 60 });
    expect(worthOf({ used: 2, resetsAt: 1 }, 90)).toBeNull();
    expect(worthOf({ used: 60, resetsAt: 1 }, 0)).toBeNull();
    expect(worthOf({ used: 60, resetsAt: 1 }, null)).toBeNull();
  });
});
