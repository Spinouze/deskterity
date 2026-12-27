import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  findPlace,
  installPack,
  joinText,
  listen,
  type Problem,
  type Recognizer,
} from '../web/dictation.ts';
import { readPreferences } from '../web/preferences.tsx';
import {
  findOffline,
  findVoice,
  languageOf,
  pickVoice,
  speakable,
  toPieces,
} from '../web/speech.ts';

class Fake {
  static last: Fake;
  lang = '';
  continuous = false;
  interimResults = false;
  processLocally = false;
  onresult: ((event: { results: { transcript: string }[][] }) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn();
  stop = vi.fn();
  abort = vi.fn();
  constructor() {
    Fake.last = this;
  }
  hear(...texts: string[]): void {
    this.onresult?.({ results: texts.map((transcript) => [{ transcript }]) });
  }
}
const browser = (more: object = {}): Recognizer =>
  Object.assign(class extends Fake {}, more) as unknown as Recognizer;

afterEach(() => vi.restoreAllMocks());

describe('Dictation', () => {
  const texts: string[] = [];
  const ends: (Problem | null)[] = [];
  const start = (isHere = true): ReturnType<typeof listen> => {
    texts.length = 0;
    ends.length = 0;
    return listen(
      browser(),
      { language: 'fr', isHere, before: 'Bonjour.' },
      { onText: (text) => texts.push(text), onEnd: (problem) => ends.push(problem) },
    );
  };

  it('prefers the computer, then a download, then online', async () => {
    const place = (answer: string): Promise<string> =>
      findPlace(browser({ available: () => Promise.resolve(answer) }), 'fr');
    expect(await place('available')).toBe('here');
    expect(await place('downloadable')).toBe('download');
    expect(await place('unavailable')).toBe('online');
    expect(await findPlace(browser(), 'fr')).toBe('online');
    const broken = browser({ available: () => Promise.reject(new Error('x')) });
    expect(await findPlace(broken, 'fr')).toBe('online');
    expect(await installPack(browser(), 'fr')).toBe(false);
  });

  it('adds what it hears after the text, and corrects itself', () => {
    start();
    expect(Fake.last).toMatchObject({ lang: 'fr-FR', processLocally: true, continuous: true });
    Fake.last.hear('crée une');
    Fake.last.hear('crée une page ', ' avec un logo');
    expect(texts).toEqual(['Bonjour. crée une', 'Bonjour. crée une page avec un logo']);
    expect(joinText('', ' oui ')).toBe('oui');
    expect(joinText('a', '  ')).toBe('a');
  });

  it('only works online when it was asked to', () => {
    start(false);
    expect(Fake.last.processLocally).toBe(false);
  });

  it('says what is wrong, but not that nobody spoke', () => {
    const fail = (error: string): Problem | null | undefined => {
      start();
      Fake.last.onerror?.({ error });
      Fake.last.onend?.();
      return ends[0];
    };
    expect(fail('not-allowed')).toBe('voiceRefused');
    expect(fail('audio-capture')).toBe('voiceNoMicrophone');
    expect(fail('something-new')).toBe('voiceFailed');
    expect(fail('no-speech')).toBeNull();
  });

  it('keeps the last words after a stop, and nothing once the text was sent', () => {
    start().stop();
    Fake.last.hear('fin');
    expect(texts).toEqual(['Bonjour. fin']);
    start().abort();
    Fake.last.hear('trop tard');
    Fake.last.onend?.();
    expect(texts).toEqual([]);
    expect(ends).toEqual([null]);
  });
});

describe('Reading aloud', () => {
  it('leaves out the code, the addresses and the formatting', () => {
    const answer =
      '## Fini\n\nJ’ai créé **la page** `a.html` :\n```html\n<p>x</p>\n```\n- voir [le site](https://a.b/c)\n- https://a.b';
    expect(speakable(answer)).toBe('Fini\nJ’ai créé la page a.html :\nvoir le site');
    expect(speakable('```\nonly code')).toBe('');
  });

  it('gives short pieces, without losing a word', () => {
    const long = `${'mot '.repeat(120)}fin. Voilà !`;
    const pieces = toPieces(long);
    expect(pieces.every(({ length }) => length <= 200)).toBe(true);
    expect(pieces.join(' ')).toBe(long);
    expect(toPieces('a'.repeat(500)).join('')).toHaveLength(500);
  });

  it('uses the voice of the language of the answer, and only from this computer', () => {
    expect(languageOf('The page is ready and you can open it', 'fr')).toBe('en');
    expect(languageOf('La page est prête', 'en')).toBe('fr');
    expect(languageOf('OK', 'fr')).toBe('fr');
    const voices = [
      { lang: 'fr-FR', localService: false },
      { lang: 'fr_CA', localService: true },
      { lang: 'en-US', localService: true },
    ];
    expect(findVoice(voices, 'fr')).toBe(voices[1]);
    expect(findVoice(voices.slice(0, 1), 'fr')).toBeUndefined();
  });

  it('only reads online once the person accepted, with the chosen voice', () => {
    const voice = (name: string, lang: string, localService: boolean) => ({
      name,
      lang,
      localService,
    });
    const own = voice('Microsoft Julie - French (France)', 'fr-FR', true);
    const charline = voice(
      'Microsoft Charline Online (Natural) - French (Belgium)',
      'fr-BE',
      false,
    );
    const thierry = voice('Microsoft Thierry Online (Natural) - French (Canada)', 'fr-CA', false);
    const other = voice('Google français', 'fr-FR', false);
    const ava = voice('Microsoft Ava Online (Natural) - English (United States)', 'en-US', false);
    const all = [other, thierry, own, ava, charline];
    const pick = (onlineSpeech: boolean | null, fr = '') =>
      pickVoice(all, 'fr', { onlineSpeech, voices: { fr, en: '' } });
    expect(pick(null)).toBe(own);
    expect(pick(false, 'Thierry')).toBe(own);
    expect(pick(true)).toBe(charline);
    expect(pick(true, 'Thierry')).toBe(thierry);
    expect(pick(true, own.name)).toBe(own);
    expect(pick(true, 'Gone')).toBe(charline);
    expect(pickVoice(all, 'en', { onlineSpeech: true, voices: { fr: '', en: '' } })).toBe(ava);
    expect(
      pickVoice([other], 'fr', { onlineSpeech: true, voices: { fr: '', en: '' } }),
    ).toBeUndefined();
    expect(readPreferences(null, 'fr')).toMatchObject({
      onlineSpeech: null,
      voices: { fr: '', en: '' },
    });
    expect(
      readPreferences('{"onlineSpeech":"yes","voices":{"fr":3}}', 'fr').onlineSpeech,
    ).toBeNull();
  });

  it('reads with a downloaded voice only while it is here', () => {
    const pack = {
      language: 'fr' as const,
      voices: ['Estelle'],
      size: 1,
      percent: null,
      hasFailed: false,
    };
    const choice = { onlineSpeech: null, voices: { fr: 'offline:Estelle', en: 'offline:Estelle' } };
    expect(findOffline([{ ...pack, isReady: true }], 'fr', choice)).toBe('Estelle');
    expect(findOffline([{ ...pack, isReady: true }], 'en', choice)).toBeUndefined();
    expect(findOffline([{ ...pack, isReady: false }], 'fr', choice)).toBeUndefined();
  });

  it('is off, like online dictation, until the person asks', () => {
    expect(readPreferences(null, 'fr')).toMatchObject({ readsAloud: false, onlineVoice: false });
    expect(readPreferences('{"onlineVoice":"yes"}', 'fr').onlineVoice).toBe(false);
  });
});
