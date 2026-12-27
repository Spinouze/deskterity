import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Accounts, signOut } from '../server/accounts.ts';
import { App } from '../server/app.ts';
import type { Send } from '../server/pages.ts';
import type { Host, StartDriver } from '../server/driver.ts';
import { MediaStore } from '../server/media.ts';
import { isItsOwn, keepNotes } from '../server/outside.ts';
import { PriceList } from '../server/prices.ts';
import { Previews } from '../server/preview.ts';
import { Projects } from '../server/projects.ts';
import { findProviders, note, type Providers } from '../server/providers.ts';
import { forPhone, mayAsk } from '../server/rights.ts';
import { SettingsFile } from '../server/settings.ts';
import { Spending } from '../server/spending.ts';
import { Store } from '../server/store.ts';
import { Terminals } from '../server/terminals.ts';
import { ToolHub } from '../server/tools.ts';
import { Vault } from '../server/vault.ts';
import { suggestConfig } from '../shared/config.ts';
import {
  clientMessage,
  MAX_ACCOUNTS,
  seenBy,
  type Conversation,
  type ProviderInfo,
  type Quota,
  type ServerMessage,
} from '../shared/protocol.ts';
import { linkIn } from '../web/consoles.ts';

let folder = '';
beforeEach(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'deskterity-accounts-'));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe('the accounts of an AI', () => {
  it('starts with the one that the program had, and leaves it alone', async () => {
    const accounts = new Accounts(folder);
    await accounts.load();
    expect(accounts.of('claude')).toEqual([{ id: 'main', provider: 'claude', name: '' }]);
    expect(accounts.usual('claude')).toBe('main');
    expect(accounts.folderOf('claude', 'main')).toBeNull();
    const env = { ANTHROPIC_API_KEY: 'mine', CLAUDE_CONFIG_DIR: 'there' };
    expect(accounts.around('claude', 'main', env)).toBe(env);
    await accounts.remove('claude', 'main');
    expect(accounts.of('claude')).toHaveLength(1);
  });

  it('keeps each other one apart, whatever key is around', async () => {
    const accounts = new Accounts(folder);
    const work = await accounts.add('claude', 'Work');
    if (!work) throw new Error('refused');
    const place = accounts.folderOf('claude', work.id) as string;
    expect(path.dirname(place)).toBe(path.join(folder, 'ai-accounts'));
    expect(existsSync(place)).toBe(true);
    const around = accounts.around('claude', work.id, {
      PATH: 'here',
      Anthropic_Api_Key: 'other',
      ANTHROPIC_BASE_URL: 'https://example.com',
      CLAUDE_CODE_OAUTH_TOKEN: 'other',
      CLAUDE_CONFIG_DIR: 'elsewhere',
    });
    expect(around).toEqual({ PATH: 'here', CLAUDE_CONFIG_DIR: place });
    // Codex would write the sign-in over the one of the main account.
    const other = await accounts.add('codex', 'Home');
    const home = accounts.folderOf('codex', other?.id ?? '') as string;
    expect(await readFile(path.join(home, 'config.toml'), 'utf8')).toContain(
      'cli_auth_credentials_store = "file"',
    );
    expect(accounts.around('codex', other?.id ?? '', { OPENAI_API_KEY: 'x' })).toEqual({
      CODEX_HOME: home,
    });
  });

  it('remembers names and the usual one after a new start', async () => {
    const accounts = new Accounts(folder);
    const work = await accounts.add('claude', 'Work');
    const id = work?.id ?? '';
    await accounts.edit('claude', id, { name: 'Office', price: 20 });
    await accounts.edit('claude', 'main', { name: 'Home' });
    await accounts.use('claude', id);
    const later = new Accounts(folder);
    await later.load();
    expect(later.of('claude')).toEqual([
      { id: 'main', provider: 'claude', name: 'Home' },
      { id, provider: 'claude', name: 'Office', price: 20 },
    ]);
    expect(later.usual('claude')).toBe(id);
    expect(later.usual('codex')).toBe('main');
  });

  it('takes the folder away with the account, and nothing else', async () => {
    const accounts = new Accounts(folder);
    const one = await accounts.add('claude', 'One');
    const two = await accounts.add('claude', 'Two');
    const places = [one, two].map((own) => accounts.folderOf('claude', own?.id ?? '') as string);
    await writeFile(path.join(places[0] as string, '.credentials.json'), 'secret');
    await accounts.use('claude', one?.id ?? '');
    await accounts.remove('claude', one?.id ?? '');
    expect(places.map((place) => existsSync(place))).toEqual([false, true]);
    expect(accounts.usual('claude')).toBe('main');
    // A name that is not known leads nowhere.
    await accounts.remove('claude', '../..');
    expect(accounts.folderOf('claude', '../..')).toBeNull();
    expect(existsSync(folder)).toBe(true);
  });

  it('only calls the program to sign out where the folder does not hold the sign-in', () => {
    expect(signOut('claude', 'win32')).toBeNull();
    expect(signOut('codex', 'darwin')).toBeNull();
    expect(signOut('claude', 'darwin')).toEqual(['auth', 'logout']);
  });

  it('has a limit', async () => {
    const accounts = new Accounts(folder);
    for (let n = 1; n < MAX_ACCOUNTS; n += 1) expect(await accounts.add('codex', 'x')).toBeTruthy();
    expect(await accounts.add('codex', 'x')).toBeNull();
    expect(await accounts.add('claude', 'x')).not.toBeNull();
  });

  it('counts what each of them used', async () => {
    const accounts = new Accounts(folder);
    const work = await accounts.add('claude', 'Work');
    const id = work?.id ?? '';
    const own = path.join(folder, 'own');
    const line = (name: string, output: number): string =>
      `${JSON.stringify({
        type: 'assistant',
        timestamp: new Date().toISOString(),
        requestId: name,
        message: {
          id: name,
          model: 'claude-opus-5-6',
          usage: { input_tokens: 0, output_tokens: output },
        },
      })}\n`;
    const projects = path.join(accounts.folderOf('claude', id) as string, 'projects', 'p');
    await mkdir(projects, { recursive: true });
    await mkdir(own);
    await writeFile(path.join(own, 'a.jsonl'), line('a', 100));
    await writeFile(path.join(projects, 'b.jsonl'), line('b', 7) + line('c', 3));
    const spending = new Spending({
      file: path.join(folder, 'spent.jsonl'),
      prices: new PriceList(path.join(folder, 'prices.json')),
      claude: own,
      codex: [],
      accounts,
    });
    await spending.load();
    const one = { isFound: true, isIn: true, models: [], quota: null, name: '' };
    const list = [
      { ...one, id: 'main' },
      { ...one, id },
    ];
    const spent = await spending.read([{ id: 'claude', quota: null, accounts: list }]);
    expect(spent.map(({ account, month }) => [account, month[0]?.output])).toEqual([
      ['main', 100],
      [id, 10],
    ]);
    // With a single one left, there is nothing to tell apart.
    const [all] = await spending.read([{ id: 'claude', quota: null }]);
    expect(all).not.toHaveProperty('account');
  });
});

