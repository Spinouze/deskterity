import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../server/app.ts';
import type { Send } from '../server/pages.ts';
import type { Host } from '../server/driver.ts';
import { handover } from '../server/handover.ts';
import { History } from '../server/history.ts';
import { MediaStore } from '../server/media.ts';
import { Previews } from '../server/preview.ts';
import { isOutOfQuota } from '../server/quota.ts';
import { Projects } from '../server/projects.ts';
import { findProviders } from '../server/providers.ts';
import { SettingsFile } from '../server/settings.ts';
import { Store } from '../server/store.ts';
import { ToolHub } from '../server/tools.ts';
import { Vault } from '../server/vault.ts';
import { suggestConfig } from '../shared/config.ts';
import type { ChatMessage, Conversation, ProviderInfo, ServerMessage } from '../shared/protocol.ts';

const BRANDS = ['claude', 'codex', 'gemini'] as const;
const MODELS = {
  claude: ['claude-sonnet-5-6', 'claude-opus-5-6'],
  codex: ['gpt-6.3-astra', 'gpt-6-luna'],
  gemini: ['gemini-carbon', 'gemini-neon'],
};
let folder: string;
let app: App;
/** What each AI received, and what it works with. */
let sent: { brand: string; text: string }[] = [];
const hosts = new Map<string, Host>();
let judged = 0;
let infosOf: () => ProviderInfo[];

/** The same folder as before: what a new start of Deskterity finds. */
async function start(): Promise<void> {
  const vault = new Vault(path.join(folder, 'accounts.json'));
  const media = new MediaStore(path.join(folder, 'media'));
  const providers = findProviders(folder);
  for (const brand of BRANDS) {
    Object.assign(providers[brand].info, {
      isFound: true,
      models: MODELS[brand].map((id) => ({ id, name: id })),
      quota: null,
    });
    providers[brand].start = (host) => {
      hosts.set(brand, host);
      host.log.conversation.sessionId ??= `${brand}-1`;
      return {
        send: (text) => void sent.push({ brand, text }),
        judge: async () => void (judged += 1),
        interrupt: async () => undefined,
        compact: async () => true,
        close: () => undefined,
      };
    };
  }
  const settings = new SettingsFile(path.join(folder, 'config.yaml'));
  app = new App({
    history: new History(path.join(folder, 'history')),
    previews: new Previews('test'),
    vault,
    media,
    projects: new Projects(path.join(folder, 'projects.json'), path.join(folder, 'made')),
    providers,
    tools: new ToolHub(vault, media, 1),
    store: new Store(path.join(folder, 'conversations')),
    settings,
  });
  await app.load();
  infosOf = () => BRANDS.map((brand) => providers[brand].info);
}

beforeAll(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'deskterity-'));
  await start();
  await say({ type: 'configure', config: suggestConfig(infosOf()) });
});
afterAll(async () => {
  await app.close();
  await rm(folder, { recursive: true, force: true });
});
beforeEach(() => {
  sent = [];
  judged = 0;
});

async function say(message: object): Promise<ServerMessage[]> {
  const received: ServerMessage[] = [];
  await app.receive(JSON.stringify(message), (answer) => received.push(answer));
  return received.filter(({ type }) => type === 'conversation' || type === 'error');
}
async function begin(more: object = {}): Promise<Conversation> {
  const [answer] = await say({
    type: 'create',
    project: { name: 'Bakery' },
    provider: 'gemini',
    model: 'gemini-carbon',
    approvals: 'ask',
    effort: 'auto',
    text: 'Hello',
    ...more,
  });
  if (answer?.type !== 'conversation') throw new Error(JSON.stringify(answer));
  return answer.conversation;
}
/** The AI answers, and its turn is over. */
const answer = (brand: string, text: string): void => {
  const { log, changed } = hosts.get(brand) as Host;
  log.lead.model = MODELS[brand as keyof typeof MODELS][0] ?? null;
  log.finishText(text);
  log.endTurn(null);
  changed();
};
const adjust = (conversation: Conversation, more: object): Promise<ServerMessage[]> => {
  const { id: conversationId, approvals, effort } = conversation;
  return say({ type: 'adjust', conversationId, approvals, effort, ...more });
};
const send = (conversation: Conversation, text: string): Promise<ServerMessage[]> =>
  say({ type: 'send', conversationId: conversation.id, text });

