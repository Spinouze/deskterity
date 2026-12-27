import { setImmediate } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import type { Decision, Host, StartDriver } from '../server/driver.ts';
import { Session, type SessionOptions } from '../server/session.ts';
import { MAX_ASKS, Team } from '../server/team.ts';
import { newConversation } from '../server/worklog.ts';
import {
  candidatesFor,
  planOf,
  suggestConfig,
  suggestTeam,
  talentsOf,
  teamFor,
} from '../shared/config.ts';
import {
  PROVIDER_IDS,
  type Conversation,
  type Member,
  type ProviderId,
  type ProviderInfo,
  type Task,
} from '../shared/protocol.ts';
import { OWN_CARD } from '../shared/services.ts';
import { seedOfAgent, seedOfSeat } from '../web/team.ts';

interface Fake {
  host: Host;
  received: string[];
  busy: boolean[];
  interrupted: number;
  finish: (text: string, problem?: string) => void;
}

/** AIs that only do what the test tells them. */
function setUp(members: (Pick<Member, 'task' | 'provider'> & Partial<Member>)[]) {
  const fakes = new Map<ProviderId, Fake>();
  const startAs =
    (id: ProviderId): StartDriver =>
    (host) => {
      const fake: Fake = {
        host,
        received: [],
        busy: [],
        interrupted: 0,
        finish: (text, problem) => {
          host.log.finishText(text);
          host.log.endTurn(problem ?? null);
          host.changed();
          host.turnEnded();
        },
      };
      fakes.set(id, fake);
      return {
        send: (text, _, busy) => {
          fake.received.push(text);
          fake.busy.push(!!busy);
        },
        judge: async () => undefined,
        interrupt: async () => {
          fake.interrupted += 1;
          host.log.endTurn(null);
        },
        compact: async () => true,
        close: () => undefined,
      };
    };
  const options = (id: ProviderId): SessionOptions => ({
    start: startAs(id),
    tools: () => [],
    collect: async () => [],
    onChange: () => undefined,
    onQuota: () => undefined,
  });
  const conversation: Conversation = newConversation({
    id: 'c',
    provider: 'claude',
    folder: 'D:\\x',
    model: 'opus',
    approvals: 'ask',
    effort: 'auto',
    text: 'Make a page',
    now: 0,
  });
  conversation.team = members.map((one) => ({
    ...one,
    model: 'default',
    sessionId: null,
    cost: null,
  }));
  const lead = new Session(conversation, options('claude'));
  const team = new Team(conversation, conversation.team, {
    sessionFor: ({ provider }) => options(provider),
    nameOf: ({ provider }) => provider,
    onChange: () => undefined,
  });
  lead.team = team;
  const fake = (id: ProviderId): Fake => {
    const found = fakes.get(id);
    if (!found) throw new Error(`${id} did not start`);
    return found;
  };
  return { conversation, lead, team, fake, fakes };
}
const never = new AbortController().signal;
const DUO = [
  { task: 'code', provider: 'codex' },
  { task: 'review', provider: 'gemini' },
] as const;
const deskOf = ({ agents }: Conversation, id: string) => agents.find((agent) => agent.id === id);

