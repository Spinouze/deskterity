import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Host, StartDriver } from '../server/driver.ts';
import type { Films } from '../server/films.ts';
import { isGoogleKey, makeWithGoogle } from '../server/google.ts';
import { Makers, MAX_MADE, type Order, type Studio } from '../server/makers.ts';
import { Session, type SessionOptions } from '../server/session.ts';
import { Team } from '../server/team.ts';
import { newConversation } from '../server/worklog.ts';
import { configSchema, makersFor, selectModel, suggestConfig } from '../shared/config.ts';
import type { Conversation, ProviderInfo, ToolInfo } from '../shared/protocol.ts';
import { faceOf, GEMINI_APP, GOOGLE_API, OWN_CARD } from '../shared/services.ts';

const never = new AbortController().signal;
let home: string;
let folder: string;
let downloads: string;
let count = 0;

beforeAll(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), 'deskterity-'));
});
afterAll(() => rm(home, { recursive: true, force: true }));
beforeEach(async () => {
  count += 1;
  folder = path.join(home, `project ${count}`);
  downloads = path.join(home, `downloads ${count}`);
  await mkdir(folder);
  await mkdir(downloads);
});

type Work = (request: string, host: Host) => Promise<void> | void;

/** A conversation whose AIs only do what the test tells them. */
function setUp(makers: string[], work: Work = () => undefined, change: Partial<Studio> = {}) {
  const started: string[] = [];
  const startAs =
    (name: string): StartDriver =>
    (host) => ({
      send: (request) => {
        started.push(name);
        void Promise.resolve(work(request, host)).then(() => {
          host.log.finishText('I did what I could.');
          host.log.endTurn(null);
          host.changed();
        });
      },
      judge: async () => undefined,
      interrupt: async () => host.log.endTurn(null),
      compact: async () => true,
      close: () => undefined,
    });
  const conversation: Conversation = newConversation({
    id: `c${count}`,
    provider: 'claude',
    folder,
    model: 'default',
    approvals: 'ask',
    effort: 'auto',
    text: 'Make a page',
    now: 0,
  });
  const optionsFor = (name: string): SessionOptions => ({
    start: startAs(name),
    tools: () => [],
    collect: async () => [],
    onChange: () => undefined,
    onQuota: () => undefined,
  });
  const session = new Session(conversation, optionsFor('claude'));
  const team = new Team(conversation, [], {
    sessionFor: ({ provider, tool }) => optionsFor(tool ?? provider),
    nameOf: ({ provider }) => provider,
    onChange: () => undefined,
  });
  session.team = team;
  const studio: Studio = {
    session,
    team,
    chosen: () => undefined,
    makers: () => makers,
    driver: () => ({ provider: 'claude', model: 'haiku' }),
    isReady: () => true,
    googleKey: () => 'a-key',
    ...change,
  };
  return { conversation, session, team, studio, started };
}

const order = (change: Partial<Order> = {}): Order => ({
  task: 'image',
  prompt: 'A red cat',
  file: 'images/cat.png',
  shape: 'square',
  seconds: 8,
  images: [],
  ...change,
});

/** The place that a request gives to the one who works. */
const placeIn = (request: string): string => /exactly here: (.+)/.exec(request)?.[1] ?? '';