describe('another AI in the same conversation', () => {
  it('takes over with what was said, and the first one can come back', async () => {
    const conversation = await begin();
    answer('gemini', 'The oven is blue.');
    await adjust(conversation, { provider: 'claude', model: 'claude-opus-5-6' });
    expect(conversation).toMatchObject({
      provider: 'claude',
      model: 'claude-opus-5-6',
      sessionId: null,
    });
    // The words of the first one keep its name.
    expect(conversation.messages.at(-1)).toMatchObject({ by: 'gemini', model: 'gemini-carbon' });

    sent = [];
    await send(conversation, 'Paint it red');
    expect(sent.map(({ brand }) => brand)).toEqual(['claude']);
    expect(sent[0]?.text).toContain('User: Hello');
    expect(sent[0]?.text).toContain('Assistant: The oven is blue.');
    expect(sent[0]?.text.endsWith('Paint it red')).toBe(true);
    answer('claude', 'It is red.');

    await adjust(conversation, { provider: 'gemini', model: 'gemini-neon' });
    expect(conversation.sessionId).toBe('gemini-1');
    sent = [];
    await send(conversation, 'Thanks');
    expect(sent[0]?.brand).toBe('gemini');
    expect(sent[0]?.text).toContain('Assistant: It is red.');
    // It remembers its own words.
    expect(sent[0]?.text).not.toContain('The oven is blue.');
    // Each of them is only counted once.
    expect(conversation.team?.map(({ provider, wasLead }) => [provider, wasLead])).toEqual([
      ['claude', true],
    ]);
  });

  it('is refused when it is unknown', async () => {
    const conversation = await begin();
    expect(await adjust(conversation, { provider: 'claude', model: 'nothing' })).toEqual([
      { type: 'error', code: 'invalid-request' },
    ]);
    expect(await adjust(conversation, { provider: 'online', model: 'default' })).toEqual([
      { type: 'error', code: 'agent-missing' },
    ]);
  });

  it('can be chosen while the agents work, for the next message', async () => {
    const conversation = await begin();
    await adjust(conversation, { provider: 'codex', model: 'gpt-6-luna' });
    await adjust(conversation, { effort: 'high' });
    expect(conversation).toMatchObject({
      provider: 'gemini',
      next: { provider: 'codex', model: 'gpt-6-luna', effort: 'high' },
    });
    // Until then, what is written goes to the one who works.
    sent = [];
    await send(conversation, 'Also this');
    expect(sent.map(({ brand }) => brand)).toEqual(['gemini']);
    answer('gemini', 'Done.');
    await send(conversation, 'Now you');
    expect(sent.at(-1)?.brand).toBe('codex');
    expect(conversation).toMatchObject({ provider: 'codex', effort: 'high' });
    expect(conversation.next).toBeUndefined();
  });

  it('can judge at once, without waiting for the next message', async () => {
    const conversation = await begin();
    await adjust(conversation, { approvals: 'auto' });
    expect(judged).toBe(1);
    expect(conversation.approvals).toBe('auto');
  });
});

describe('Auto in a conversation', () => {
  it('gives each message to the best AI, and small words to the one who is there', async () => {
    const conversation = await begin({ auto: ['code'] });
    expect(conversation.isAuto).toBe(true);
    answer('gemini', 'Done.');
    sent = [];
    await send(conversation, 'yes');
    expect(sent.map(({ brand }) => brand)).toEqual(['gemini']);
    answer('gemini', 'Done.');
    await send(conversation, 'Crée une page web pour ma boulangerie');
    expect(sent.at(-1)?.brand).toBe('claude');
    expect(conversation.messages.at(-1)).toMatchObject({ from: 'user', isAuto: true });
    answer('claude', 'Here is the page.');

    // Nobody leaves: a picture only adds somebody.
    await send(conversation, 'Ajoute une photo du four');
    expect(conversation.team?.some(({ task, isFormer }) => task === 'image' && !isFormer)).toBe(
      true,
    );
  });

  it('stops when the person names an AI, and starts again when they want it', async () => {
    const conversation = await begin({ auto: ['code'] });
    answer('gemini', 'Done.');
    await adjust(conversation, { provider: 'codex', model: 'default' });
    expect(conversation.isAuto).toBeUndefined();
    sent = [];
    await send(conversation, 'Crée une page web pour ma boulangerie');
    expect(sent.at(-1)?.brand).toBe('codex');
    answer('codex', 'Done.');
    await adjust(conversation, { isAuto: true });
    expect(conversation.isAuto).toBe(true);
  });
});