describe('Team', () => {
  it('releases only the current wait when the lead hears from the user', async () => {
    const { lead, team, fake } = setUp([...DUO]);
    lead.send('Build');
    const first = team.ask('code', 'Write', never);
    lead.send('How far?');
    expect(await first).toMatchObject({
      status: 'working',
      text: expect.stringContaining('answer them first'),
    });
    const next = team.wait('code', never);
    await setImmediate();
    expect(fake('codex').interrupted).toBe(0);
    fake('codex').finish('Ready');
    expect(await next).toMatchObject({ status: 'done', text: 'Ready' });
    lead.send('/compact');
    expect(fake('claude').busy).toEqual([false, true, false]);
  });

  it('shows every teammate before the work, and starts only the ones that are called', async () => {
    const { conversation, lead, team, fake, fakes } = setUp([...DUO]);
    expect(conversation.agents.map(({ job, provider }) => [job, provider])).toEqual([
      [undefined, undefined],
      ['code', 'codex'],
      ['review', 'gemini'],
    ]);
    lead.send('Make a page');
    expect(fake('claude').received[0]).toContain('- code (codex)');
    const answer = team.ask('code', 'Write index.html', never);
    expect(fake('codex').received[0]).toContain('Write index.html');
    expect(fakes.has('gemini')).toBe(false);
    expect(deskOf(conversation, 'team:code')).toMatchObject({
      status: 'working',
      parentId: 'lead',
    });
    fake('codex').finish('index.html is ready');
    expect(await answer).toEqual({ status: 'done', text: 'index.html is ready' });
    expect(deskOf(conversation, 'team:code')?.status).toBe('done');
    // The report is for the lead: the chat stays readable.
    expect(conversation.messages.map(({ from }) => from)).toEqual(['user']);
  });

  it('shows the questions of a teammate, and gives it the answer', async () => {
    const { conversation, lead, team, fake } = setUp([...DUO]);
    lead.send('Go');
    const answer = team.ask('code', 'Write', never);
    const description = { kind: 'run' as const, title: 'npm test', lines: [] };
    const decision: Promise<Decision> = fake('codex').host.askPermission(
      'lead',
      description,
      false,
    );
    const [pending] = conversation.pending;
    expect(pending).toMatchObject({ agentId: 'team:code', title: 'npm test' });
    expect(deskOf(conversation, 'team:code')?.status).toBe('waiting');
    lead.reply({
      type: 'decide',
      conversationId: 'c',
      pendingId: pending?.id ?? '',
      decision: 'refuse',
    });
    expect(await decision).toBe('refuse');
    expect(conversation.pending).toEqual([]);
    fake('codex').finish('Not tested');
    expect((await answer).text).toBe('Not tested');
  });

  it('stops everybody, then works again', async () => {
    const { conversation, lead, team, fake } = setUp([...DUO]);
    lead.send('Go');
    const answer = team.ask('code', 'Write', never);
    await lead.stop();
    expect([fake('claude').interrupted, fake('codex').interrupted]).toEqual([1, 1]);
    expect(await answer).toMatchObject({ status: 'failed' });
    expect(deskOf(conversation, 'team:code')?.status).toBe('paused');
    lead.send('Again');
    const again = team.ask('code', 'Write', never);
    fake('codex').finish('ok');
    expect((await again).status).toBe('done');
    fake('claude').finish('All done');
    expect(deskOf(conversation, 'lead')?.status).toBe('done');
  });

  it('stops a teammate that works after the lead, without confusing the lead', async () => {
    const { conversation, lead, team, fake } = setUp([...DUO]);
    lead.send('Go');
    void team.ask('code', 'Write', never);
    fake('claude').finish('It goes on');
    await lead.stop();
    expect(fake('claude').interrupted).toBe(0);
    lead.send('Again');
    fake('claude').finish('Done');
    expect(deskOf(conversation, 'lead')?.status).toBe('done');
  });

  it('says why a teammate failed, and refuses endless work', async () => {
    const { lead, team, fake } = setUp([...DUO]);
    lead.send('Go');
    const failed = team.ask('review', 'Check', never);
    expect((await team.ask('review', 'Check', never)).text).toContain('busy');
    fake('gemini').host.log.failed('No network');
    fake('gemini').host.changed();
    expect(await failed).toEqual({ status: 'failed', text: 'No network' });
    for (let count = 1; count < MAX_ASKS; count += 1) {
      const answer = team.ask('code', 'Write', never);
      fake('codex').finish('ok');
      expect((await answer).status).toBe('done');
    }
    expect((await team.ask('code', 'Write', never)).text).toContain('enough');
    lead.send('Next');
    void team.ask('code', 'Write', never);
    await setImmediate();
    expect(fake('codex').received).toHaveLength(MAX_ASKS);
  });

  it('gives a teammate the permissions chosen since', async () => {
    const { lead, team, fake, conversation } = setUp([...DUO]);
    lead.send('Go');
    fake('claude').finish('ok');
    expect(lead.adjust('plan', 'high')).toBe(true);
    lead.send('Go');
    void team.ask('code', 'Write', never);
    expect(fake('codex').host.log.conversation).toMatchObject({
      approvals: 'plan',
      effort: 'high',
    });
    expect(conversation.approvals).toBe('plan');
  });

  it('lets the person speak to a teammate, then tells the lead', async () => {
    const { conversation, lead, team, fake, fakes } = setUp([...DUO]);
    lead.send('Go');
    fake('claude').finish('Ready');
    expect(team.speak('code', 'Use green', 'STYLE')).toBe(true);
    expect(fakes.get('claude')?.received).toHaveLength(1);
    expect(fake('codex').received[0]).toMatch(/directly[^]*STYLE\n\nUse green$/);
    expect(team.speak('code', 'And blue', '')).toBe(false);
    expect((await team.ask('code', 'Write', never)).text).toContain('busy');
    // The answer appears while it is written, once.
    const { host } = fake('codex');
    host.log.appendText('It is ');
    host.changed();
    fake('codex').finish('It is green');
    expect(conversation.messages.map(({ from, text, teammate }) => [from, text, teammate])).toEqual(
      [
        ['user', 'Go', undefined],
        ['agent', 'Ready', undefined],
        ['user', 'Use green', 'code'],
        ['agent', 'It is green', 'code'],
      ],
    );
    expect(deskOf(conversation, 'lead')?.status).toBe('done');
    lead.send('Next');
    expect(fake('claude').received[1]).toMatch(/User to "code": Use green\n"code": It is green/);
    lead.send('Again');
    expect(fake('claude').received[2]).toBe('Again');
    // Work for the lead stays out of the chat.
    const report = team.ask('code', 'Write', never);
    fake('codex').finish('A report');
    await report;
    expect(conversation.messages.some(({ text }) => text === 'A report')).toBe(false);
  });

  it('keeps the desks and the memory after a restart', () => {
    const { conversation } = setUp([...DUO]);
    const saved = JSON.parse(JSON.stringify(conversation)) as Conversation;
    const [code] = saved.team ?? [];
    if (!code) throw new Error('No team');
    Object.assign(code, { sessionId: 's1', cost: 0.2 });
    const desk = deskOf(saved, 'team:code');
    if (desk) desk.task = 'Write index.html';
    new Team(saved, saved.team ?? [], {
      sessionFor: () => ({
        start: () => ({
          send() {},
          async interrupt() {},
          async judge() {},
          compact: async () => true,
          close() {},
        }),
        tools: () => [],
        collect: async () => [],
        onQuota: () => undefined,
      }),
      nameOf: () => '',
      onChange: () => undefined,
    });
    expect(saved.agents).toHaveLength(3);
    expect(deskOf(saved, 'team:code')?.task).toBe('Write index.html');
    expect(saved.team?.[0]).toMatchObject({ sessionId: 's1', cost: 0.2 });
  });
});

