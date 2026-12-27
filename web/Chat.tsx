import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type {
  ChatMessage,
  Conversation,
  ErrorCode,
  ProviderInfo,
  Task,
} from '../shared/protocol.ts';
import { useAttach } from './Attach.tsx';
import { say, useDraft, type Draft } from './drafts.ts';
import { useMention, type Names } from './Mention.tsx';
import { Asleep } from './Asleep.tsx';
import { Apart } from './Apart.tsx';
import { Borrowed } from './Borrowed.tsx';
import type { Config } from '../shared/config.ts';
import { useStable } from './stable.ts';
import { EditNote } from './EditNote.tsx';
import { Icon } from './Icon.tsx';
import { Ideas } from './Ideas.tsx';
import { IDEAS, TASK } from './i18n.ts';
import { Messages, type Sought } from './Messages.tsx';
import { faceOfAgent } from './model.ts';
import { leadName } from './ModelPicker.tsx';
import { useOnPhone } from './phone.ts';
import { usePreferences } from './preferences.tsx';
import { Question } from './Question.tsx';
import type { SendMessage, ServerState } from './server.ts';
import { hush, speak, useSpeaking } from './speech.ts';
import { ReadAloudButton, useDictation, VoiceOffer } from './Voice.tsx';
import { isSendKey, useRecall } from './writing.ts';

interface ChatProps {
  names: Names | null;
  config: Config | null;
  conversation: Conversation;
  providers: ProviderInfo[];
  /** The teammate that receives the next message, or null for the lead. */
  listener: Task | null;
  onListener: (task: Task | null) => void;
  /** Why the last message of the page was refused. */
  error: ErrorCode | null;
  /** Shows what a request changed in the files. */
  onReview: (messageId: string) => void;
  /** The end of the last work that joined its project. */
  joined: ServerState['joined'];
  /** Opens the versions of a folder. */
  onVersions: (folder: string) => void;
  /** The message that a search leads to. */
  sought: Sought | null;
  send: SendMessage;
}

/** Reads what is new, not what was there when the conversation was opened. */
function useReadAloud({ id, agents, messages, pending }: Conversation): void {
  const { readsAloud, onlineSpeech, voices, language, t } = usePreferences();
  const choice = { onlineSpeech, voices };
  const { isTalking } = useSpeaking();
  const status = agents.some((agent) => agent.status === 'working') ? 'working' : agents[0]?.status;
  const before = useRef({ id, status, waiting: pending.length });
  useEffect(() => {
    if (!isTalking) return hush;
    return undefined;
  }, [id, isTalking]);
  useEffect(() => {
    const { id: oldId, status: old, waiting } = before.current;
    before.current = { id, status, waiting: pending.length };
    if (!readsAloud || isTalking || oldId !== id) return;
    const last = messages.at(-1);
    if (pending.length > waiting) void speak('pending', t('speechWaiting'), language, choice);
    else if (status === 'done' && old !== 'done' && last?.from === 'agent')
      void speak(last.id, last.text, language, choice);
  }, [id, status, pending.length]);
}

/** A choice made during the work: the person must know when it counts. */
function Next({ conversation, providers }: Pick<ChatProps, 'conversation' | 'providers'>) {
  const { t } = usePreferences();
  const { next } = conversation;
  if (!next) return null;
  const isNewLead = next.model !== undefined && !next.isAuto;
  const isAtWork = conversation.agents.some(({ status }) => status === 'working');
  const words = next.isAuto
    ? t('nextAuto')
    : isNewLead
      ? t('nextLead').replace('{name}', leadName(conversation, providers))
      : t('nextOther');
  return (
    <p className="hint next" role="status">
      {isAtWork ? `${words}${t('nextOnceDone')}` : words}.
    </p>
  );
}