describe('what the next AI reads', () => {
  const say = (from: ChatMessage['from'], text: string): ChatMessage => ({
    id: text.slice(0, 5),
    from,
    text,
    model: null,
    at: 0,
  });

  it('keeps the first request and the end, within a limit', () => {
    const long = Array.from({ length: 60 }, (_, index) =>
      say(index % 2 ? 'agent' : 'user', `${index}: ${'x'.repeat(1500)}`),
    );
    const text = handover([say('user', 'A bakery site'), ...long], 0, 'Gemini');
    expect(text).toContain('User: A bakery site');
    expect(text).toContain('Assistant: 59: ');
    expect(text).not.toContain('User: 2: ');
    expect(text.length).toBeLessThan(30_000);
  });

  it('is empty when nothing was said', () => {
    expect(handover([say('error', 'No'), say('note', '')], 0, 'GPT')).toBe('');
  });
});

describe('the files that a request changed', () => {
  const told = async (message: object): Promise<ServerMessage[]> => {
    const received: ServerMessage[] = [];
    await app.receive(JSON.stringify(message), (one) => received.push(one));
    return received;
  };
  const settled = async (isDone: () => boolean): Promise<void> => {
    // Up to 15 seconds: a slow disk that has other work takes several.
    for (let tries = 0; tries < 750 && !isDone(); tries += 1)
      await new Promise((resolve) => setTimeout(resolve, 20));
    expect(isDone()).toBe(true);
  };

  it('are told in the chat, go back, and the AI knows it', async () => {
    const conversation = await begin({ text: 'Make a page' });
    const { id: conversationId, folder: project } = conversation;
    const file = path.join(project, 'page.html');
    await writeFile(file, 'made');
    // Not while it works.
    const messageId = conversation.messages[0]?.id;
    const undo = { type: 'undo', conversationId, messageId };
    expect(await told(undo)).toEqual([{ type: 'error', code: 'agent-busy' }]);

    answer('gemini', 'Done.');
    const [request] = conversation.messages;
    await settled(() => request?.changes !== undefined);
    expect(request?.changes).toEqual([{ path: 'page.html', kind: 'added' }]);
    expect(await told({ type: 'changes', conversationId, messageId })).toMatchObject([
      { type: 'changes', files: [{ path: 'page.html', added: 1 }] },
    ]);

    expect(await told(undo)).toMatchObject([{ type: 'undone', files: 1, isRedo: false }]);
    await expect(readFile(file)).rejects.toThrow();
    expect(request?.undoneBy).toBe(messageId);
    sent = [];
    await send(conversation, 'Go on');
    expect(sent[0]?.text).toContain('read the files again');
    answer('gemini', 'Yes.');
    await send(conversation, 'And now?');
    expect(sent[1]?.text).toBe('And now?');
    answer('gemini', 'Now too.');
    expect(await told({ ...undo, type: 'redo' })).toEqual([{ type: 'error', code: 'too-old' }]);
  });

  it('come back when the person changes their mind', async () => {
    const conversation = await begin({ text: 'Make a page', project: { name: 'Again' } });
    const { id: conversationId, folder: project } = conversation;
    await writeFile(path.join(project, 'page.html'), 'made');
    answer('gemini', 'Done.');
    const [request] = conversation.messages;
    await settled(() => request?.changes !== undefined);
    const target = { conversationId, messageId: request?.id };
    await told({ type: 'undo', ...target });
    expect(await told({ type: 'redo', ...target })).toMatchObject([{ files: 1, isRedo: true }]);
    expect(await readFile(path.join(project, 'page.html'), 'utf8')).toBe('made');
    expect(request?.undoneBy).toBeUndefined();
  });
});