describe('answer style', () => {
  it('is told once, again when it changes, and never before a command', () => {
    const received: string[] = [];
    let style = 'STYLE A';
    const { conversation } = setUp([]);
    const session = new Session(conversation, {
      start: () => ({
        send: (text) => void received.push(text),
        judge: async () => undefined,
        interrupt: async () => undefined,
        compact: async () => true,
        close: () => undefined,
      }),
      tools: () => [],
      guide: () => style,
      collect: async () => [],
      onChange: () => undefined,
      onQuota: () => undefined,
    });
    session.send('/compact');
    session.send('one');
    session.send('two');
    style = 'STYLE B';
    session.send('three');
    expect(received).toEqual(['/compact', 'STYLE A\n\none', 'two', 'STYLE B\n\nthree']);
    // The chat only shows the words of the person.
    expect(conversation.messages.map(({ text }) => text)).toEqual([
      '/compact',
      'one',
      'two',
      'three',
    ]);
  });
});

describe('a teammate for videos', () => {
  it('works with its own tool and level, under the name of the tool', async () => {
    const { conversation, team, fake } = setUp([
      { task: 'video', provider: 'codex', tool: 'kling', effort: 'low' },
      { task: 'image', provider: 'gemini' },
    ]);
    expect(conversation.agents.map(({ tool }) => tool)).toEqual([undefined, 'kling', undefined]);
    const { signal } = new AbortController();
    const asked = team.ask('video', 'A cat that runs', signal);
    await setImmediate();
    expect(fake('codex').received[0]).toContain('MCP server "kling"');
    expect(fake('codex').host.effort).toBe('low');
    fake('codex').finish('cat.mp4');
    expect(await asked).toEqual({ status: 'done', text: 'cat.mp4' });
    void team.ask('image', 'A cat', signal);
    await setImmediate();
    expect(fake('gemini').received[0]).toContain('real pictures');
  });
});

