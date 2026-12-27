import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A place where the clocks change. Set once: Windows does not come back to its own hour.
vi.hoisted(() => (process.env.TZ = 'Europe/Paris'));

import { App } from '../server/app.ts';
import { Attachments } from '../server/attachments.ts';
import type { Host } from '../server/driver.ts';
import { MediaStore } from '../server/media.ts';
import { Previews } from '../server/preview.ts';
import { Projects } from '../server/projects.ts';
import { findProviders } from '../server/providers.ts';
import { Schedule, TOO_LATE_MS } from '../server/schedule.ts';
import { SettingsFile } from '../server/settings.ts';
import { Store } from '../server/store.ts';
import { ToolHub } from '../server/tools.ts';
import { Vault } from '../server/vault.ts';
import { suggestConfig } from '../shared/config.ts';
import { PROVIDER_IDS, type Conversation, type ServerMessage } from '../shared/protocol.ts';
import { EVERY_DAY, nextOf, WORK_DAYS, type When } from '../shared/schedule.ts';
import { describeWhen, formatMoment, momentOf, whenOf } from '../web/when.ts';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
/** A Friday. */
const NOON = new Date(2026, 11, 25, 12, 0).getTime();
const daily = (hour: number, days = EVERY_DAY): When => ({ kind: 'days', days, hour, minute: 0 });

describe('the next time', () => {
  it('is today when the hour is still to come, or the next chosen day', () => {
    expect(nextOf(daily(13), NOON)).toBe(NOON + HOUR);
    expect(nextOf(daily(12), NOON)).toBe(NOON + DAY);
    expect(nextOf(daily(9, WORK_DAYS), NOON)).toBe(new Date(2026, 11, 28, 9).getTime());
    // The same day of the next week.
    expect(nextOf(daily(12, [5]), NOON)).toBe(new Date(2027, 0, 1, 12).getTime());
  });

  it('comes once, or after some hours', () => {
    expect(nextOf({ kind: 'once', at: NOON }, NOON - 1)).toBe(NOON);
    expect(nextOf({ kind: 'once', at: NOON }, NOON)).toBeNull();
    expect(nextOf({ kind: 'hours', every: 3 }, NOON)).toBe(NOON + 3 * HOUR);
  });

  it('keeps its hour when the clocks change', () => {
    const before = new Date(2026, 2, 28, 8).getTime();
    const next = nextOf(daily(8), before) ?? 0;
    expect(new Date(next).getHours()).toBe(8);
    expect(next - before).toBe(23 * HOUR);
  });
});

describe('the fields', () => {
  it('give back what they received', () => {
    const all: When[] = [
      daily(7),
      daily(7, [1, 4]),
      { kind: 'once', at: NOON },
      { kind: 'hours', every: 6 },
    ];
    for (const when of all) expect(whenOf(momentOf(when, NOON))).toEqual(when);
  });

  it('say when something is missing', () => {
    const usual = momentOf(undefined, NOON);
    expect(whenOf(usual)).toEqual({ kind: 'once', at: new Date(2026, 11, 26, 8).getTime() });
    expect(whenOf({ ...usual, date: '' })).toBeNull();
    expect(whenOf({ ...usual, time: '' })).toBeNull();
    expect(whenOf({ ...usual, kind: 'days', days: [] })).toBeNull();
    expect(whenOf({ ...usual, kind: 'hours', every: '0' })).toBeNull();
    expect(whenOf({ ...usual, kind: 'hours', every: '' })).toBeNull();
  });

  it('are told in words', () => {
    expect(describeWhen(daily(8), NOON, 'fr')).toBe('Chaque jour à 08:00');
    expect(describeWhen(daily(8, WORK_DAYS), NOON, 'fr')).toBe('Du lundi au vendredi à 08:00');
    expect(describeWhen(daily(8, [0, 1]), NOON, 'fr')).toBe('Chaque lundi et dimanche à 08:00');
    expect(describeWhen({ kind: 'hours', every: 1 }, NOON, 'en')).toBe('Every hour');
    expect(formatMoment(NOON + DAY, NOON, 'fr')).toBe('demain à 12:00');
    expect(formatMoment(NOON - DAY, NOON, 'fr')).toBe('hier à 12:00');
    expect(formatMoment(NOON + 3 * DAY, NOON, 'fr')).toBe('lundi 28 décembre à 12:00');
  });
});

