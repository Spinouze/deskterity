import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Agent, Conversation } from '../shared/protocol.ts';
import type { Recognizer } from '../web/dictation.ts';
import { shorten, tellStatus, understand } from '../web/talk-words.ts';
import { IDLE_MS, PAUSE_MS, Talk, type TalkState } from '../web/talk.ts';
import { newsOf } from '../web/TalkBar.tsx';
import { newConversation } from '../server/worklog.ts';

describe('What is said', () => {
  it.each([
    ['demande à Claude de créer un logo', 'claude', 'Créer un logo'],
    ['Dis à ChatGPT que le titre est trop long', 'codex', 'Le titre est trop long'],
    ['demande à l’IA locale de relire le fichier', 'local', 'Relire le fichier'],
    ['ask Gemini to check the page', 'gemini', 'Check the page'],
    ['Claude, change la couleur', 'claude', 'Change la couleur'],
    ['dis à Claude qu’il manque un titre', 'claude', 'Il manque un titre'],
    ['demande à Gemini d’ajouter une image', 'gemini', 'Ajouter une image'],
  ])('goes to the agent that is named: %s', (said, provider, text) => {
    expect(understand(said)).toEqual({ type: 'ask', provider, text });
  });

  it.each([
    'crée une page sur Claude Monet',
    'demande à Paul de venir',
    'Claude',
    'Claudette est ma tante',
    'arrête la conversation avec le client dans le texte',
  ])('goes to the current agent, whole: %s', (text) => {
    expect(understand(text)).toEqual({ type: 'ask', provider: null, text });
  });

  it('answers by itself about the work and the end', () => {
    expect(understand('Où en est Gemini ?')).toEqual({ type: 'status', provider: 'gemini' });
    expect(understand('où en sont les agents')).toEqual({ type: 'status', provider: null });
    expect(understand('What is Claude doing?')).toEqual({ type: 'status', provider: 'claude' });
    expect(understand('Arrête la conversation.')).toEqual({ type: 'close' });
    expect(understand('stop the conversation')).toEqual({ type: 'close' });
  });

  it('shortens a long answer at the end of a sentence', () => {
    expect(shorten('Fini.', 'La suite.')).toBe('Fini.');
    const long = shorten('Une phrase entière. '.repeat(60), 'La suite.');
    expect(long.length).toBeLessThan(620);
    expect(long).toMatch(/entière\.\nLa suite\.$/);
  });
});

const make = (provider: Conversation['provider'], lead: Partial<Agent>): Conversation => {
  const conversation = newConversation({
    id: provider,
    provider,
    folder: 'x',
    model: 'default',
    approvals: 'ask',
    effort: 'auto',
    text: 'x',
    now: 1,
  });
  return { ...conversation, agents: [{ ...conversation.agents[0], ...lead } as Agent] };
};
const activity = { id: 'a', at: 1, kind: 'edit' as const, lines: [], state: 'running' as const };
const pending = [{ id: 'p', agentId: 'lead', type: 'question' as const, items: [] }];

describe('News of the agents', () => {
  const claude = make('claude', {
    status: 'working',
    activities: [{ ...activity, title: 'index.html' }],
  });
  const gemini = { ...make('gemini', { status: 'waiting' }), pending };
  const codex = make('codex', { status: 'done' });

  it('come from their real state', () => {
    const all = [claude, gemini, codex];
    expect(tellStatus(all, null, 'fr')).toBe(
      'Claude travaille : modifie index.html. Gemini attend ta réponse, à l’écran.',
    );
    expect(tellStatus(all, 'codex', 'en')).toBe('GPT is done.');
    expect(tellStatus([codex], null, 'fr')).toBe('');
    expect(tellStatus(all, 'local', 'fr')).toBe('');
    expect(tellStatus([make('local', { status: 'done' })], 'local', 'fr')).toBe(
      'L’IA locale a terminé.',
    );
  });

  it('are told once', () => {
    const done = make('claude', { status: 'done' });
    expect(newsOf(claude, done)).toBe('answer');
    expect(newsOf(done, done)).toBeNull();
    expect(newsOf(claude, { ...claude, pending })).toBe('waiting');
    expect(newsOf({ ...claude, pending }, { ...claude, pending })).toBeNull();
    expect(newsOf(claude, make('claude', { status: 'failed' }))).toBe('failed');
    expect(newsOf(claude, make('claude', { status: 'paused' }))).toBeNull();
  });
});

