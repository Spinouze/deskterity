import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Cast } from './character.ts';
import { detectLanguage, LANGUAGES, translate, type Key, type Language } from './i18n.ts';
import type { VoiceChoice } from './speech.ts';

export const THEMES = {
  graphite: { fr: 'Graphite', en: 'Graphite' },
  paper: { fr: 'Papier', en: 'Paper' },
  forest: { fr: 'Forêt', en: 'Forest' },
  christmas: { fr: 'Noël', en: 'Christmas' },
} as const;
export type Theme = keyof typeof THEMES;
/** What the person chooses: one of them, or the light or dark one, like their computer. */
export type ThemeChoice = Theme | 'system';

/** How large the words are, as a part of the usual size. */
export const TEXT_SIZES = { small: 0.92, normal: 1, large: 1.12, huge: 1.25 } as const;
export type TextSize = keyof typeof TEXT_SIZES;

export const CASTS: Record<Cast, { fr: string; en: string }> = {
  office: { fr: 'Équipe de bureau', en: 'Office team' },
  elves: { fr: 'Lutins de Noël', en: 'Christmas elves' },
};

/** The year of the Christmas that is near, from the 1st of December to the 6th of January. */
export function christmasOf(day: Date): number | null {
  if (day.getMonth() === 11) return day.getFullYear();
  return day.getMonth() === 0 && day.getDate() <= 6 ? day.getFullYear() - 1 : null;
}

/** Where the conversations go in the window, and the chat next to the agents. */
export const EDGES = ['left', 'top', 'bottom', 'right'] as const;
export type Edge = (typeof EDGES)[number];
export interface Places {
  side: Edge;
  chat: Edge;
}
export const USUAL_PLACES: Places = { side: 'left', chat: 'bottom' };
export const OPPOSITE: Record<Edge, Edge> = {
  left: 'right',
  right: 'left',
  top: 'bottom',
  bottom: 'top',
};

function readPlaces(saved: unknown): Places {
  const { side, chat } = (typeof saved === 'object' && saved ? saved : {}) as Record<
    string,
    unknown
  >;
  const edge = (one: unknown, usual: Edge): Edge => EDGES.find((name) => name === one) ?? usual;
  return { side: edge(side, USUAL_PLACES.side), chat: edge(chat, USUAL_PLACES.chat) };
}

function readVoices(saved: unknown): VoiceChoice['voices'] {
  const { fr, en } = (typeof saved === 'object' && saved ? saved : {}) as Record<string, unknown>;
  const name = (one: unknown): string => (typeof one === 'string' ? one : '');
  return { fr: name(fr), en: name(en) };
}

/** Zones whose size the person chooses, with their limits: a part of the space around, in percent. */
export const LIMITS = {
  chat: [15, 80],
  side: [10, 45],
  portrait: [12, 65],
  terminal: [15, 75],
} as const;
export type Zone = keyof typeof LIMITS;
export type Sizes = Partial<Record<Zone, number>>;
const isZone = (name: string): name is Zone => Object.hasOwn(LIMITS, name);

export const limit = (zone: Zone, size: number): number =>
  Math.min(Math.max(size, LIMITS[zone][0]), LIMITS[zone][1]);

function readSizes(saved: unknown): Sizes {
  const sizes: Sizes = {};
  if (typeof saved !== 'object' || saved === null) return sizes;
  for (const [zone, size] of Object.entries(saved)) {
    if (isZone(zone) && Number.isFinite(size)) sizes[zone] = limit(zone, size);
  }
  return sizes;
}

/** Who chooses the team of a new request: Deskterity, an AI, the person, or nobody for a single AI. */
export const WAYS = ['auto', 'advice', 'own', 'alone'] as const;
export type Way = (typeof WAYS)[number];

export interface Preferences {
  language: Language;
  theme: ThemeChoice;
  textSize: TextSize;
  /** The agents and the page stay still. */
  isCalm: boolean;
  cast: Cast;
  /** The last Christmas for which the person was asked. */
  christmas: number;
  expert: boolean;
  /** The last choice of the person. */
  chosenBy: Way;
  /** New answers are read aloud. */
  readsAloud: boolean;
  /** The person accepts that the browser sends their voice online to write it. */
  onlineVoice: boolean;
  onlineSpeech: VoiceChoice['onlineSpeech'];
  voices: VoiceChoice['voices'];
  /** What sends a message: Enter alone, or with Ctrl. */
  sendKey: 'enter' | 'ctrl';
  /** Tells when an agent is done or needs an answer, while the person looks elsewhere. */
  notifies: boolean;
  /** The same moments, with a few notes. */
  chimes: boolean;
  sizes: Sizes;
  places: Places;
  /** The folders of the projects whose conversations are hidden in the list. */
  folded: string[];
}

const STORAGE = 'deskterity';

