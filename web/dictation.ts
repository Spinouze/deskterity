import type { Language } from './i18n.ts';

export const LOCALES: Record<Language, string> = { fr: 'fr-FR', en: 'en-US' };

/** The parts of the speech recognition of browsers that are used here. */
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally?: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
interface PackOptions {
  langs: string[];
  processLocally: true;
  quality: 'dictation';
}
export interface Recognizer {
  new (): Recognition;
  available?: (options: PackOptions) => Promise<string>;
  install?: (options: PackOptions) => Promise<boolean>;
}

export function findRecognizer(): Recognizer | null {
  const { SpeechRecognition, webkitSpeechRecognition } = globalThis as {
    SpeechRecognition?: Recognizer;
    webkitSpeechRecognition?: Recognizer;
  };
  return SpeechRecognition ?? webkitSpeechRecognition ?? null;
}

/** Without a secure address, as on a phone at home, the microphone of the page is closed. */
export const canListen = (): boolean => window.isSecureContext;

const packOf = (language: Language): PackOptions => ({
  langs: [LOCALES[language]],
  processLocally: true,
  quality: 'dictation',
});

/** Where the voice can be turned into text: here, here after a download, or only online. */
export type Place = 'here' | 'download' | 'online';

export async function findPlace(recognizer: Recognizer, language: Language): Promise<Place> {
  try {
    const answer = await recognizer.available?.(packOf(language));
    if (answer === 'available') return 'here';
    if (answer === 'downloadable' || answer === 'downloading') return 'download';
  } catch {
    // An older browser: only the online service is left.
  }
  return 'online';
}

/** Must follow a click: the browser downloads what it needs for this language. */
export async function installPack(recognizer: Recognizer, language: Language): Promise<boolean> {
  try {
    return (await recognizer.install?.(packOf(language))) ?? false;
  } catch {
    return false;
  }
}

export type Problem = 'voiceRefused' | 'voiceNoMicrophone' | 'voiceNoNetwork' | 'voiceFailed';
const PROBLEMS: Record<string, Problem | null> = {
  'not-allowed': 'voiceRefused',
  'service-not-allowed': 'voiceFailed',
  'audio-capture': 'voiceNoMicrophone',
  network: 'voiceNoNetwork',
  // Silence, or a stop asked by the person.
  'no-speech': null,
  aborted: null,
};

export const joinText = (before: string, heard: string): string => {
  const words = heard.trim().replace(/\s+/g, ' ');
  return words === '' || before === '' || /\s$/.test(before)
    ? before + words
    : `${before} ${words}`;
};

interface Listener {
  onText: (text: string) => void;
  onEnd: (problem: Problem | null) => void;
}

/** Writes what it hears after the text that is there. Returns how to stop. */
export function listen(
  recognizer: Recognizer,
  { language, isHere, before }: { language: Language; isHere: boolean; before: string },
  { onText, onEnd }: Listener,
): { stop: () => void; abort: () => void } {
  const recognition = new recognizer();
  let problem: Problem | null = null;
  let isOver = false;
  const end = (): void => {
    if (isOver) return;
    isOver = true;
    onEnd(problem);
  };
  recognition.lang = LOCALES[language];
  recognition.continuous = true;
  recognition.interimResults = true;
  // Without it, the browser could send the voice online by itself.
  if (isHere) recognition.processLocally = true;
  recognition.onresult = ({ results }) => {
    if (isOver) return;
    const heard = Array.from(results, (result) => result[0]?.transcript ?? '');
    onText(joinText(before, heard.join(' ')));
  };
  recognition.onerror = ({ error }) => {
    problem = error in PROBLEMS ? (PROBLEMS[error] ?? null) : 'voiceFailed';
  };
  recognition.onend = end;
  try {
    recognition.start();
  } catch {
    problem = 'voiceFailed';
    end();
  }
  return {
    // The last words may still arrive.
    stop: () => recognition.stop(),
    abort: () => {
      end();
      recognition.abort();
    },
  };
}