describe('a former message, said in another way', () => {
  const talk = async (name: string): Promise<Conversation> => {
    const conversation = await begin({ text: 'Bake bread', project: { name } });
    answer('gemini', 'Baked.');
    await send(conversation, 'Paint it red');
    answer('gemini', 'Painted.');
    sent = [];
    return conversation;
  };
  const instead = (conversation: Conversation, place: number, more: object = {}) => ({
    messageId: conversation.messages[place]?.id,
    isApart: false,
    restoresFiles: false,
    ...more,
  });

  it('takes its place, and the AI only knows what came before', async () => {
    const conversation = await talk('Edit');
    const { id: conversationId } = conversation;
    await say({
      type: 'send',
      conversationId,
      text: 'Paint it blue',
      instead: instead(conversation, 2),
    });
    expect(conversation.messages.map(({ text }) => text)).toEqual([
      'Bake bread',
      'Baked.',
      'Paint it blue',
    ]);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.text).toContain('went back to this point');
    expect(sent[0]?.text).toContain('Assistant: Baked.');
    expect(sent[0]?.text).not.toContain('Paint it red');
    expect(sent[0]?.text.endsWith('Paint it blue')).toBe(true);
    // The names are not given twice: the kept states of the files go by them.
    expect(new Set(conversation.messages.map(({ id }) => id)).size).toBe(3);
    expect(conversation.messages.at(-1)?.id).toBe('m5');
    answer('gemini', 'Blue.');
    expect(conversation.messages.at(-1)?.id).toBe('m6');
  });

  it('gives the conversation its name when it is the first one', async () => {
    const conversation = await talk('First');
    const { id: conversationId } = conversation;
    await say({
      type: 'send',
      conversationId,
      text: 'Bake a cake',
      instead: instead(conversation, 0),
    });
    expect(conversation.title).toBe('Bake a cake');
    expect(sent[0]?.text).not.toContain('went back');
    answer('gemini', 'Cake.');
  });

  it('may go on apart, without a change in the first conversation', async () => {
    const conversation = await talk('Apart');
    const { id: conversationId } = conversation;
    const before = structuredClone(conversation);
    const [created] = await say({
      type: 'send',
      conversationId,
      text: 'Paint it green',
      instead: instead(conversation, 2, { isApart: true }),
    });
    expect(conversation).toEqual(before);
    if (created?.type !== 'conversation') throw new Error('Nothing was created');
    expect(created).toMatchObject({
      created: true,
      conversation: { title: 'Bake bread (2)', folder: conversation.folder },
    });
    expect(created.conversation.id).not.toBe(conversationId);
    expect(created.conversation.messages.map(({ text }) => text)).toEqual([
      'Bake bread',
      'Baked.',
      'Paint it green',
    ]);
    answer('gemini', 'Green.');
    expect(conversation.messages).toHaveLength(4);
    const [again] = await say({ type: 'duplicate', conversationId: created.conversation.id });
    expect(again).toMatchObject({ conversation: { title: 'Bake bread (3)' } });
  });

  it('is refused while somebody works, or for a message that is not there', async () => {
    const conversation = await begin({ text: 'Bake bread', project: { name: 'Busy' } });
    const { id: conversationId } = conversation;
    const again = { type: 'send', conversationId, text: 'x', instead: instead(conversation, 0) };
    expect(await say(again)).toEqual([{ type: 'error', code: 'agent-busy' }]);
    answer('gemini', 'Baked.');
    expect(await say({ ...again, instead: { ...again.instead, messageId: 'm2' } })).toEqual([
      { type: 'error', code: 'invalid-request' },
    ]);
    expect(conversation.messages).toHaveLength(2);
  });

  it('can put the files back first', async () => {
    const conversation = await begin({ text: 'Make a page', project: { name: 'Back' } });
    const { id: conversationId, folder: project, messages } = conversation;
    const file = path.join(project, 'page.html');
    await writeFile(file, 'made');
    answer('gemini', 'Done.');
    for (let tries = 0; tries < 750 && !messages[0]?.changes; tries += 1)
      await new Promise((resolve) => setTimeout(resolve, 20));
    await say({
      type: 'send',
      conversationId,
      text: 'Make a poem',
      instead: instead(conversation, 0, { restoresFiles: true }),
    });
    await expect(readFile(file)).rejects.toThrow();
    expect(sent.at(-1)?.text).toContain('read the files again');
    answer('gemini', 'Done.');
  });
});