export function Chat(props: ChatProps) {
  const { conversation, providers, listener, onListener, error, onReview } = props;
  const { sought, names, config, joined, onVersions, send } = props;
  const { language, isCompact, t, ...preferences } = usePreferences();
  // On a phone, this key only starts a new line, as everywhere there.
  const sendKey = useOnPhone() ? 'ctrl' : preferences.sendKey;
  const draft = useDraft(conversation.id);
  const { text, files, setText } = draft;
  const attach = useAttach(draft);
  /** On a small screen, all that is not writing waits behind one button. */
  const [hasMore, setHasMore] = useState(false);
  /** The person was writing when a question came: they go on once it is over. */
  const isWriting = useRef(false);
  /** What just left, until the server took it. */
  const sent = useRef<{ draft: Draft; count: number } | null>(null);
  const dictation = useDictation({ text, onText: setText });
  const { missing, isTalking } = useSpeaking();
  useReadAloud(conversation);
  const conversationId = conversation.id;
  const isBusy = conversation.agents.some(({ status }) => status === 'working');
  const isAsked = conversation.pending.length > 0;
  const count = conversation.messages.length;
  useEffect(() => setHasMore(false), [files.length, listener, count]);
  useEffect(() => {
    if (sent.current && count > sent.current.count) sent.current = null;
  }, [count]);
  // Refused: the words come back, unless others were written since.
  useEffect(() => {
    const { current: lost } = sent;
    if (!error || !lost) return;
    sent.current = null;
    draft.restore((now) => (now.text === '' ? lost.draft : now));
  }, [error]);

  const teammates = conversation.agents.filter(({ job }) => job);
  const isListenerBusy = teammates.some(
    ({ job, status }) => job === listener && (status === 'working' || status === 'waiting'),
  );
  const hasModel = conversation.messages.some(({ media }) =>
    media?.some(({ kind }) => kind === 'model'),
  );
  const isOver =
    !isBusy &&
    conversation.agents[0]?.status !== 'sleeping' &&
    conversation.messages.at(-1)?.from === 'agent';
  const ideas = [
    ...(conversation.preview || conversation.app ? IDEAS.page : []),
    ...(hasModel ? IDEAS.model : []),
    ...IDEAS.after,
  ];

  /** Enter sends, as everywhere. With Shift, it goes to the next line. */
  const isAtWork = isBusy || isAsked;
  /** The former message whose place the next one takes. It may be gone since. */
  const edited = conversation.messages.some(({ id }) => id === draft.edit?.messageId)
    ? draft.edit
    : undefined;
  const edit = (message: ChatMessage): void => {
    draft.restore(() => ({
      text: message.text,
      files: message.files ?? [],
      edit: {
        messageId: message.id,
        isApart: false,
        restoresFiles: false,
        // What was being written comes back if the person changes their mind.
        before: edited?.before ?? { text, files },
      },
    }));
    onListener(message.teammate ?? null);
    document.getElementById('message')?.focus();
  };
  const leaveEdit = (): void => {
    if (edited) draft.restore(() => edited.before);
  };
  const retry = ({ id: messageId, text: said, files: given = [], teammate }: ChatMessage): void => {
    send({
      type: 'send',
      conversationId,
      text: said,
      ...(given.length > 0 ? { files: given.map(({ id }) => id) } : {}),
      ...(teammate ? { to: teammate } : {}),
      instead: { messageId, isApart: false, restoresFiles: false },
    });
  };
  const recall = useRecall(conversation.messages);
  const mention = useMention({ folder: conversation.folder, text, setText, names, send });
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (mention.onKey(event)) return;
    if (event.key === 'Escape' && edited) return leaveEdit();
    if (isSendKey(event, sendKey)) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
      return;
    }
    const former = recall(event, text);
    if (former === null) return;
    event.preventDefault();
    setText(former);
  };
  const canSend =
    (text.trim() !== '' || files.length > 0) &&
    !isListenerBusy &&
    !attach.isSending &&
    !(edited && isAtWork);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (!canSend) return;
    const hasLeft = send({
      type: 'send',
      conversationId,
      text: text.trim() || t('lookAtFiles'),
      ...(files.length > 0 ? { files: files.map(({ id }) => id) } : {}),
      ...(listener ? { to: listener } : {}),
      ...(edited
        ? {
            instead: {
              messageId: edited.messageId,
              isApart: edited.isApart,
              restoresFiles: edited.restoresFiles && !edited.isApart,
            },
          }
        : {}),
    });
    // Without the server, nothing is erased.
    if (!hasLeft) return;
    sent.current = {
      draft: { text, files, ...(edited ? { edit: edited } : {}) },
      count: edited && !edited.isApart ? 0 : count,
    };
    if (edited) draft.restore(() => edited.before);
    else draft.clear();
  };

  const recipient = teammates.length > 0 && (
    <select
      aria-label={t('recipient')}
      value={listener ?? ''}
      onChange={({ target }) =>
        onListener(teammates.find(({ job }) => job === target.value)?.job ?? null)
      }
    >
      <option value="">{t('toLead')}</option>
      {teammates.map(
        ({ id, job, ...agent }) =>
          job && (
            <option key={id} value={job}>
              {t('said')} {TASK[job][language]} ({faceOfAgent(conversation, agent).name})
            </option>
          ),
      )}
    </select>
  );
  const others = (
    <>
      {attach.button}
      {dictation.button}
      <ReadAloudButton />
    </>
  );
  // On a small screen, one button at a time: it stops the work until something is written.
  const isStopOnly = isCompact && isBusy && !canSend;

  return (
    <section className="chat" {...attach.drop}>
      <Messages
        conversation={conversation}
        providers={providers}
        onReview={useStable(onReview)}
        onEdit={useStable(edit)}
        onRetry={useStable(retry)}
        sought={sought}
      />
      <Next conversation={conversation} providers={providers} />
      <Borrowed conversation={conversation} send={send} />
      {!isAtWork && (
        <Apart
          conversation={conversation}
          joined={joined}
          send={send}
          onVersions={onVersions}
          onAsk={(words) => {
            say(conversationId, words);
            document.getElementById('message')?.focus();
          }}
        />
      )}
      {(conversation.agents[0]?.status === 'sleeping' || (conversation.isCut && !isAtWork)) && (
        <Asleep conversation={conversation} providers={providers} config={config} send={send} />
      )}
      {dictation.notice}
      {missing !== null && <p className="voice">{t('speechNoVoice')}</p>}
      {!isTalking && <VoiceOffer />}
      {isOver && !isAsked && !text && !edited && !hasMore && (
        <Ideas
          ideas={ideas}
          onPick={(idea) => {
            setText(idea);
            document.getElementById('message')?.focus();
          }}
        />
      )}
      {edited && !isAsked && (
        <EditNote
          edited={edited}
          messages={conversation.messages}
          onChange={(changes) =>
            draft.restore((now) => ({ ...now, edit: { ...edited, ...changes } }))
          }
          onLeave={leaveEdit}
        />
      )}
      {!isAsked && attach.list}
      {isAsked && text.trim() !== '' && <p className="hint next">{t('draftKept')}</p>}
      {isCompact && !isAsked && hasMore && (
        <div className="others">
          {recipient}
          {others}
        </div>
      )}
      {isCompact && !isAsked && !hasMore && listener && (
        <button
          type="button"
          className="quiet listener"
          title={t('toLead')}
          onClick={() => onListener(null)}
        >
          {t('said')} {TASK[listener][language]}
          <Icon name="cross" />
        </button>
      )}
      {isAsked ? (
        <Question conversation={conversation} send={send} />
      ) : (
        <form className="composer" onSubmit={submit}>
          {isCompact ? (
            <button
              type="button"
              className="button icon"
              aria-label={t('otherWays')}
              aria-expanded={hasMore}
              onClick={() => setHasMore(!hasMore)}
            >
              <Icon name={hasMore ? 'cross' : 'plus'} />
            </button>
          ) : (
            recipient
          )}
          {mention.list}
          <textarea
            id="message"
            {...mention.field}
            rows={1}
            value={text}
            autoFocus={isWriting.current}
            onFocus={() => (isWriting.current = true)}
            onBlur={() => {
              isWriting.current = false;
              mention.field.onBlur();
            }}
            onKeyDown={onKeyDown}
            onPaste={attach.onPaste}
            onChange={(event) => setText(event.target.value)}
            aria-label={t('message')}
            placeholder={t(isCompact ? 'message' : 'messageExample')}
          />
          {!isCompact && others}
          {isBusy && (!isCompact || isStopOnly) && (
            <button
              type="button"
              className="button"
              aria-label={t('stop')}
              onClick={() => send({ type: 'stop', conversationId })}
            >
              <Icon name="stop" />
              <span>{t('stop')}</span>
            </button>
          )}
          {!isStopOnly && (
            <button
              className="button primary"
              disabled={!canSend}
              aria-label={t('send')}
              title={t(sendKey === 'ctrl' ? 'sendWithCtrl' : 'sendWithEnter')}
            >
              <Icon name="send" />
              <span>{t('send')}</span>
            </button>
          )}
        </form>
      )}
    </section>
  );
}
