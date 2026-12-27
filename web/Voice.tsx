import { useEffect, useRef, useState } from 'react';
import {
  canListen,
  findPlace,
  findRecognizer,
  installPack,
  listen,
  type Problem,
  type Recognizer,
} from './dictation.ts';
import type { Key } from './i18n.ts';
import { usePreferences } from './preferences.tsx';
import { canSpeak, closeOffer, hush, speak, useSpeaking } from './speech.ts';

type Step = 'idle' | 'starting' | 'installing' | 'ask-download' | 'ask-online';

export function Microphone() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  );
}

function Loudspeaker() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 9h4l5-4v14l-5-4H4zM17 9a4 4 0 0 1 0 6" />
    </svg>
  );
}

type Trouble = Problem | 'voiceUnsupported' | 'voiceNotInstalled';

/**
 * Finds where the voice becomes text. Before the voice goes online, or before
 * a download, the person decides: `notice` asks them.
 */
export function useVoiceAccess(onReady: (recognizer: Recognizer, isHere: boolean) => void) {
  const { language, onlineVoice, change, t } = usePreferences();
  const [step, setStep] = useState<Step>('idle');
  const [problem, setProblem] = useState<Trouble | null>(null);
  const isGone = useRef(false);
  useEffect(() => {
    isGone.current = false;
    return () => {
      isGone.current = true;
    };
  }, []);

  const start = (recognizer: Recognizer, isHere: boolean): void => {
    setStep('idle');
    onReady(recognizer, isHere);
  };

  const ask = async (): Promise<void> => {
    setProblem(null);
    const recognizer = findRecognizer();
    if (!recognizer) return setProblem('voiceUnsupported');
    setStep('starting');
    const place = await findPlace(recognizer, language);
    if (isGone.current) return;
    if (place === 'here') start(recognizer, true);
    else if (onlineVoice) start(recognizer, false);
    else setStep(place === 'download' ? 'ask-download' : 'ask-online');
  };

  const install = async (): Promise<void> => {
    const recognizer = findRecognizer();
    if (!recognizer) return;
    setStep('installing');
    const isDone = await installPack(recognizer, language);
    if (isGone.current) return;
    if (isDone) return start(recognizer, true);
    setProblem('voiceNotInstalled');
    setStep('ask-online');
  };

  const goOnline = (): void => {
    const recognizer = findRecognizer();
    if (!recognizer) return;
    change({ onlineVoice: true });
    start(recognizer, false);
  };

  const isAsking = step === 'ask-download' || step === 'ask-online';
  const notice = (problem !== null || step === 'installing' || isAsking) && (
    <div className="voice" role="status">
      {step === 'installing' && <p>{t('voiceInstalling')}</p>}
      {problem !== null && <p>{t(problem)}</p>}
      {step === 'ask-download' && <p>{t('voiceAskDownload')}</p>}
      {step === 'ask-online' && <p>{t('voiceAskOnline')}</p>}
      {isAsking && (
        <div className="actions">
          {step === 'ask-download' ? (
            <>
              <button type="button" className="button" onClick={() => void install()}>
                {t('voiceInstall')}
              </button>
              <button type="button" className="button" onClick={() => setStep('ask-online')}>
                {t('voiceOtherWay')}
              </button>
            </>
          ) : (
            <button type="button" className="button" onClick={goOnline}>
              {t('voiceGoOnline')}
            </button>
          )}
          <button
            type="button"
            className="button"
            onClick={() => {
              setProblem(null);
              setStep('idle');
            }}
          >
            {t('cancel')}
          </button>
        </div>
      )}
    </div>
  );
  return { ask, notice, setProblem, isBusy: step === 'starting' || step === 'installing' };
}

interface DictationProps {
  text: string;
  onText: (text: string) => void;
}

/**
 * Turns the voice into text, that the person reads again before sending it.
 * Returns the button, and what the person must know or decide.
 */
export function useDictation({ text, onText }: DictationProps) {
  const { language, t } = usePreferences();
  const { isTalking } = useSpeaking();
  const [isListening, setIsListening] = useState(false);
  const session = useRef<ReturnType<typeof listen> | null>(null);
  const written = useRef(text);
  const latest = useRef(text);
  latest.current = text;

  useEffect(() => () => session.current?.abort(), []);
  // The person types or sends: what is heard next must not replace it.
  useEffect(() => {
    if (text !== written.current) session.current?.abort();
  }, [text]);

  const access = useVoiceAccess((recognizer, isHere) => {
    hush(); // Or the microphone would hear the answer that is read.
    written.current = latest.current;
    setIsListening(true);
    session.current = listen(
      recognizer,
      { language, isHere, before: latest.current },
      {
        onText: (next) => {
          written.current = next;
          onText(next);
        },
        onEnd: (reason) => {
          session.current = null;
          access.setProblem(reason);
          setIsListening(false);
        },
      },
    );
  });

  const label: Key = isListening ? 'voiceStop' : 'voiceStart';
  // One microphone for one use at a time.
  const button = !isTalking && canListen() && (
    <button
      type="button"
      className="button icon"
      aria-pressed={isListening}
      aria-label={t(label)}
      title={t(label)}
      disabled={access.isBusy}
      onClick={() => (isListening ? session.current?.stop() : void access.ask())}
    >
      <Microphone />
      <span className="word">{t(label)}</span>
    </button>
  );
  const notice = isListening ? (
    <div className="voice" role="status">
      <p>{t('voiceListening')}</p>
    </div>
  ) : (
    access.notice
  );
  return { button, notice };
}

/** Reads one answer aloud, or stops. */
export function ListenButton({ id, text }: { id: string; text: string }) {
  const { language, onlineSpeech, voices, t } = usePreferences();
  const { id: current, isTalking } = useSpeaking();
  const isSpeaking = current === id;
  if (!canSpeak() || isTalking) return null;
  return (
    <button
      type="button"
      className="listen"
      aria-label={t(isSpeaking ? 'speechStop' : 'speechStart')}
      aria-pressed={isSpeaking}
      onClick={() =>
        isSpeaking ? hush() : void speak(id, text, language, { onlineSpeech, voices }, true)
      }
    >
      <Loudspeaker />
      <span>{t(isSpeaking ? 'speechStop' : 'speechStart')}</span>
    </button>
  );
}

/** Before a text goes online to be read, the person decides. */
export function VoiceOffer() {
  const { language, voices, change, t } = usePreferences();
  const { offer } = useSpeaking();
  if (!offer) return null;
  const decide = (onlineSpeech: boolean): void => {
    change({ onlineSpeech });
    closeOffer();
    if (!offer.isRead) void speak(offer.id, offer.text, language, { onlineSpeech, voices });
  };
  return (
    <div className="voice" role="status">
      <p>{t('speechOffer')}</p>
      <div className="actions">
        <button type="button" className="button" onClick={() => decide(true)}>
          {t('speechNatural')}
        </button>
        <button type="button" className="button" onClick={() => decide(false)}>
          {t('speechOwn')}
        </button>
      </div>
    </div>
  );
}

/** Reads every new answer aloud, once the person asked for it. */
export function ReadAloudButton() {
  const { readsAloud, change, t } = usePreferences();
  const { isTalking } = useSpeaking();
  if (!canSpeak() || isTalking) return null;
  return (
    <button
      type="button"
      className="button icon"
      aria-pressed={readsAloud}
      aria-label={t('readAloud')}
      title={t('readAloud')}
      onClick={() => {
        if (readsAloud) hush();
        change({ readsAloud: !readsAloud });
      }}
    >
      <Loudspeaker />
      <span className="word">{t('readAloud')}</span>
    </button>
  );
}