it('finds the page where a program signs in', () => {
  const text =
    'Opening…\nIf it did not open, visit:\nhttps://claude.ai/oauth?code=true&x=1\n\nPaste >';
  expect(linkIn(text)).toBe('https://claude.ai/oauth?code=true&x=1');
  expect(linkIn('nothing yet')).toBeNull();
});

const quota = (used: number): Quota => ({
  fiveHour: { used, resetsAt: null },
  week: null,
});
const MODELS = { claude: ['claude-opus-5-6', 'claude-sonnet-5-6'], codex: ['gpt-6-luna'] };

describe('a conversation with one of them', () => {
  let app: App;
  let accounts: Accounts;
  let providers: Providers;
  let terminals: Terminals;
  let told: ServerMessage[] = [];
  /** What each account received. */
  let sent: { who: string; text: string }[] = [];
  const hosts = new Map<string, Host>();
  const page: Send = (message) => {
    told.push(message);
    if (message.type !== 'terminal-output') return;
    // The next words only come once these are drawn.
    const read = { type: 'terminal-read', terminalId: message.terminalId };
    setImmediate(() => void app.receive(JSON.stringify(read), page));
  };

  /** Whoever wrote "signed-in" in its folder is signed in. */
  const look =
    (brand: 'claude' | 'codex') =>
    async (only?: string): Promise<void> => {
      const { info } = providers[brand];
      for (const { id } of info.accounts ?? []) {
        if (only !== undefined && id !== only) continue;
        const place = accounts.folderOf(brand, id);
        const isIn = place === null || existsSync(path.join(place, 'signed-in'));
        note(info, id, {
          isIn,
          isFound: isIn,
          email: `${place === null ? 'main' : 'other'}@example.com`,
          models: isIn ? MODELS[brand].map((model) => ({ id: model, name: model })) : [],
        });
      }
    };
  const driver =
    (who: string): StartDriver =>
    (host) => {
      hosts.set(who, host);
      host.log.conversation.sessionId ??= who;
      return {
        send: (text) => void sent.push({ who, text }),
        judge: async () => undefined,
        interrupt: async () => undefined,
        compact: async () => true,
        close: () => undefined,
      };
    };

  async function start(): Promise<void> {
    accounts = new Accounts(folder);
    await accounts.load();
    providers = findProviders(folder, undefined, undefined, accounts);
    providers.gemini.info.isFound = false;
    for (const brand of ['claude', 'codex'] as const) {
      const provider = providers[brand];
      provider.start = driver(`${brand} main`);
      provider.startAs = (account) => driver(`${brand} ${account}`);
      provider.discover = look(brand);
      // It receives the same words as the real one, and a file tells it what to do.
      provider.find = () => process.execPath;
    }
    providers.gemini.discover = async () => undefined;
    providers.local.discover = async () => undefined;
    providers.online.discover = async () => undefined;
    const vault = new Vault(path.join(folder, 'accounts.json'));
    const media = new MediaStore(path.join(folder, 'media'));
    terminals = new Terminals();
    app = new App({
      previews: new Previews('test'),
      vault,
      media,
      terminals,
      accounts,
      projects: new Projects(path.join(folder, 'projects.json'), path.join(folder, 'made')),
      providers,
      tools: new ToolHub(vault, media, 1),
      store: new Store(path.join(folder, 'conversations')),
      settings: new SettingsFile(path.join(folder, 'config.yaml')),
    });
    await app.load();
    await app.discover();
    await app.connect(page);
    await say({
      type: 'configure',
      config: suggestConfig(Object.values(providers).map((p) => p.info)),
    });
  }

  async function say(message: object, to: Send = page): Promise<string | null> {
    told = [];
    await app.receive(JSON.stringify(message), to);
    const problem = told.find((one) => one.type === 'error');
    return problem?.type === 'error' ? problem.code : null;
  }
  /** One more, as if the person had signed in. */
  async function join(brand: 'claude' | 'codex', name: string): Promise<string> {
    const one = await accounts.add(brand, name);
    const id = one?.id ?? '';
    await writeFile(path.join(accounts.folderOf(brand, id) as string, 'signed-in'), '');
    providers[brand].recount?.();
    await providers[brand].discover(id);
    return id;
  }
  async function begin(more: object = {}): Promise<Conversation> {
    const problem = await say({
      type: 'create',
      project: { name: 'Bakery' },
      provider: 'claude',
      model: 'claude-opus-5-6',
      approvals: 'ask',
      effort: 'auto',
      text: 'Hello',
      ...more,
    });
    const made = told.find((one) => one.type === 'conversation' && one.created);
    if (made?.type !== 'conversation') throw new Error(problem ?? 'nothing');
    return made.conversation;
  }
  const adjust = ({ id, approvals, effort }: Conversation, more: object): Promise<string | null> =>
    say({ type: 'adjust', conversationId: id, approvals, effort, ...more });
  const write = ({ id }: Conversation, text: string): Promise<string | null> =>
    say({ type: 'send', conversationId: id, text });
  const answer = (who: string, text: string): void => {
    const { log, changed } = hosts.get(who) as Host;
    log.finishText(text);
    log.endTurn(null);
    changed();
  };
  const infoOf = (brand: 'claude' | 'codex'): ProviderInfo => providers[brand].info;

  async function until(isTrue: () => boolean): Promise<void> {
    await vi.waitFor(() => expect(isTrue()).toBe(true), { timeout: 15_000, interval: 25 });
  }

  beforeEach(async () => {
    sent = [];
    hosts.clear();
    await start();
  });
  afterEach(() => app.close());

  it('works with the main one, and says nothing about it', async () => {
    const conversation = await begin();
    expect(sent.map(({ who }) => who)).toEqual(['claude main']);
    expect(conversation).not.toHaveProperty('accounts');
    expect(infoOf('claude').accounts).toHaveLength(1);
    expect(infoOf('claude').isFound).toBe(true);
  });

  it('takes the usual one, or the one that the person chose', async () => {
    const work = await join('claude', 'Work');
    const first = await begin();
    expect(await say({ type: 'account-use', provider: 'claude', account: work })).toBeNull();
    expect(infoOf('claude').account).toBe(work);
    const second = await begin();
    expect(second.accounts).toEqual({ claude: work });
    const third = await begin({ accounts: { claude: 'main' } });
    expect(third).not.toHaveProperty('accounts');
    expect(sent.map(({ who }) => who)).toEqual(['claude main', `claude ${work}`, 'claude main']);
    // The one that began before keeps its own.
    answer('claude main', 'Hi');
    expect(first).not.toHaveProperty('accounts');
    expect(await begin({ accounts: { claude: 'nobody' } })).toMatchObject({
      accounts: { claude: work },
    });
  });

  it('changes in the middle, with all that was said', async () => {
    const work = await join('claude', 'Work');
    const conversation = await begin();
    answer('claude main', 'The oven is blue.');
    expect(await adjust(conversation, { accounts: { claude: work } })).toBeNull();
    expect(conversation).toMatchObject({
      provider: 'claude',
      model: 'claude-opus-5-6',
      accounts: { claude: work },
      sessionId: null,
    });
    sent = [];
    await write(conversation, 'Paint it red');
    expect(sent.map(({ who }) => who)).toEqual([`claude ${work}`]);
    expect(sent[0]?.text).toContain('Assistant: The oven is blue.');
    answer(`claude ${work}`, 'It is red.');

    // The first one finds its own memory again.
    await adjust(conversation, { accounts: {} });
    expect(conversation.sessionId).toBe('claude main');
    expect(conversation).not.toHaveProperty('accounts');
    sent = [];
    await write(conversation, 'Thanks');
    expect(sent[0]?.who).toBe('claude main');
    expect(sent[0]?.text).toContain('Assistant: It is red.');
    expect(sent[0]?.text).not.toContain('The oven is blue.');
  });

  it('waits for the end of the work to change', async () => {
    const work = await join('claude', 'Work');
    const conversation = await begin();
    await adjust(conversation, { accounts: { claude: work } });
    expect(conversation).not.toHaveProperty('accounts');
    expect(conversation.next?.accounts).toEqual({ claude: work });
    answer('claude main', 'Done.');
    sent = [];
    await write(conversation, 'Go on');
    expect(sent[0]?.who).toBe(`claude ${work}`);
    expect(conversation.accounts).toEqual({ claude: work });
  });

  it('takes the usual model when the other subscription does not have this one', async () => {
    const work = await join('claude', 'Work');
    note(infoOf('claude'), work, { models: [{ id: 'claude-sonnet-5-6', name: 'Sonnet' }] });
    const conversation = await begin();
    answer('claude main', 'Hi');
    await adjust(conversation, { accounts: { claude: work } });
    expect(conversation.model).toBe('default');
  });

  it('gives its own to each teammate too', async () => {
    const home = await join('codex', 'Home');
    const conversation = await begin({
      team: [{ task: 'code', provider: 'codex', model: 'gpt-6-luna' }],
      accounts: { codex: home },
    });
    expect(conversation.team?.[0]).toMatchObject({ provider: 'codex', account: home });
    answer('claude main', 'Hi');
    await adjust(conversation, { accounts: {} });
    const at = conversation.team?.filter(({ isFormer }) => !isFormer);
    expect(at).toHaveLength(1);
    expect(at?.[0]).toMatchObject({ provider: 'codex', task: 'code', sessionId: null });
    expect(at?.[0]).not.toHaveProperty('account');
    // The lead did not move.
    expect(conversation.sessionId).toBe('claude main');
  });

  it('refuses an account that is not there, or not signed in', async () => {
    const conversation = await begin();
    answer('claude main', 'Hi');
    const out = await accounts.add('claude', 'Out');
    providers.claude.recount?.();
    const accountsOf = (claude: string): object => ({ accounts: { claude } });
    expect(await adjust(conversation, accountsOf(out?.id ?? ''))).toBe('agent-missing');
    expect(await adjust(conversation, accountsOf('nobody'))).toBe('invalid-request');
    expect(conversation).not.toHaveProperty('accounts');
    expect(await say({ type: 'account-use', provider: 'claude', account: out?.id })).toBe(
      'agent-missing',
    );
  });

  it('writes the quota where it belongs', async () => {
    const work = await join('claude', 'Work');
    await begin({ accounts: { claude: work } });
    hosts.get(`claude ${work}`)?.quota(quota(80), true);
    expect(infoOf('claude').quota).toBeNull();
    expect(seenBy(infoOf('claude'), work).quota).toEqual(quota(80));
    expect(seenBy(infoOf('claude'), 'main').quota).toBeNull();
    expect(seenBy(seenBy(infoOf('claude'), work), 'main').quota).toBeNull();
    // Once it is the usual one, it speaks for the AI. The other one keeps what it had.
    await say({ type: 'account-use', provider: 'claude', account: work });
    expect(infoOf('claude').quota).toEqual(quota(80));
    await say({ type: 'account-use', provider: 'claude', account: 'main' });
    expect(infoOf('claude').quota).toBeNull();
    expect(seenBy(infoOf('claude'), work).quota).toEqual(quota(80));
  });

  it('leaves, and its conversations go on with another one', async () => {
    const work = await join('claude', 'Work');
    const place = accounts.folderOf('claude', work) as string;
    const conversation = await begin({ accounts: { claude: work } });
    const gone = { type: 'account-remove', provider: 'claude', account: work };
    expect(await say(gone)).toBe('account-busy');
    answer(`claude ${work}`, 'The oven is blue.');
    expect(await say(gone)).toBeNull();
    expect(existsSync(place)).toBe(false);
    expect(infoOf('claude').accounts).toHaveLength(1);
    expect(conversation).not.toHaveProperty('accounts');
    expect(conversation.sessionId).toBeNull();
    sent = [];
    await write(conversation, 'And now?');
    expect(sent[0]?.who).toBe('claude main');
    expect(sent[0]?.text).toContain('Assistant: The oven is blue.');
    expect(await say({ ...gone, account: 'main' })).toBe('invalid-request');
  });

  it('finds another one for a conversation whose account is gone since', async () => {
    const work = await join('claude', 'Work');
    const { id } = await begin({ accounts: { claude: work } });
    answer(`claude ${work}`, 'Hi');
    await app.close();
    await accounts.remove('claude', work);
    await start();
    await say({ type: 'open', conversationId: id });
    sent = [];
    expect(await say({ type: 'send', conversationId: id, text: 'Still there?' })).toBeNull();
    expect(sent[0]?.who).toBe('claude main');
    expect(sent[0]?.text).toContain('Assistant: Hi');
  });

  it('is signed in by its own program, in a console', async () => {
    // Runs before the "program", and does what its sign-in would do.
    const helper = path.join(folder, 'helper.cjs');
    await writeFile(
      helper,
      `const { readSync, writeFileSync } = require('node:fs');
       const { join } = require('node:path');
       if (process.argv.slice(1).join(' ').endsWith('login')) {
         console.log('visit https://example.com/sign-in');
         readSync(0, Buffer.alloc(100));
         writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'signed-in'), '');
         process.exit(0);
       }`,
    );
    vi.stubEnv('NODE_OPTIONS', `--require=${helper.replaceAll('\\', '/')}`);
    expect(await say({ type: 'account-add', provider: 'claude', name: 'Work' })).toBeNull();
    const own = infoOf('claude').accounts?.[1];
    expect(own).toMatchObject({ name: 'Work', isIn: null, isFound: false });
    const [shown] = terminals.state.list;
    expect(shown?.signIn).toEqual({ provider: 'claude', account: own?.id });
    const terminalId = shown?.id ?? '';
    await say({ type: 'terminal-see', terminalId });
    await until(() =>
      told.some((one) => one.type === 'terminal-output' && one.text.includes('sign-in')),
    );
    await say({ type: 'terminal-write', terminalId, text: 'code\r' });
    await until(() => infoOf('claude').accounts?.[1]?.isIn === true);
    expect(infoOf('claude').accounts?.[1]).toMatchObject({
      isFound: true,
      email: 'other@example.com',
    });
    expect(terminals.state.list).toEqual([]);
  });

  it('tells when the sign-in was given up', async () => {
    vi.stubEnv('NODE_OPTIONS', '');
    await say({ type: 'account-add', provider: 'claude', name: 'Work' });
    await until(() => infoOf('claude').accounts?.[1]?.isIn === false);
    expect(infoOf('claude').accounts?.[1]?.isFound).toBe(false);
    // The one that the person already had is never put at risk.
    expect(await say({ type: 'account-sign-in', provider: 'claude', account: 'main' })).toBe(
      'invalid-request',
    );
  });

  it('only changes in front of the computer, and never tells an address to a phone', async () => {
    const work = await join('claude', 'Work');
    const add = { type: 'account-add', provider: 'claude', name: 'x' };
    expect(mayAsk(clientMessage.parse(add), () => true)).toBe(false);
    const onPhone: Send = Object.assign((message: ServerMessage) => void told.push(message), {
      isPhone: true,
    });
    expect(await say(add, onPhone)).toBe('not-from-phone');
    const message = forPhone({ type: 'provider', provider: infoOf('claude') });
    expect(JSON.stringify(message)).toContain('Work');
    expect(JSON.stringify(message)).not.toContain('example.com');
    expect(infoOf('claude').accounts?.some(({ id, email }) => id === work && email)).toBe(true);
  });

  it('lets the AI keep its own notes there', () => {
    // Everything is allowed in the temporary folder of these tests.
    const place = path.resolve('one-more-account');
    keepNotes(place);
    expect(isItsOwn(path.join(place, 'plans', 'a.md'), 'claude')).toBe(true);
    expect(isItsOwn(path.join(place, '.credentials.json'), 'claude')).toBe(false);
    expect(isItsOwn(path.join(place, 'plans', 'a.md'), 'gemini')).toBe(false);
  });
});
