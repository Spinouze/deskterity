import { useEffect, useState, useSyncExternalStore } from 'react';
import { LOCALES } from './dictation.ts';
import type { VoicePack } from '../shared/protocol.ts';
import type { Language } from './i18n.ts';

/** What is pleasant to hear: no code, no address, no formatting. */
export function speakable(text: string): string {
  return text
    .replace(/^```[^\n]*\n[\s\S]*?(?:^```[ \t]*$|$(?![\s\S]))/gm, '\n')
    .replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^\s*\|?(?:\s*:?-{2,}:?\s*\|?)+\s*$/gm, '')
    .replace(/^\s*\|(.*)\|\s*$/gm, (_, row: string) => row.replace(/\s*\|\s*/g, ', ').trim())
    .replace(/^\s*(?:#{1,6}|[-*•>]|\d+[.)])\s+/gm, '')
    .replace(/\*\*|`/g, '')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

const COMMON: Record<Language, RegExp> = {
  fr: /(?<!\p{L})(?:le|la|les|des|une|est|et|dans|pour|vous|tu|je|avec|sur|que)(?!\p{L})/giu,
  en: /(?<!\p{L})(?:the|is|and|of|to|in|for|you|with|it|this|that|are|was)(?!\p{L})/giu,
};

/** An agent may answer in the other language: it needs the other voice. */
export function languageOf(text: string, usual: Language): Language {
  const count = (language: Language): number => text.match(COMMON[language])?.length ?? 0;
  const other: Language = usual === 'fr' ? 'en' : 'fr';
  return count(other) > count(usual) * 2 ? other : usual;
}

const MAX_PIECE = 200;

/** Browsers may cut a long text: it is given in sentences. */
export function toPieces(text: string): string[] {
  return text
    .split(/(?<=[.!?…:;])\s+|\n/)
    .flatMap((sentence) => sentence.match(new RegExp(`.{1,${MAX_PIECE}}(?:\\s|$)|\\S+`, 'g')) ?? [])
    .map((piece) => piece.trim())
    .filter(Boolean);
}

/** The natural voices of Microsoft Edge that sound right, the usual one first. They read online. */
export const NATURAL: Record<Language, string[]> = {
  fr: ['Charline', 'Sylvie', 'Thierry', 'Fabrice'],
  en: ['Ava', 'Emma', 'Andrew', 'Brian', 'Sonia', 'Ryan'],
};

/** Which voices read. */
export interface VoiceChoice {
  /** The person accepts that their browser sends the text online. Null: not asked yet. */
  onlineSpeech: boolean | null;
  /** The chosen voice of each language, by `voiceKey`. Empty: the usual one. */
  voices: Record<Language, string>;
}

type Named = Pick<SpeechSynthesisVoice, 'name' | 'lang' | 'localService'>;
const naturalName = (voice: Named, language: Language): string | undefined =>
  voice.localService || !voice.lang.startsWith(language)
    ? undefined
    : NATURAL[language].find((name) => voice.name.startsWith(`Microsoft ${name} Online`));

export const isNatural = (voice: Named, language: Language): boolean =>
  naturalName(voice, language) !== undefined;
export const voiceKey = (voice: Named, language: Language): string =>
  naturalName(voice, language) ?? voice.name;

/** A voice never reads online before the person accepted it. */
export function pickVoice<V extends Named>(
  voices: V[],
  language: Language,
  { onlineSpeech, voices: chosen }: VoiceChoice,
): V | undefined {
  const allowed = voices.filter(
    (voice) => voice.lang.startsWith(language) && (voice.localService || onlineSpeech === true),
  );
  const named = (name: string | undefined): V | undefined =>
    allowed.find((voice) => voiceKey(voice, language) === name);
  return (
    named(chosen[language]) ??
    NATURAL[language].map(named).find((voice) => voice !== undefined) ??
    findVoice(voices, language)
  );
}

const OFFLINE = 'offline:';
export const offlineKey = (voice: string): string => OFFLINE + voice;

/** The downloaded voice that was chosen, if it is still here. */
export function findOffline(
  packs: VoicePack[],
  language: Language,
  { voices }: VoiceChoice,
): string | undefined {
  const pack = packs.find((one) => one.language === language);
  return pack?.isReady
    ? pack.voices.find((voice) => offlineKey(voice) === voices[language])
    : undefined;
}

let packs: VoicePack[] = [];
export const setPacks = (next: VoicePack[]): void => {
  packs = next;
};

/** Only the voices of the computer: the others would send the text online. */
export const findVoice = <V extends Pick<SpeechSynthesisVoice, 'lang' | 'localService'>>(
  voices: V[],
  language: Language,
): V | undefined => {
  const own = voices.filter((voice) => voice.localService);
  const tag = (voice: V): string => voice.lang.replace('_', '-');
  return (
    own.find((voice) => tag(voice) === LOCALES[language]) ??
    own.find((voice) => tag(voice).startsWith(language))
  );
};

const VOICES_MS = 1500;
async function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  const voices = speechSynthesis.getVoices();
  if (voices.length > 0) return voices;
  await new Promise<void>((resolve) => {
    speechSynthesis.addEventListener('voiceschanged', () => resolve(), { once: true });
    setTimeout(resolve, VOICES_MS);
  });
  return speechSynthesis.getVoices();
}

/** Plays the sounds that the server makes. */
let player: HTMLAudioElement | null = null;

async function fetchSound(language: Language, voice: string, text: string): Promise<string> {
  const body = JSON.stringify({ language, voice, text });
  const response = await fetch('/speech', { method: 'POST', body });
  if (!response.ok) throw new Error(`${response.status}`);
  return URL.createObjectURL(await response.blob());
}

async function play(address: string): Promise<void> {
  const sound = new Audio(address);
  player = sound;
  await sound.play();
  // Paused by the person: `end` has already said that it is over.
  if (!sound.ended) await new Promise((resolve) => (sound.onended = sound.onerror = resolve));
}

/** Reads with a downloaded voice. Returns the first sentence that it could not read. */
async function readOffline(
  pieces: string[],
  language: Language,
  voice: string,
  isStopped: () => boolean,
): Promise<number> {
  const get = (index: number): Promise<string | null> =>
    fetchSound(language, voice, pieces[index] ?? '').catch(() => null);
  let next = get(0);
  for (let index = 0; index < pieces.length; index += 1) {
    const address = await next;
    if (address === null || isStopped()) return index;
    // The next sentence is prepared while this one is read.
    if (index + 1 < pieces.length) next = get(index + 1);
    try {
      await play(address);
    } catch {
      return index;
    } finally {
      URL.revokeObjectURL(address);
    }
  }
  return pieces.length;
}

export const canSpeak = (): boolean => 'speechSynthesis' in globalThis;

/** What is read aloud now. One text at a time, for the whole page. */
interface Speaking {
  id: string | null;
  /** No voice of this language is installed. */
  missing: Language | null;
  /** A natural voice could read: the person is asked before the text goes online. */
  offer: { id: string; text: string; isRead: boolean } | null;
  /** The conversation by voice is open: it decides who speaks and when. */
  isTalking: boolean;
}
let now: Speaking = { id: null, missing: null, offer: null, isTalking: false };
let finish: (() => void) | null = null;
const listeners = new Set<() => void>();
function show(next: Speaking): void {
  now = next;
  for (const listener of listeners) listener();
}

function end(): void {
  const done = finish;
  finish = null;
  player?.pause();
  player = null;
  if (now.id !== null) show({ ...now, id: null });
  done?.();
}

export function hush(): void {
  if (now.id === null) return;
  end();
  speechSynthesis.cancel();
}

export const closeOffer = (): void => show({ ...now, offer: null });

export const setTalking = (isTalking: boolean): void => show({ ...now, isTalking });

/** Some browsers never say that they have finished. */
const longest = (text: string): number => 10_000 + text.length * 150;

/**
 * Ends once the text was read, or cut. The person who asked for it with `isPicked`
 * first chooses between the kinds of voices.
 */
export async function speak(
  id: string,
  text: string,
  usual: Language,
  choice: VoiceChoice,
  isPicked = false,
): Promise<void> {
  if (!canSpeak()) return;
  hush();
  const pieces = toPieces(speakable(text));
  if (pieces.length === 0) return;
  const language = languageOf(pieces.join(' '), usual);
  show({ ...now, id, missing: null, offer: null });
  const voices = await loadVoices();
  if (now.id !== id) return; // Stopped while the voices were loading.
  const offline = findOffline(packs, language, choice);
  if (
    !offline &&
    choice.onlineSpeech === null &&
    voices.some((voice) => isNatural(voice, language))
  ) {
    show({ ...now, id: isPicked ? null : id, offer: { id, text, isRead: !isPicked } });
    if (isPicked) return;
  }
  const voice = pickVoice(voices, language, choice);
  if (!voice && !offline) return show({ ...now, id: null, missing: now.offer ? null : language });
  const isOver = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const mine = finish;
  const over = (): void => {
    if (finish === mine) end();
  };
  const guard = setTimeout(over, longest(pieces.join(' ')));
  let current = voice;
  const read = (from: number): void => {
    const reader = current;
    if (!reader) return over();
    for (const [index, piece] of pieces.entries()) {
      if (index < from) continue;
      const utterance = new SpeechSynthesisUtterance(piece);
      utterance.voice = reader;
      utterance.lang = reader.lang;
      utterance.onerror = () => {
        if (finish !== mine || current !== reader) return;
        const own = findVoice(voices, language);
        if (reader.localService || !own) return over();
        // Without the internet, a voice of the computer goes on.
        current = own;
        speechSynthesis.cancel();
        read(index);
      };
      if (index === pieces.length - 1)
        utterance.onend = () => {
          if (current === reader) over();
        };
      speechSynthesis.speak(utterance);
    }
  };
  if (offline) {
    const next = await readOffline(pieces, language, offline, () => finish !== mine);
    if (finish === mine) {
      if (next === pieces.length) over();
      else read(next);
    }
  } else read(0);
  await isOver;
  clearTimeout(guard);
}

/** The voices of the browser, that often come after the page. */
export function useVoices(): SpeechSynthesisVoice[] {
  const [voices, setVoices] = useState(() => (canSpeak() ? speechSynthesis.getVoices() : []));
  useEffect(() => {
    if (!canSpeak()) return undefined;
    const update = (): void => setVoices(speechSynthesis.getVoices());
    update();
    speechSynthesis.addEventListener('voiceschanged', update);
    return () => speechSynthesis.removeEventListener('voiceschanged', update);
  }, []);
  return voices;
}

export const useSpeaking = (): Speaking =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => now,
  );