describe('A conversation by voice', () => {
  class Fake {
    static all: Fake[] = [];
    isOn = false;
    onresult: ((event: { results: { transcript: string }[][] }) => void) | null = null;
    onerror: ((event: { error: string }) => void) | null = null;
    onend: (() => void) | null = null;
    constructor() {
      Fake.all.push(this);
    }
    start(): void {
      this.isOn = true;
    }
    stop(): void {
      this.end();
    }
    abort(): void {
      this.end();
    }
    end(): void {
      this.isOn = false;
      this.onend?.();
    }
  }
  const open = (): Fake[] => Fake.all.filter(({ isOn }) => isOn);
  const hear = (transcript: string): void => open()[0]?.onresult?.({ results: [[{ transcript }]] });
  let said: string[];
  let read: string[];
  let closed: unknown[];
  let states: TalkState[];
  let isBusy: boolean;
  let finish: () => void;
  let talk: Talk;

  beforeEach(() => {
    vi.useFakeTimers();
    Fake.all = [];
    [said, read, closed, states, isBusy] = [[], [], [], [], false];
    talk = new Talk({
      recognizer: Fake as unknown as Recognizer,
      language: 'fr',
      isHere: true,
      say: (text) => {
        read.push(text);
        return new Promise((resolve) => (finish = resolve));
      },
      hush: () => finish(),
      onSaid: (text) => said.push(text),
      onChange: (state) => states.push(state),
      onClose: (reason) => closed.push(reason),
      isBusy: () => isBusy,
    });
    talk.open();
  });
  afterEach(() => {
    talk.close();
    vi.useRealTimers();
  });

  it('sends after a silence, not between two words, then listens again', async () => {
    hear('crée une');
    await vi.advanceTimersByTimeAsync(PAUSE_MS - 100);
    hear('crée une page');
    await vi.advanceTimersByTimeAsync(PAUSE_MS - 100);
    expect(said).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    expect(said).toEqual(['crée une page']);
    await vi.advanceTimersByTimeAsync(500);
    expect(open()).toHaveLength(1);
  });

  it('closes the microphone while an agent speaks, one after the other', async () => {
    talk.announce('un');
    talk.announce('deux');
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toEqual(['un']);
    expect(open()).toHaveLength(0);
    finish();
    await vi.advanceTimersByTimeAsync(500);
    expect(read).toEqual(['un', 'deux']);
    talk.skip();
    await vi.advanceTimersByTimeAsync(500);
    expect(open()).toHaveLength(1);
    expect(states.at(-1)?.step).toBe('listening');
  });

  it('never cuts the person', async () => {
    hear('attends je');
    talk.announce('fini');
    await vi.advanceTimersByTimeAsync(500);
    expect(read).toEqual([]);
    await vi.advanceTimersByTimeAsync(PAUSE_MS);
    expect(said).toEqual(['attends je']);
    expect(read).toEqual(['fini']);
  });

  it('forgets what was misheard', async () => {
    hear('n’importe quoi');
    talk.discard();
    await vi.advanceTimersByTimeAsync(PAUSE_MS * 2);
    expect(said).toEqual([]);
    expect(states.at(-1)?.heard).toBe('');
    expect(open()).toHaveLength(1);
  });

  it('goes on when the browser stops listening, but not for ever', async () => {
    await vi.advanceTimersByTimeAsync(5000);
    open()[0]?.end();
    await vi.advanceTimersByTimeAsync(500);
    expect(open()).toHaveLength(1);
    for (let count = 0; count < 10; count += 1) {
      open()[0]?.end();
      await vi.advanceTimersByTimeAsync(500);
    }
    expect(closed).toEqual(['voiceFailed']);
  });

  it('closes the microphone after a long silence, unless an agent works', async () => {
    isBusy = true;
    await vi.advanceTimersByTimeAsync(IDLE_MS + 1000);
    expect(closed).toEqual([]);
    isBusy = false;
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(closed).toEqual(['talkIdle']);
    expect(open()).toHaveLength(0);
  });

  it('says what is wrong with the microphone, and nothing more after the end', async () => {
    const [microphone] = open();
    microphone?.onerror?.({ error: 'not-allowed' });
    microphone?.end();
    expect(closed).toEqual(['voiceRefused']);
    talk.announce('trop tard');
    await vi.advanceTimersByTimeAsync(5000);
    expect(read).toEqual([]);
    expect(open()).toHaveLength(0);
  });
});