/** Saved settings may be damaged: every value is checked. */
export function readPreferences(raw: string | null, browserLanguage: string): Preferences {
  let saved: Partial<Record<keyof Preferences, unknown>> = {};
  try {
    const value: unknown = JSON.parse(raw ?? '{}');
    if (typeof value === 'object' && value !== null) saved = value;
  } catch {
    // Starts again from the default settings.
  }
  const {
    language,
    theme,
    textSize,
    isCalm,
    cast,
    christmas,
    expert,
    chosenBy,
    readsAloud,
    onlineVoice,
    onlineSpeech,
    voices,
    sendKey,
    notifies,
    chimes,
    sizes,
    places,
    folded,
  } = saved;
  return {
    language:
      typeof language === 'string' && Object.hasOwn(LANGUAGES, language)
        ? (language as Language)
        : detectLanguage(browserLanguage),
    theme:
      typeof theme === 'string' && (theme === 'system' || Object.hasOwn(THEMES, theme))
        ? (theme as ThemeChoice)
        : 'graphite',
    textSize:
      typeof textSize === 'string' && Object.hasOwn(TEXT_SIZES, textSize)
        ? (textSize as TextSize)
        : 'normal',
    isCalm: isCalm === true,
    cast: cast === 'elves' ? cast : 'office',
    christmas: typeof christmas === 'number' ? christmas : 0,
    expert: expert === true,
    chosenBy: WAYS.find((one) => one === chosenBy) ?? 'auto',
    readsAloud: readsAloud === true,
    onlineVoice: onlineVoice === true,
    onlineSpeech: typeof onlineSpeech === 'boolean' ? onlineSpeech : null,
    voices: readVoices(voices),
    sendKey: sendKey === 'ctrl' ? sendKey : 'enter',
    notifies: notifies === true,
    chimes: chimes === true,
    sizes: readSizes(sizes),
    places: readPlaces(places),
    folded: Array.isArray(folded) ? folded.filter((one) => typeof one === 'string') : [],
  };
}

interface Value extends Omit<Preferences, 'theme' | 'isCalm'> {
  /** The one in use. */
  theme: Theme;
  themeChoice: ThemeChoice;
  /** Also when the computer itself asks for less movement. */
  isCalm: boolean;
  wantsCalm: boolean;
  /** The places in use: a narrow window has no room next to anything. */
  shown: Places;
  /** A phone, or a window of that size: one thing at a time. */
  isCompact: boolean;
  t: (key: Key) => string;
  change: (changes: Partial<Preferences>) => void;
  /** By `voiceKey`. The other language keeps its voice. */
  chooseVoice: (language: Language, voice: string) => void;
  /** Null gives the usual size back. */
  resize: (zone: Zone, size: number | null) => void;
  arrange: (places: Partial<Places>) => void;
}

const Context = createContext<Value | null>(null);

const NARROW = '(max-width: 700px)';
/** The same as in the styles. */
const COMPACT = '(max-width: 700px), (max-height: 480px)';

const LIGHT = '(prefers-color-scheme: light)';
const CALM = '(prefers-reduced-motion: reduce)';

function useMedia(wanted: string): boolean {
  const [isTrue, setIsTrue] = useState(() => matchMedia(wanted).matches);
  useEffect(() => {
    const query = matchMedia(wanted);
    const update = (): void => setIsTrue(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, [wanted]);
  return isTrue;
}

const narrowPlaces = ({ chat }: Places): Places => ({
  side: 'left',
  chat: chat === 'top' ? chat : 'bottom',
});

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const isNarrow = useMedia(NARROW);
  const isCompact = useMedia(COMPACT);
  const isLight = useMedia(LIGHT);
  const needsCalm = useMedia(CALM);
  const [preferences, setPreferences] = useState(() =>
    readPreferences(localStorage.getItem(STORAGE), navigator.language),
  );

  const { theme: themeChoice, isCalm: wantsCalm } = preferences;
  const theme = themeChoice === 'system' ? (isLight ? 'paper' : 'graphite') : themeChoice;
  const isCalm = wantsCalm || needsCalm;
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.toggleAttribute('data-calm', isCalm);
  }, [theme, isCalm]);

  useEffect(() => {
    localStorage.setItem(STORAGE, JSON.stringify(preferences));
    document.documentElement.lang = preferences.language;
    document.documentElement.style.fontSize = `${TEXT_SIZES[preferences.textSize] * 100}%`;
    for (const zone of Object.keys(LIMITS).filter(isZone)) {
      const size = preferences.sizes[zone];
      const { style } = document.documentElement;
      if (size === undefined) style.removeProperty(`--${zone}-size`);
      else style.setProperty(`--${zone}-size`, `${size}%`);
    }
  }, [preferences]);

  const { places: chosen } = preferences;
  const value: Value = {
    ...preferences,
    theme,
    themeChoice,
    isCalm,
    wantsCalm,
    shown: isNarrow ? narrowPlaces(chosen) : chosen,
    isCompact,
    t: (key) => translate(preferences.language, key),
    change: (changes) => setPreferences((previous) => ({ ...previous, ...changes })),
    chooseVoice: (language, voice) =>
      setPreferences((previous) => ({
        ...previous,
        voices: { ...previous.voices, [language]: voice },
      })),
    resize: (zone, size) =>
      setPreferences((previous) => {
        const { [zone]: _, ...others } = previous.sizes;
        return {
          ...previous,
          sizes: size === null ? others : { ...others, [zone]: limit(zone, size) },
        };
      }),
    arrange: (changes) =>
      setPreferences((previous) => {
        const places = { ...previous.places, ...changes };
        // A height is not a good width: a zone that moved gets its usual size back.
        const sizes = { ...previous.sizes };
        if (places.side !== previous.places.side) delete sizes.side;
        if (places.chat !== previous.places.chat) delete sizes.chat;
        return { ...previous, places, sizes };
      }),
  };
  return <Context value={value}>{children}</Context>;
}

export function usePreferences(): Value {
  const value = useContext(Context);
  if (!value) throw new Error('PreferencesProvider is missing');
  return value;
}
