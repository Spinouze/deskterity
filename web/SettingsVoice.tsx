import { useEffect } from 'react';
import type { VoicePack } from '../shared/protocol.ts';
import { formatSize, type Language } from './i18n.ts';
import { usePreferences } from './preferences.tsx';
import type { SendMessage } from './server.ts';
import {
  findOffline,
  hush,
  isNatural,
  NATURAL,
  offlineKey,
  pickVoice,
  speak,
  useSpeaking,
  useVoices,
  voiceKey,
} from './speech.ts';

/** Each one in its own language, whatever the language of the page. */
const SAMPLE: Record<Language, string> = {
  fr: 'Bonjour ! C’est prêt, tu peux ouvrir ta page pour la vérifier.',
  en: 'Hello! It is ready, you can open your page and check it.',
};

interface OfflineProps {
  send: SendMessage;
  pack: VoicePack;
  onChoose: () => void;
}

/** A natural voice that works without the internet, for those who want it. */
function OfflinePack({ pack, send, onChoose }: OfflineProps) {
  const { language: shown, t } = usePreferences();
  const { language, isReady, percent, hasFailed, size, voices } = pack;
  const act = (action: 'download' | 'cancel' | 'remove') => () => {
    if (action === 'remove') hush();
    // Chosen now, it reads as soon as it is here.
    if (action === 'download') onChoose();
    send({ type: 'voice', language, action });
  };
  const names = voices.join(', ');
  if (percent !== null)
    return (
      <div className="download">
        <span>
          {names} {percent} %
        </span>
        <progress max={100} value={percent} aria-label={names} />
        <button type="button" className="button" onClick={act('cancel')}>
          {t('cancel')}
        </button>
      </div>
    );
  return (
    <div className="offline">
      <p className={hasFailed ? 'problem' : 'hint'} role={hasFailed ? 'alert' : undefined}>
        {hasFailed ? t('localFailed') : `${t(isReady ? 'offlineReady' : 'offlineOffer')} ${names}.`}
      </p>
      <button type="button" className="button" onClick={act(isReady ? 'remove' : 'download')}>
        {isReady
          ? t('offlineRemove')
          : `${t('offlineGet')} (${formatSize(Math.round(size / 1e8) / 10, shown)})`}
      </button>
    </div>
  );
}

/** The voice that reads each language, with a way to hear it. */
function VoiceSelect({
  language,
  packs,
  send,
}: { language: Language; packs: VoicePack[] } & { send: SendMessage }) {
  const { language: shown, onlineSpeech, voices: chosen, chooseVoice, t } = usePreferences();
  const { id } = useSpeaking();
  const voices = useVoices().filter((voice) => voice.lang.startsWith(language));
  const sample = `sample-${language}`;
  const current = pickVoice(voices, language, { onlineSpeech, voices: chosen });
  const own = voices.filter(({ localService }) => localService);
  const others = voices.filter((one) => !one.localService && !isNatural(one, language));
  const pack = packs.find((one) => one.language === language);
  const offline = findOffline(packs, language, { onlineSpeech, voices: chosen });
  const choose = (voice: string): void => chooseVoice(language, voice);
  const natural = NATURAL[language].flatMap(
    (name) =>
      voices.find((one) => isNatural(one, language) && voiceKey(one, language) === name) ?? [],
  );
  const country = new Intl.DisplayNames([shown], { type: 'region' });
  const place = (voice: SpeechSynthesisVoice): string => {
    const region = voice.lang.split(/[-_]/).at(-1) ?? '';
    return /^[A-Z]{2}$/.test(region) ? ` (${country.of(region)})` : '';
  };
  const isEmpty = !current && !offline;
  if (isEmpty && !pack && language !== shown) return null;
  return (
    <>
      <label>
        {t(language === 'fr' ? 'voiceFrench' : 'voiceEnglish')}
        <span className="with-button">
          <select
            value={offline ? offlineKey(offline) : current ? voiceKey(current, language) : ''}
            disabled={isEmpty}
            onChange={({ target }) => {
              hush();
              choose(target.value);
            }}
          >
            {isEmpty && <option value="">{t('voicesNone')}</option>}
            {pack?.isReady && (
              <optgroup label={t('voicesOffline')}>
                {pack.voices.map((voice) => (
                  <option key={voice} value={offlineKey(voice)}>
                    {voice}
                  </option>
                ))}
              </optgroup>
            )}
            {onlineSpeech === true && natural.length > 0 && (
              <optgroup label={t('voicesNatural')}>
                {natural.map((voice) => (
                  <option key={voice.name} value={voiceKey(voice, language)}>
                    {voiceKey(voice, language)}
                    {place(voice)}
                  </option>
                ))}
              </optgroup>
            )}
            {onlineSpeech === true && others.length > 0 && (
              <optgroup label={t('voicesOthers')}>
                {others.map((voice) => (
                  <option key={voice.name} value={voice.name}>
                    {voice.name.replace(/^Microsoft | Online \(Natural\)| - .*$/g, '')}
                    {place(voice)}
                  </option>
                ))}
              </optgroup>
            )}
            {own.length > 0 && (
              <optgroup label={t('voicesOwn')}>
                {own.map((voice) => (
                  <option key={voice.name} value={voice.name}>
                    {voice.name.replace(/^Microsoft | - .*$/g, '')}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          <button
            type="button"
            className="button"
            disabled={isEmpty}
            onClick={() =>
              id === sample
                ? hush()
                : void speak(sample, SAMPLE[language], language, {
                    onlineSpeech: onlineSpeech === true,
                    voices: chosen,
                  })
            }
          >
            {t(id === sample ? 'speechStop' : 'speechStart')}
          </button>
        </span>
      </label>
      {pack && (
        <OfflinePack
          pack={pack}
          send={send}
          onChoose={() => choose(offlineKey(pack.voices[0] ?? ''))}
        />
      )}
    </>
  );
}

export function VoiceSettings({ packs, send }: { packs: VoicePack[] } & { send: SendMessage }) {
  const { readsAloud, onlineVoice, onlineSpeech, change, t } = usePreferences();
  const voices = useVoices();
  const hasNatural = voices.some(
    ({ lang, localService }) => !localService && /^(?:fr|en)/.test(lang),
  );
  useEffect(() => hush, []);
  return (
    <section>
      <label className="check">
        <input
          type="checkbox"
          checked={readsAloud}
          onChange={(event) => change({ readsAloud: event.target.checked })}
        />
        {t('readAloud')}
      </label>
      <label className="check" title={t('voicePrivacy')}>
        <input
          type="checkbox"
          checked={onlineVoice}
          onChange={(event) => change({ onlineVoice: event.target.checked })}
        />
        {t('voiceOnline')}
      </label>
      {hasNatural && (
        <label className="check">
          <input
            type="checkbox"
            checked={onlineSpeech === true}
            onChange={(event) => {
              hush();
              change({ onlineSpeech: event.target.checked });
            }}
          />
          {t('speechOnline')}
        </label>
      )}
      <p className="hint">{t(hasNatural ? 'speechOnlineHelp' : 'speechOnlineEdge')}</p>
      <VoiceSelect language="fr" packs={packs} send={send} />
      <VoiceSelect language="en" packs={packs} send={send} />
    </section>
  );
}
