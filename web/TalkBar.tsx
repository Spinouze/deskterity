import { useEffect, useRef, useState } from 'react';
import { selectModel, type Config } from '../shared/config.ts';
import {
  DEFAULT_MODEL,
  projectOf,
  type ClientMessage,
  type Conversation,
  type ProviderId,
} from '../shared/protocol.ts';
import type { Problem, Recognizer } from './dictation.ts';
import { ERROR } from './i18n.ts';
import { usePreferences } from './preferences.tsx';
import type { ServerState } from './server.ts';
import { hush, setTalking, speakable, speak, useSpeaking } from './speech.ts';
import { shorten, spokenName, tellStatus, understand } from './talk-words.ts';
import { Talk, type TalkState } from './talk.ts';
import { useVoiceAccess, VoiceOffer } from './Voice.tsx';

interface Props {
  state: ServerState;
  config: Config;
  current: Conversation | undefined;
  send: (message: ClientMessage) => void;
  onOpen: (id: string) => void;
  onClose: () => void;
}

const isWorking = ({ agents }: Conversation): boolean =>
  agents.some(({ status }) => status === 'working');

/** What must be said about a conversation since the last time. Null when nothing new. */
export function newsOf(
  before: Conversation | undefined,
  after: Conversation,
): 'answer' | 'waiting' | 'failed' | null {
  if (after.pending.some(({ id }) => !before?.pending.some((old) => old.id === id)))
    return 'waiting';
  const status = after.agents[0]?.status;
  if (status === before?.agents[0]?.status) return null;
  if (status === 'done') return 'answer';
  return status === 'failed' || status === 'sleeping' ? 'failed' : null;
}

/** Talking with the agents, without the keyboard. Approvals still need a click. */
export function TalkBar({ state, config, current, send, onOpen, onClose }: Props) {
  const { language, onlineSpeech, voices, t } = usePreferences();
  const { missing } = useSpeaking();
  const [shown, setShown] = useState<TalkState | null>(null);
  const [ended, setEnded] = useState<Problem | 'talkIdle' | null>(null);
  const talk = useRef<Talk | null>(null);
  /** The conversations that the person talks with, whose answers are read. */
  const followed = useRef(new Set<string>());
  const seen = useRef(new Map<string, Conversation>());
  const { conversations, providers } = state;

  const announce = (text: string): void => talk.current?.announce(text);

  const create = (provider: ProviderId | null, text: string): void => {
    const choice =
      provider === null ? selectModel(config, providers, text) : { provider, model: DEFAULT_MODEL };
    if (!choice) return announce(t('agentMissing'));
    send({
      type: 'create',
      provider: choice.provider,
      model: choice.model,
      project: current ? { folder: projectOf(current) } : { name: '' },
      approvals: config.approvals,
      effort: config.effort,
      text,
    });
  };

  const onSaid = (said: string): void => {
    const wish = understand(said);
    if (wish.type === 'close') return onClose();
    if (wish.type === 'status')
      return announce(tellStatus(conversations, wish.provider, language) || t('talkNobody'));
    if (!state.online) return announce(t('disconnected'));
    const { provider, text } = wish;
    if (provider !== null && !providers.some(({ id, isFound }) => id === provider && isFound))
      return announce(`${spokenName(provider, language)} ${t('talkNotReady')}`);
    const target =
      provider === null || current?.provider === provider
        ? current
        : conversations
            .filter(
              (one) =>
                one.provider === provider && current && projectOf(one) === projectOf(current),
            )
            .toSorted((a, b) => b.updatedAt - a.updatedAt)[0];
    if (!target) return create(provider, text);
    if (target.id !== current?.id) onOpen(target.id);
    // A word misheard must never approve anything.
    if (target.pending.length > 0) return announce(t('talkClick'));
    followed.current.add(target.id);
    send({ type: 'send', conversationId: target.id, text });
  };

  // The voice arrives long after the render that opened the microphone.
  const latest = useRef({ onSaid, conversations, onlineSpeech, voices });
  latest.current = { onSaid, conversations, onlineSpeech, voices };

  const begin = (recognizer: Recognizer, isHere: boolean): void => {
    talk.current?.close();
    setEnded(null);
    talk.current = new Talk({
      recognizer,
      language,
      isHere,
      say: (text) => speak('talk', text, language, latest.current),
      hush,
      onSaid: (said) => latest.current.onSaid(said),
      onChange: setShown,
      onClose: (reason) => {
        setShown(null);
        setEnded(reason);
      },
      isBusy: () =>
        latest.current.conversations.some(
          (one) => followed.current.has(one.id) && (isWorking(one) || one.pending.length > 0),
        ),
    });
    talk.current.open();
  };
  const access = useVoiceAccess(begin);

  useEffect(() => {
    hush();
    setTalking(true);
    void access.ask();
    return () => {
      talk.current?.close();
      talk.current = null;
      setTalking(false);
    };
    // Starts again with the other voice and the other ear.
  }, [language]);

  const currentId = current?.id;
  useEffect(() => {
    if (currentId !== undefined) followed.current.add(currentId);
  }, [currentId]);

  useEffect(() => {
    for (const conversation of conversations) {
      const before = seen.current.get(conversation.id);
      seen.current.set(conversation.id, conversation);
      // What was there before the microphone was opened is not news.
      if (!before || before === conversation || !followed.current.has(conversation.id)) continue;
      const news = newsOf(before, conversation);
      if (news === null) continue;
      const name = spokenName(conversation.provider, language);
      const last = conversation.messages.at(-1);
      const answer = last?.from === 'agent' ? speakable(last.text) : '';
      const text =
        news === 'waiting'
          ? t('talkClick')
          : news === 'failed'
            ? `${name} ${t('talkFailed')}`
            : shorten(answer, t('talkMore')) || t('noAnswer');
      announce(conversation.id === currentId || news === 'failed' ? text : `${name}. ${text}`);
    }
  }, [conversations]);

  useEffect(() => {
    if (state.error) announce(ERROR[state.error][language]);
  }, [state.error]);

  return (
    <section className="talk-bar" aria-label={t('talkOpen')}>
      {shown && (
        <>
          <b data-step={shown.step} role="status">
            {t(shown.step === 'speaking' ? 'talkSpeaking' : 'talkListening')}
          </b>
          <p className={shown.heard ? undefined : 'hint'}>{shown.heard || t('talkHint')}</p>
        </>
      )}
      {access.notice}
      {ended !== null && <p>{t(ended)}</p>}
      {missing !== null && <p>{t('speechNoVoice')}</p>}
      <VoiceOffer />
      <div className="actions">
        {shown?.heard && (
          <>
            <button className="button" onClick={() => talk.current?.sendNow()}>
              {t('talkSend')}
            </button>
            <button className="button" onClick={() => talk.current?.discard()}>
              {t('talkDiscard')}
            </button>
          </>
        )}
        {shown?.step === 'speaking' && (
          <button className="button" onClick={() => talk.current?.skip()}>
            {t('talkSkip')}
          </button>
        )}
        {ended !== null && (
          <button className="button" onClick={() => void access.ask()}>
            {t('talkAgain')}
          </button>
        )}
        <button className="button" onClick={onClose}>
          {t('talkClose')}
        </button>
      </div>
    </section>
  );
}