describe('several pages', () => {
  const page = (): { got: ServerMessage[]; send: Send } => {
    const got: ServerMessage[] = [];
    return { got, send: (message) => void got.push(message) };
  };
  /** The other conversations also have news. */
  let conversationId = '';
  const lastOf = (got: ServerMessage[]): Conversation | undefined =>
    got
      .flatMap((one) => (one.type === 'conversation' ? [one.conversation] : []))
      .findLast(({ id }) => id === conversationId);
  const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

  it('only get whole the conversation that they show, and never pile up', async () => {
    const conversation = await begin({ text: 'Bake bread', project: { name: 'Pages' } });
    conversationId = conversation.id;
    const one = page();
    const two = page();
    let isLate = false;
    two.send.isLate = () => isLate;
    const close = [app.connect(one.send), app.connect(two.send)];
    await pause(50);
    await app.receive(JSON.stringify({ type: 'open', conversationId }), two.send);
    expect(lastOf(two.got)?.isBrief).toBeUndefined();
    two.got.length = 0;
    isLate = true;
    answer('gemini', 'Baked.');
    await pause(300);
    expect(lastOf(one.got)).toMatchObject({ isBrief: true, messages: [{ text: '' }] });
    expect(lastOf(two.got)).toBeUndefined();
    isLate = false;
    await pause(700);
    // It only receives what it did not have.
    const news = two.got.flatMap((one) => (one.type === 'news' ? [one.news] : []));
    expect(news.at(-1)?.messages).toMatchObject({ kept: 1, rest: [{ text: 'Baked.' }] });
    expect(lastOf(two.got)).toBeUndefined();
    for (const leave of close) leave();
  });
});

describe('a quota that runs out', () => {
  const HOUR = 3_600_000;
  const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
  const goOn = (conversation: Conversation, how: string): Promise<ServerMessage[]> =>
    say({ type: 'go-on', conversationId: conversation.id, how });
  const empty = (brand: string, until?: number): void => {
    const { log, changed } = hosts.get(brand) as Host;
    log.fallAsleep(until);
    log.endTurn('Limit');
    changed();
  };
  const configure = (whenEmpty: string): Promise<ServerMessage[]> =>
    say({ type: 'configure', config: { ...suggestConfig(infosOf()), whenEmpty } });

  it('is taken over by another AI, that knows what was asked', async () => {
    const conversation = await begin({ text: 'Bake a cake' });
    empty('gemini');
    expect(conversation.agents[0]?.status).toBe('sleeping');
    sent = [];
    expect(await goOn(conversation, 'relay')).toEqual([]);
    expect(conversation.provider).not.toBe('gemini');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.text).toContain('Bake a cake');
    expect(sent[0]?.text.endsWith('Continue.')).toBe(true);
    expect(conversation.agents[0]?.status).toBe('working');
  });

  it('is waited for, and the work goes on once', async () => {
    const conversation = await begin();
    const back = Date.now() + HOUR;
    empty('gemini', back);
    await goOn(conversation, 'wait');
    expect(conversation.wakesAt).toBeGreaterThan(back);
    expect([app.isExpecting(), app.isExpecting(Date.now() - 24 * HOUR)]).toEqual([true, false]);
    sent = [];
    app.wake(back);
    expect(sent).toEqual([]);
    app.wake(back + HOUR);
    await pause(30);
    app.wake(back + HOUR);
    await pause(30);
    expect(sent.map(({ brand, text }) => [brand, text.endsWith('Continue.')])).toEqual([
      ['gemini', true],
    ]);
    expect(conversation).not.toHaveProperty('wakesAt');
    expect(conversation.wakes).toBe(1);
  });

  it('is no longer waited for once the person says so, writes, or comes days later', async () => {
    const conversation = await begin();
    const back = Date.now() + HOUR;
    empty('gemini', back);
    await goOn(conversation, 'wait');
    await goOn(conversation, 'stay');
    expect(conversation.wakesAt).toBeUndefined();
    await goOn(conversation, 'wait');
    sent = [];
    app.wake(back + 72 * HOUR);
    await pause(30);
    expect(sent).toEqual([]);
    expect(conversation.wakesAt).toBeUndefined();
    await goOn(conversation, 'wait');
    await send(conversation, 'Another idea');
    expect(conversation.wakesAt).toBeUndefined();
    expect(conversation.emptyUntil).toBeUndefined();
  });

  it('cannot be waited for when nobody knows when it comes back', async () => {
    const conversation = await begin();
    empty('gemini');
    expect(await goOn(conversation, 'wait')).toMatchObject([{ code: 'invalid-request' }]);
  });

  it('goes on by itself when the settings say so', async () => {
    await configure('relay');
    const conversation = await begin({ text: 'Knead the dough' });
    sent = [];
    empty('gemini', Date.now() + HOUR);
    (hosts.get('gemini') as Host).changed();
    await pause(1900);
    expect(conversation.provider).not.toBe('gemini');
    // Those of the former tests may be asleep too.
    expect(sent.filter(({ text }) => text.includes('Knead the dough'))).toHaveLength(1);

    await configure('wait');
    const other = await begin();
    empty('gemini', Date.now() + HOUR);
    (hosts.get('gemini') as Host).changed();
    await pause(1900);
    expect([other.provider, typeof other.wakesAt]).toEqual(['gemini', 'number']);
    await configure('ask');
  });

  it('is known by the words of each AI', () => {
    for (const words of [
      'You have exhausted your capacity on this model. Your quota will reset after 2h.',
      "You've hit your weekly limit · resets 8pm",
      '429 RESOURCE_EXHAUSTED',
      'Your credit balance is too low',
    ])
      expect(isOutOfQuota(words)).toBe(true);
    for (const words of [
      'Disk quota exceeded',
      'The connection was lost',
      'Rate limit: retry in 5 s',
    ])
      expect(isOutOfQuota(words)).toBe(false);
  });
});