describe('makers', () => {
  const makers = new Makers({ downloads: () => downloads });

  it('returns the job when the user writes and resumes waiting for the same file', async () => {
    const gate = Promise.withResolvers<void>();
    const { studio, session, conversation, started } = setUp(['codex/default'], async (request) => {
      if (request === 'How far?') return;
      await gate.promise;
      await writeFile(placeIn(request), 'a picture');
    });
    const first = makers.make(studio, order(), never);
    await vi.waitFor(() => expect(started).toContain('codex'));
    session.send('How far?');
    const answer = await first;
    expect(answer.status).toBe('working');
    const next = makers.wait(conversation.id, answer.job ?? '', never);
    gate.resolve();
    expect((await next).status).toBe('done');
  });

  it('let any AI have a picture made by another one', async () => {
    const paint: Work = (request) => writeFile(placeIn(request), 'a picture');
    const { conversation, team, studio, started } = setUp(['codex/default'], paint);
    const made = await makers.make(studio, order(), never);
    expect(made).toMatchObject({ status: 'done' });
    expect(made.text).toContain(path.join(folder, 'images', 'cat.png'));
    expect(started).toEqual(['codex']);
    // It has its own desk, but the lead does not manage it.
    expect(conversation.agents.map(({ id, provider }) => [id, provider])).toEqual([
      ['lead', undefined],
      ['team:image', 'codex'],
    ]);
    expect(team.tasks).toEqual([]);
    expect(team.briefing).toBe('');
  });

  it('go on with another subscription when the first one is empty', async () => {
    let tries = 0;
    const { conversation, studio, started } = setUp(
      ['gemini/default', 'codex/default'],
      async (request) => {
        tries += 1;
        if (tries === 2) await writeFile(placeIn(request), 'a picture');
      },
    );
    expect(await makers.make(studio, order(), never)).toMatchObject({ status: 'done' });
    expect(started).toEqual(['gemini', 'codex']);
    // What the first one used is still counted.
    expect(conversation.team?.map(({ provider, isFormer }) => [provider, isFormer])).toEqual([
      ['gemini', true],
      ['codex', undefined],
    ]);
  });

  it('never spend elsewhere when the person chose', async () => {
    const both = ['gemini/default', 'codex/default'];
    const { studio, started } = setUp(both, () => undefined);
    const made = await makers.make(studio, order({ by: 'codex/default' }), never);
    expect(made).toMatchObject({ status: 'failed', text: 'codex: I did what I could.' });
    expect(started).toEqual(['codex']);
    const video = setUp([GOOGLE_API], undefined, { chosen: () => 'tool/kling' });
    await makers.make(video.studio, order({ task: 'video', file: 'cat.mp4' }), never);
    expect(video.started).toEqual(['kling']);
  });

  it('refuse what is outside of the project, and what would be replaced', async () => {
    const { studio, started } = setUp(['codex/default']);
    await writeFile(path.join(folder, 'old.jpg'), 'mine');
    await writeFile(path.join(home, 'private.png'), 'private');
    for (const wrong of [
      { file: '../cat.png' },
      { file: path.join(home, 'cat.png') },
      { file: 'cat.exe' },
      { file: 'old.png' },
      { images: ['../private.png'] },
      { images: ['missing.png'] },
    ]) {
      expect(await makers.make(studio, order(wrong), never)).toMatchObject({ status: 'failed' });
    }
    expect(started).toEqual([]);
    expect(await readFile(path.join(folder, 'old.jpg'), 'utf8')).toBe('mine');
  });

  it('stop when an AI turns in circles, until the next request', async () => {
    const { conversation, studio } = setUp(['codex/default'], (request) =>
      writeFile(placeIn(request), 'a picture'),
    );
    for (let index = 0; index < MAX_MADE; index += 1) {
      const made = await makers.make(studio, order({ file: `${index}.png` }), never);
      expect(made.status).toBe('done');
    }
    expect((await makers.make(studio, order(), never)).status).toBe('failed');
    makers.begin(conversation.id);
    expect((await makers.make(studio, order(), never)).status).toBe('done');
  });

  it('make nothing for a plan, and explain when nobody can', async () => {
    const { conversation, studio } = setUp([]);
    expect((await makers.make(studio, order(), never)).text).toContain('Settings');
    conversation.approvals = 'plan';
    expect((await makers.make(studio, order(), never)).text).toContain('plan');
  });
});

describe('with a Google key', () => {
  it('asks for the price first, and makes nothing without a yes', async () => {
    const google = vi.fn(async () => Buffer.from('a video'));
    const makers = new Makers({ downloads: () => downloads, google });
    const { conversation, session, studio } = setUp([GOOGLE_API]);
    const video = order({ task: 'video', file: 'cat.mp4', seconds: 10 });
    const answer = async (decision: 'once' | 'refuse' | 'always') => {
      const made = makers.make(studio, video, never);
      await vi.waitFor(() => expect(conversation.pending).toHaveLength(1));
      const [pending] = conversation.pending;
      expect(pending).toMatchObject({ type: 'permission', title: 'cat.mp4' });
      if (pending?.type === 'permission') expect(pending.price).toBeCloseTo(0.7);
      session.reply({
        type: 'decide',
        conversationId: conversation.id,
        pendingId: pending?.id ?? '',
        decision,
      });
      return made;
    };
    expect(await answer('refuse')).toMatchObject({ status: 'failed' });
    expect(google).not.toHaveBeenCalled();
    expect(await answer('always')).toMatchObject({ status: 'done' });
    expect(await readFile(path.join(folder, 'cat.mp4'), 'utf8')).toBe('a video');
    // The person accepted for the whole conversation.
    const next = await makers.make(studio, { ...video, file: 'dog.mp4' }, never);
    expect(next.status).toBe('done');
    expect(conversation.agents.at(-1)).toMatchObject({ tool: GOOGLE_API, status: 'done' });
  });

  it('is stopped with the conversation', async () => {
    const makers = new Makers({ downloads: () => downloads });
    const { conversation, studio } = setUp([GOOGLE_API]);
    const made = makers.make(studio, order(), never);
    await vi.waitFor(() => expect(conversation.pending).toHaveLength(1));
    makers.stop(conversation.id);
    expect(await made).toMatchObject({ status: 'failed', text: 'The user stopped this.' });
    expect(conversation.pending).toEqual([]);
    expect(await readdir(folder)).toEqual(['images']);
  });
});