describe('another team in the middle of the work', () => {
  const pick = (task: Task, provider: ProviderId, model = 'default') => ({ task, provider, model });

  it('keeps those who stay, and replaces the others', async () => {
    const { conversation, lead, team, fake } = setUp([...DUO]);
    lead.send('Make a page');
    const asked = team.ask('code', 'Write index.html', never);
    fake('codex').finish('ready');
    await asked;
    fake('claude').finish('Done');
    const [code, review] = conversation.team ?? [];
    expect(
      lead.staff('haiku', 'low', [
        { ...pick('code', 'codex'), effort: 'high' },
        pick('review', 'codex', 'm'),
        pick('write', 'gemini'),
      ]),
    ).toBe(true);
    expect(conversation).toMatchObject({ model: 'haiku', effort: 'low' });
    expect(code).toMatchObject({ effort: 'high' });
    expect(code?.isFormer).toBeUndefined();
    expect(review?.isFormer).toBe(true);
    // One desk for each seat, and the finished work of the one who stays.
    expect(conversation.agents.map(({ id }) => id)).toEqual([
      'lead',
      'team:code',
      'team:review',
      'team:write',
    ]);
    expect(deskOf(conversation, 'team:review')).toMatchObject({ provider: 'codex', model: 'm' });
    lead.send('Now the text');
    const [received = ''] = fake('claude').received;
    expect(received).toContain('- write (gemini)');
    expect(received).toContain('Now the text');
  });

  it('waits until nobody works', () => {
    const { conversation, lead } = setUp([...DUO]);
    lead.send('Make a page');
    expect(lead.staff('haiku', 'auto', [])).toBe(false);
    expect(conversation.model).toBe('opus');
    expect(conversation.team?.some(({ isFormer }) => isFormer)).toBe(false);
  });

  it('keeps the helpers that the person did not choose', () => {
    const { conversation, lead, team } = setUp([{ task: 'code', provider: 'codex' }]);
    team.summon(pick('image', 'codex'));
    lead.staff('opus', 'auto', []);
    expect(conversation.agents.map(({ id }) => id)).toEqual(['lead', 'team:image']);
    lead.staff('opus', 'auto', [pick('image', 'codex')]);
    expect(conversation.team?.at(-1)?.isHelper).toBeUndefined();
    lead.staff('opus', 'auto', []);
    expect(conversation.agents.map(({ id }) => id)).toEqual(['lead']);
  });
});