describe('work that was cut when Deskterity stopped', () => {
  const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
  const HOUR = 3_600_000;
  /** Stops and starts, then opens the same conversation again. */
  const restart = async ({ id }: Conversation): Promise<Conversation> => {
    await app.close();
    await start();
    sent = [];
    const [answer] = await say({ type: 'open', conversationId: id });
    if (answer?.type !== 'conversation') throw new Error(JSON.stringify(answer));
    return answer.conversation;
  };
  /** Only this work: those of the other tests are cut too. */
  const taken = async (work: string, now?: number): Promise<string[]> => {
    app.takeUp(now);
    await pause(60);
    return sent.map(({ text }) => text).filter((text) => text.includes(work));
  };

  it('goes on by itself, once, and knows what was asked', async () => {
    const conversation = await restart(await begin({ text: 'Bake the bread' }));
    expect([conversation.isCut, conversation.agents[0]?.status]).toEqual([true, 'idle']);
    const [first = '', ...others] = await taken('Bake the bread');
    expect(others).toEqual([]);
    expect(first).toContain('Deskterity was closed in the middle of your work');
    expect(first.endsWith('Continue.')).toBe(true);
    expect(conversation).not.toHaveProperty('isCut');
    expect(conversation.agents[0]?.status).toBe('working');
    // The person sees that Deskterity wrote it.
    expect(conversation.messages.at(-1)).toMatchObject({ text: 'Continue.', isOwn: true });
    sent = [];
    expect(await taken('Bake the bread')).toEqual([]);
  });

  it('says all again to an AI that had not begun to keep it', async () => {
    const before = await begin({ text: 'Slice the bread' });
    before.sessionId = null;
    await restart(before);
    expect((await taken('Slice the bread'))[0]).toContain('User: Slice the bread');
  });

  it('is left to the person after a day, after several times, or when they prefer', async () => {
    let conversation = await restart(await begin({ text: 'Sell the bread' }));
    expect(await taken('Sell the bread', Date.now() + 30 * HOUR)).toEqual([]);
    expect(conversation.isCut).toBe(true);
    const config = { ...suggestConfig(infosOf()), resume: false };
    await say({ type: 'configure', config });
    expect(await taken('Sell the bread')).toEqual([]);
    await say({ type: 'configure', config: { ...config, resume: true } });
    for (let times = 0; times < 3; times += 1) {
      expect(await taken('Sell the bread')).toHaveLength(1);
      conversation = await restart(conversation);
    }
    // Something in it may stop Deskterity each time.
    expect(await taken('Sell the bread')).toEqual([]);
    expect(await say({ type: 'go-on', conversationId: conversation.id, how: 'again' })).toEqual([]);
    expect(conversation.isCut).toBeUndefined();
  });

  it('is not the one that the person stopped, or that was over', async () => {
    const stopped = await begin({ text: 'Eat the bread' });
    await say({ type: 'stop', conversationId: stopped.id });
    expect((await restart(stopped)).isCut).toBeUndefined();
    expect(await taken('Eat the bread')).toEqual([]);
  });
});