describe('in the app', () => {
  let home: string;
  let app: App;
  let isOnline: boolean;
  let providers: ReturnType<typeof findProviders>;
  let hosts: Host[];
  let sent: string[];
  let news: ServerMessage[];

  async function start(): Promise<void> {
    providers = findProviders(home);
    for (const id of PROVIDER_IDS) providers[id].discover = async () => undefined;
    for (const id of ['claude', 'codex'] as const) {
      Object.assign(providers[id].info, { isFound: true, models: [{ id: 'one', name: 'One' }] });
      providers[id].start = (host) => {
        hosts.push(host);
        host.log.conversation.sessionId ??= 'mine';
        return {
          send: (text) => void sent.push(text),
          judge: async () => undefined,
          interrupt: async () => undefined,
          compact: async () => true,
          close: () => undefined,
        };
      };
    }
    const vault = new Vault(path.join(home, 'accounts.json'));
    const media = new MediaStore(path.join(home, 'media'));
    app = new App({
      schedule: new Schedule(path.join(home, 'scheduled.json')),
      isReachable: async () => isOnline,
      attachments: new Attachments(path.join(home, 'attachments')),
      projects: new Projects(path.join(home, 'projects.json'), path.join(home, 'made')),
      previews: new Previews('test'),
      vault,
      media,
      providers,
      tools: new ToolHub(vault, media, 1),
      store: new Store(path.join(home, 'conversations')),
      settings: new SettingsFile(path.join(home, 'config.yaml')),
    });
    await app.load();
    app.connect((message) => news.push(message));
    await app.discover();
  }
  beforeEach(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), 'deskterity-later-'));
    isOnline = true;
    hosts = [];
    sent = [];
    news = [];
    await start();
  });
  afterEach(async () => {
    await app.close();
    await rm(home, { recursive: true, force: true });
  });

  const say = async (message: object): Promise<ServerMessage[]> => {
    const answers: ServerMessage[] = [];
    await app.receive(JSON.stringify(message), (answer) => answers.push(answer));
    return answers;
  };
  const request = {
    project: { name: 'Bakery' },
    provider: 'claude',
    model: 'one',
    approvals: 'auto',
    effort: 'auto',
    text: 'Bake bread',
  };
  const plan = async (when: When, more: object = {}): Promise<void> => {
    expect(await say({ type: 'schedule', request: { ...request, ...more }, when })).toEqual([]);
  };
  const list = () => {
    const last = news.findLast(({ type }) => type === 'scheduled' || type === 'hello');
    return last?.type === 'scheduled' || last?.type === 'hello' ? last.scheduled : [];
  };
  const only = () => {
    const [one] = list();
    if (!one) throw new Error('Nothing is planned.');
    return one;
  };
  /** The clock of the app comes to this moment. */
  const pass = async (now: number): Promise<void> => {
    const before = news.length;
    app.wake(now);
    // It writes files first: a busy disk needs more than the usual second.
    await vi.waitFor(
      () => expect(news.slice(before).some(({ type }) => type === 'scheduled')).toBe(true),
      { timeout: 4000 },
    );
  };
  const stay = async (now: number): Promise<void> => {
    app.wake(now);
    await new Promise((resolve) => setTimeout(resolve, 30));
  };
  const saved = async (): Promise<Conversation[]> => {
    await app.close();
    return new Store(path.join(home, 'conversations')).load();
  };

  it('leaves at its moment, not before, and without changing the page', async () => {
    await plan({ kind: 'once', at: Date.now() + HOUR });
    expect(app.isExpecting()).toBe(true);
    await stay(Date.now() + HOUR - 1000);
    expect(sent).toEqual([]);
    await pass(Date.now() + HOUR);
    expect(sent).toEqual([expect.stringContaining('Bake bread')]);
    expect(only()).toMatchObject({ next: null, last: { conversationId: expect.any(String) } });
    expect(news.some((one) => one.type === 'conversation' && one.created)).toBe(false);
    expect(app.isExpecting()).toBe(false);
    await stay(Date.now() + 2 * HOUR);
    expect(sent).toHaveLength(1);
  });

  it('leaves each day, in the project of the first time', async () => {
    await plan({ kind: 'hours', every: 24 });
    const first = only().next ?? 0;
    await pass(first + 1000);
    expect(only()).toMatchObject({ next: first + 1000 + DAY });
    expect(only().request.project).toEqual({ folder: path.join(home, 'made', 'Bakery') });
    hosts[0]?.log.endTurn(null);
    await pass(first + DAY + 2000);
    expect(sent).toHaveLength(2);
    const [one, other] = await saved();
    expect(one?.folder).toBe(other?.folder);
  });

  it('does not begin again before the former one is over', async () => {
    await plan({ kind: 'hours', every: 1 });
    await pass((only().next ?? 0) + 1);
    const conversationId = only().last?.conversationId;
    await pass((only().next ?? 0) + 1);
    expect(sent).toHaveLength(1);
    expect(only().last).toMatchObject({ conversationId, problem: 'agent-busy' });
  });

  it('puts away what was read, and keeps what was not', async () => {
    await plan({ kind: 'hours', every: 1 });
    await pass((only().next ?? 0) + 1);
    const first = only().last?.conversationId;
    hosts[0]?.log.endTurn(null);
    await pass((only().next ?? 0) + 1);
    const second = only().last?.conversationId;
    hosts[1]?.log.endTurn(null);
    // The page opens the second one, then goes elsewhere.
    const page = (message: ServerMessage): void => void news.push(message);
    const leave = app.connect(page);
    await app.receive(JSON.stringify({ type: 'open', conversationId: second }), page);
    leave();
    await pass((only().next ?? 0) + 1);
    const all = await saved();
    const archived = all.filter(({ isArchived }) => isArchived).map(({ id }) => id);
    expect(archived).toEqual([second]);
    expect(all.map(({ id }) => id)).toContain(first);
  });

  it('leaves late after a night, and says that it was missed after days', async () => {
    await plan({ kind: 'once', at: Date.now() + HOUR });
    await plan({ kind: 'once', at: Date.now() + TOO_LATE_MS + 2 * HOUR }, { text: 'Bake a cake' });
    await pass(Date.now() + HOUR + TOO_LATE_MS + 1000);
    expect(sent).toEqual([]);
    expect(list().map(({ missed }) => missed !== undefined)).toEqual([false, true]);
    await pass(Date.now() + 2 * TOO_LATE_MS);
    expect(sent).toEqual([expect.stringContaining('Bake a cake')]);
  });

  it('waits for the network after a night, but not for ever', async () => {
    const at = Date.now() + HOUR;
    await plan({ kind: 'once', at });
    isOnline = false;
    await stay(at + 1000);
    expect(sent).toEqual([]);
    expect(only().next).toBe(at);
    isOnline = true;
    await pass(at + 20_000);
    expect(sent).toHaveLength(1);

    await plan({ kind: 'once', at }, { text: 'Bake a cake' });
    isOnline = false;
    await stay(at + 1000);
    await pass(at + 11 * 60_000);
    expect(sent).toHaveLength(2);
  });

  it('stays while its question waits for the person', async () => {
    await plan({ kind: 'once', at: Date.now() + HOUR });
    await pass(Date.now() + HOUR);
    expect(app.isExpecting()).toBe(false);
    const { conversation } = hosts[0]?.log ?? {};
    conversation?.pending.push({ id: 'q', agentId: 'lead', type: 'errand' } as never);
    expect(app.isExpecting()).toBe(true);
  });

  it('is still there after a restart, with its files', async () => {
    const given = '0b0f8f0e-7a35-4a6d-9e0b-0f5b5f7f3a11';
    await plan(daily(8));
    const file = path.join(home, 'scheduled.json');
    const [one] = JSON.parse(await readFile(file, 'utf8'));
    one.request.files = [given];
    await app.close();
    await writeFile(file, JSON.stringify([one]));
    const kept = path.join(home, 'attachments', given);
    await mkdir(kept, { recursive: true });
    await start();
    await vi.waitFor(() => expect(only()).toMatchObject({ id: one.id, when: daily(8) }));
    expect(app.isExpecting()).toBe(true);
  });

  it('is paused, changed, started now and forgotten', async () => {
    await plan(daily(8));
    const { id } = only();
    await say({ type: 'reschedule', id, isOn: false });
    expect(only().next).toBeNull();
    expect(app.isExpecting()).toBe(false);
    await say({ type: 'reschedule', id, text: 'Bake a pie', approvals: 'edits' });
    expect(only()).toMatchObject({ next: null, request: { text: 'Bake a pie' } });
    await say({ type: 'reschedule', id, isOn: true, when: daily(9) });
    expect(only().next).toBe(nextOf(daily(9), Date.now()));
    await say({ type: 'run-scheduled', id });
    expect(sent).toEqual([expect.stringContaining('Bake a pie')]);
    expect(only().next).toBe(nextOf(daily(9), Date.now()));
    await say({ type: 'unschedule', id });
    expect(list()).toEqual([]);
  });

  it('refuses a moment that is over, and says why it could not leave', async () => {
    const past = { kind: 'once', at: Date.now() - 1 };
    expect(await say({ type: 'schedule', request, when: past })).toEqual([
      { type: 'error', code: 'too-early' },
    ]);
    await plan({ kind: 'hours', every: 1 });
    await pass((only().next ?? 0) + 1);
    hosts[0]?.log.endTurn(null);
    await rm(path.join(home, 'made', 'Bakery'), { recursive: true });
    await pass((only().next ?? 0) + 1);
    expect(only().last).toMatchObject({ problem: 'folder-not-found', conversationId: null });
    expect(only().next).not.toBeNull();
  });

  it('chooses again who works when it was Auto', async () => {
    const config = suggestConfig(Object.values(providers).map(({ info }) => info));
    await say({ type: 'configure', config });
    await plan({ kind: 'hours', every: 1 }, { auto: ['code'], makers: {} });
    await plan({ kind: 'hours', every: 1 }, { auto: ['code'] });
    await plan({ kind: 'hours', every: 1 }, { text: 'Chosen by the person' });
    // Its AI has nothing left at that moment.
    const empty = { used: 100, resetsAt: Date.now() + 9 * HOUR };
    providers.claude.info.quota = { fiveHour: empty, week: null };
    await pass(Date.now() + HOUR + 1000);
    expect(hosts.map(({ log }) => log.conversation.provider)).toEqual(['codex', 'codex', 'claude']);
  });
});