describe('suggestTeam', () => {
  const info = (id: ProviderId, changes: Partial<ProviderInfo> = {}): ProviderInfo =>
    ({
      id,
      isFound: true,
      models: [{ id: 'm', name: 'm' }],
      quota: null,
      ...changes,
    }) as ProviderInfo;
  const all = [info('claude'), info('codex'), info('gemini'), info('local'), info('online')];

  it('gives each brand a part of the work, and never takes a paid one', () => {
    const team = suggestTeam(suggestConfig(all), all);
    expect(Object.values(team ?? {}).map((ref) => ref.split('/')[0])).toEqual([
      'claude',
      'codex',
      'gemini',
      'local',
      'codex',
    ]);
  });

  it('leaves out who is missing or tired', () => {
    const tired = info('codex', {
      quota: { fiveHour: { used: 100, resetsAt: null }, week: null } as ProviderInfo['quota'],
    });
    const some = [info('claude'), tired, info('gemini', { isFound: false })];
    const team = suggestTeam(suggestConfig(some), some);
    expect(Object.keys(team ?? {})).toEqual(['lead']);
    expect(suggestTeam(suggestConfig([]), [])).toBeNull();
  });

  it('proposes the team that the person kept', () => {
    const config = { ...suggestConfig(all), team: { lead: 'gemini/m', design: 'online/m' } };
    expect(suggestTeam(config, all)).toEqual(config.team);
    const offline = all.filter(({ id }) => id !== 'online');
    expect(suggestTeam(config, offline)).toEqual({ lead: 'gemini/m' });
  });

  it('proposes each brand once for a seat, the best first', () => {
    const means = { providers: all, tools: [], direct: [OWN_CARD] };
    expect(candidatesFor('review', means).map((ref) => ref.split('/')[0])).toHaveLength(4);
    expect(candidatesFor('video', means)).toContain(OWN_CARD);
    for (const ref of candidatesFor('image', means)) expect(ref).not.toMatch(/^claude|^local/);
  });

  it('shares the talents without giving one to two brands', () => {
    const means = { providers: all, tools: [], direct: [OWN_CARD] };
    const config = suggestConfig(all);
    const talents = PROVIDER_IDS.map((id) => talentsOf(id, config, means));
    expect(new Set(talents.flat()).size).toBe(talents.flat().length);
    expect(talentsOf('online', config, means)).toEqual([]);
    expect(talentsOf('local', config, means)).toContain('video');
  });

  describe('chosen by Auto', () => {
    const means = { providers: all, tools: [], direct: [OWN_CARD] };
    const config = suggestConfig(all);
    const brandsOf = (team: object = {}): Record<string, string | undefined> =>
      Object.fromEntries(Object.entries(team).map(([seat, ref]) => [seat, ref.split('/')[0]]));

    it('lets the best AI for the main work lead, and calls others for the rest', () => {
      const site = teamFor(['code', 'image', 'review'], config, means);
      expect(brandsOf(site?.team)).toEqual({ lead: 'claude', image: 'codex', review: 'codex' });
      expect(site).toMatchObject({ own: ['code'], missing: [] });
      expect(teamFor(['image', 'video'], config, means)?.team.video).toBe(OWN_CARD);
    });

    it('needs a single AI for a simple request, even another one than usual', () => {
      const search = teamFor(['search'], config, means);
      expect(brandsOf(search?.team)).toEqual({ lead: 'gemini' });
      expect(search?.own).toEqual(['search']);
      expect(brandsOf(teamFor([], config, means)?.team)).toEqual({ lead: 'claude' });
    });

    it('never lets a brand check its own work', () => {
      const mine = { ...config, models: { ...config.models, code: 'codex/default' } };
      const { lead, review } = brandsOf(teamFor(['code', 'review'], mine, means)?.team);
      expect(lead).toBe('codex');
      expect(review).not.toBe('codex');
      const alone = { ...means, providers: [info('claude')] };
      expect(teamFor(['code', 'review'], config, alone)?.team.review).toBeUndefined();
    });

    it('spares an AI that has little quota left', () => {
      const quota = { fiveHour: { used: 93, resetsAt: null }, week: null } as ProviderInfo['quota'];
      const some = [info('claude', { quota }), info('codex'), info('gemini')];
      const team = teamFor(['code'], config, { ...means, providers: some })?.team;
      expect(brandsOf(team)).toEqual({ lead: 'codex' });
    });

    it('replaces a model that was retired', () => {
      const old = { ...config, models: { ...config.models, search: 'gemini/former' } };
      const some = all.map((one) =>
        one.id === 'gemini' ? info('gemini', { models: [{ id: 'new', name: 'New' }] }) : one,
      );
      const team = teamFor(['search'], old, { ...means, providers: some })?.team;
      expect(team?.lead).toBe('gemini/default');
    });

    it('says what nobody can do here, and gives nothing without any AI', () => {
      expect(teamFor(['code', 'sound'], config, means)?.missing).toEqual(['sound']);
      expect(teamFor(['code'], config, { ...means, providers: [] })).toBeNull();
    });
  });
});

describe('the check of the work', () => {
  const change = (fake: Fake, id: string, kind: 'write' | 'edit'): void => {
    const { log } = fake.host;
    log.startActivity(log.lead, id, { kind, title: 'index.html', lines: [] });
    log.finishActivity(id, false);
  };
  const isReminded = ({ received }: Fake): boolean =>
    received.at(-1)?.startsWith('<reminder>') === true;

  it('is asked for when the lead forgot it, once', () => {
    const { conversation, lead, fake } = setUp([...DUO]);
    lead.send('Make a page');
    change(fake('claude'), 'a', 'write');
    fake('claude').finish('Done');
    expect(isReminded(fake('claude'))).toBe(true);
    // The person sees that the work goes on, but not the reminder.
    expect(deskOf(conversation, 'lead')?.status).toBe('working');
    expect(conversation.messages.map(({ text }) => text)).toEqual(['Make a page', 'Done']);
    fake('claude').finish('Checked');
    expect(fake('claude').received).toHaveLength(2);
    expect(deskOf(conversation, 'lead')?.status).toBe('done');
  });

  it('is not asked for twice', async () => {
    const { lead, team, fake } = setUp([...DUO]);
    lead.send('Make a page');
    change(fake('claude'), 'a', 'write');
    const answer = team.ask('review', 'Check it', never);
    fake('gemini').finish('Good');
    await answer;
    fake('claude').finish('Done');
    expect(fake('claude').received).toHaveLength(1);
  });

  it('is not needed for a question, a word to change, or without a reviewer', () => {
    const { lead, fake } = setUp([...DUO]);
    lead.send('What is it?');
    fake('claude').finish('A page');
    lead.send('Change a word');
    change(fake('claude'), 'a', 'edit');
    fake('claude').finish('Done');
    expect(fake('claude').received.some((text) => text.startsWith('<reminder>'))).toBe(false);
    lead.send('Change everything');
    for (const id of ['b', 'c', 'd']) change(fake('claude'), id, 'edit');
    fake('claude').finish('Done');
    expect(isReminded(fake('claude'))).toBe(true);

    const alone = setUp([{ task: 'code', provider: 'codex' }]);
    alone.lead.send('Make a page');
    change(alone.fake('claude'), 'a', 'write');
    alone.fake('claude').finish('Done');
    expect(alone.fake('claude').received).toHaveLength(1);
  });

  it('is left aside when the person stops the work, or when it failed', async () => {
    const { lead, fake } = setUp([...DUO]);
    lead.send('Make a page');
    change(fake('claude'), 'a', 'write');
    await lead.stop();
    fake('claude').host.turnEnded();
    expect(fake('claude').received).toHaveLength(1);
    lead.send('Again');
    change(fake('claude'), 'b', 'write');
    fake('claude').finish('No', 'Broken');
    expect(fake('claude').received).toHaveLength(2);
  });
});