describe('with the Gemini app', () => {
  it('prepares the words, then takes the new file from the downloads', async () => {
    const makers = new Makers({ downloads: () => downloads });
    const { conversation, studio } = setUp([GEMINI_APP]);
    await writeFile(path.join(downloads, 'holidays.mp4'), 'an old video');
    const made = makers.make(studio, order({ task: 'video', file: 'videos/cat.mp4' }), never);
    await vi.waitFor(() => expect(conversation.pending).toHaveLength(1));
    expect(conversation.pending[0]).toMatchObject({ type: 'errand', file: 'videos/cat.mp4' });
    await new Promise((resolve) => setTimeout(resolve, 200));
    // The browser has not finished this one.
    await writeFile(path.join(downloads, 'other.mp4.crdownload'), 'half');
    await writeFile(path.join(downloads, 'Gemini.mp4'), 'the new video');
    expect(await made).toMatchObject({ status: 'done' });
    expect(await readFile(path.join(folder, 'videos', 'cat.mp4'), 'utf8')).toBe('the new video');
    expect(conversation.pending).toEqual([]);
    expect(await readdir(downloads)).toContain('Gemini.mp4');
  });

  it('gives up when the person refuses', async () => {
    const makers = new Makers({ downloads: () => downloads });
    const { conversation, session, studio } = setUp([GEMINI_APP]);
    const made = makers.make(studio, order(), never);
    await vi.waitFor(() => expect(conversation.pending).toHaveLength(1));
    session.reply({
      type: 'decide',
      conversationId: conversation.id,
      pendingId: conversation.pending[0]?.id ?? '',
      decision: 'refuse',
    });
    expect(await made).toMatchObject({ status: 'failed' });
  });
});