describe('who works for a request', () => {
  const crewOf = ({ messages }: Conversation) =>
    messages.filter(({ from }) => from === 'user').map(({ crew }) => crew);

  it('is written under it, with what each one is asked to do', async () => {
    const { conversation, lead, team, fake } = setUp([...DUO]);
    lead.send('Make a page', ['code', 'image', 'review']);
    const [first] = conversation.messages;
    expect(first?.isAuto).toBe(true);
    // Nobody is there for the pictures: the lead takes care of them.
    expect(first?.crew).toEqual([
      { seat: 'lead', who: 'claude/opus', own: ['image'] },
      { seat: 'code', who: 'codex/default' },
      { seat: 'review', who: 'gemini/default' },
    ]);
    const answer = team.ask('code', 'Goal: write index.html\nwith…', never, 'The first page');
    fake('codex').finish('Done');
    await answer;
    expect(first?.crew?.[1]?.asked).toEqual(['The first page']);
  });

  it('is told again only when somebody changed or was called', async () => {
    const { conversation, lead, team, fake } = setUp([...DUO]);
    lead.send('One');
    fake('claude').finish('Done');
    lead.send('Two');
    expect(crewOf(conversation).map((crew) => crew?.length)).toEqual([3, undefined]);
    const answer = team.ask('review', 'Check', never);
    fake('gemini').finish('Good');
    await answer;
    expect(crewOf(conversation)[1]).toEqual([
      { seat: 'review', who: 'gemini/default', asked: ['Check'] },
    ]);
    fake('claude').finish('Done');
    // The level of effort does not make another team.
    lead.staff('opus', 'high', [{ ...DUO[0], model: 'default' }]);
    lead.send('Three');
    expect(crewOf(conversation)[2]?.map(({ seat }) => seat)).toEqual(['lead', 'code']);
  });

  it('needs no words for a single AI that the person chose', () => {
    const { conversation, lead } = setUp([]);
    lead.send('Hello');
    expect(crewOf(conversation)).toEqual([undefined]);
    lead.send('Look', ['search']);
    expect(crewOf(conversation)[1]).toEqual([
      { seat: 'lead', who: 'claude/opus', own: ['search'] },
    ]);
  });
});

describe('the team on the screen', () => {
  it('shows the same people before and during the work', () => {
    const { conversation } = setUp([...DUO]);
    const [lead, code] = conversation.agents;
    expect(seedOfAgent(conversation, lead!)).toBe(seedOfSeat('claude', 'lead'));
    expect(seedOfAgent(conversation, code!)).toBe(seedOfSeat('codex', 'code'));
  });

  it('reads the team of a conversation, without those who left', () => {
    const { conversation, lead } = setUp([
      ...DUO,
      { task: 'video', provider: 'claude', tool: 'k' },
    ]);
    conversation.makers = { image: OWN_CARD };
    expect(planOf(conversation)).toEqual({
      lead: 'claude/opus',
      code: 'codex/default',
      review: 'gemini/default',
      video: 'tool/k',
      image: OWN_CARD,
    });
    lead.staff('opus', 'high', []);
    expect(planOf(conversation)).toEqual({ lead: 'claude/opus@high', image: OWN_CARD });
  });
});