describe('the API of Google', () => {
  let server: Server;
  let base: string;
  let looks = 0;
  const seen: { url: string; key: unknown; body: string }[] = [];
  const read = async (request: IncomingMessage): Promise<string> => {
    const parts: Buffer[] = [];
    for await (const part of request) parts.push(part as Buffer);
    return Buffer.concat(parts).toString('utf8');
  };
  beforeAll(async () => {
    server = createServer(async (request, response) => {
      const { url = '', headers } = request;
      const body = await read(request);
      seen.push({ url, key: headers['x-goog-api-key'], body });
      const say = (status: number, value: unknown): void =>
        void response.writeHead(status).end(JSON.stringify(value));
      if (headers['x-goog-api-key'] !== 'good') {
        return say(400, [{ error: { message: 'API key not valid.' } }]);
      }
      if (url.startsWith('/models')) return say(200, {});
      if (url.includes(':download')) return void response.end('the bytes');
      if (url.startsWith('/files/')) {
        looks += 1;
        return say(200, { state: 'ACTIVE' });
      }
      const { model } = JSON.parse(body) as { model: string };
      const content = model.includes('omni')
        ? { type: 'video', uri: 'https://elsewhere.example/v1beta/files/abc-1:download?alt=media' }
        : { type: 'image', data: Buffer.from('pixels').toString('base64') };
      say(200, { steps: [{ type: 'thought' }, { type: 'model_output', content: [content] }] });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => void server.close());

  const wanted = {
    prompt: 'A cat',
    shape: 'tall' as const,
    seconds: 10,
    type: 'image/png' as const,
    images: [{ data: 'AAAA', type: 'image/png' }],
  };

  it('makes a video and only gives the key to Google', async () => {
    const video = await makeWithGoogle('good', { ...wanted, task: 'video' }, never, base);
    expect(video.toString()).toBe('the bytes');
    expect(looks).toBe(1);
    expect(JSON.parse(seen[0]?.body ?? '')).toEqual({
      model: 'gemini-omni-1.2-flash',
      input: [
        { type: 'image', data: 'AAAA', mime_type: 'image/png' },
        { type: 'text', text: 'A cat' },
      ],
      response_format: { type: 'video', aspect_ratio: '9:16', duration: '10s', delivery: 'uri' },
    });
    expect(seen.every(({ url }) => !url.includes('good'))).toBe(true);
  });

  it('makes a picture, and repeats the reason of a refusal', async () => {
    const image = await makeWithGoogle('good', { ...wanted, task: 'image' }, never, base);
    expect(image.toString()).toBe('pixels');
    await expect(
      makeWithGoogle('wrong', { ...wanted, task: 'image' }, never, base),
    ).rejects.toThrow('API key not valid.');
    expect([await isGoogleKey('good', base), await isGoogleKey('wrong', base)]).toEqual([
      true,
      false,
    ]);
  });
});

describe('the graphics card', () => {
  it('makes a video without asking, and shows how far it is', async () => {
    const { conversation, studio } = setUp([OWN_CARD]);
    const shown: string[] = [];
    const make = vi.fn<Films['make']>(async (_order, target, tell) => {
      tell(40);
      shown.push(conversation.agents.at(-1)?.activities[0]?.lines[0]?.text ?? '');
      await writeFile(target, 'a video');
    });
    const makers = new Makers({ downloads: () => downloads, films: { make } });
    const wanted = order({ task: 'video', file: 'videos/cat.webm', shape: 'wide', seconds: 5 });
    const made = await makers.make(studio, wanted, new AbortController().signal);
    expect(made).toMatchObject({ status: 'done' });
    // The only kind of file that it knows.
    expect(made.text).toContain('cat.mp4');
    expect(shown[0]).toContain('40 %');
    expect(conversation.pending).toEqual([]);
    expect(conversation.agents.at(-1)).toMatchObject({ tool: OWN_CARD, status: 'done' });
  });
});

describe('the choice', () => {
  const provider = (id: ProviderInfo['id'], used = 0): ProviderInfo => ({
    id,
    isFound: true,
    models: [],
    quota: { fiveHour: { used, resetsAt: null }, week: null },
  });
  const kling: ToolInfo = {
    name: 'kling',
    target: 'https://kling.ai/mcp',
    status: 'ready',
    tools: [],
    problem: null,
    loginUrl: null,
  };

  it('begins with what is free and needs nobody', () => {
    const means = {
      providers: [provider('claude'), provider('codex', 100), provider('gemini')],
      tools: [kling],
      direct: [GOOGLE_API],
    };
    expect(makersFor('image', means)).toEqual([
      'gemini/default',
      'codex/default',
      GOOGLE_API,
      'tool/kling',
      GEMINI_APP,
    ]);
    expect(makersFor('video', means)).toEqual([GOOGLE_API, 'tool/kling', GEMINI_APP]);
    expect(makersFor('video', { ...means, tools: [], direct: [] })).toEqual([GEMINI_APP]);
    // Free, and nobody has to help.
    const own = { ...means, direct: [GOOGLE_API, OWN_CARD] };
    expect(makersFor('video', own)[0]).toBe(OWN_CARD);
    expect(makersFor('image', own)).not.toContain(OWN_CARD);
    expect(makersFor('sound', means)).toEqual([]);
  });

  it('is kept in the configuration, and a request still goes to an AI', () => {
    const providers = [provider('claude'), provider('gemini')];
    const config = suggestConfig(providers);
    const models = { ...config.models, image: GOOGLE_API, video: GEMINI_APP, sound: 'tool/voices' };
    const own = configSchema.parse({ ...config, models });
    expect(own.models.video).toBe(GEMINI_APP);
    expect(selectModel(own, providers, 'Crée une image de chat')).toMatchObject({
      provider: 'claude',
      task: 'image',
    });
    const wrong = { ...config, models: { ...config.models, video: 'gemini/default' } };
    expect(configSchema.safeParse(wrong).success).toBe(false);
    expect(faceOf(GEMINI_APP).name).toBe('Gemini app');
  });
});
