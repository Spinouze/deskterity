import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Agent, ChatMessage, Conversation, ProviderInfo } from '../shared/protocol.ts';
import { FileList } from './Attach.tsx';
import { ChangesNote } from './Changes.tsx';
import { CopyButton } from './Copy.tsx';
import { CrewNote } from './CrewNote.tsx';
import { actionsOf, type Actions } from './deeds.ts';
import { Deeds, Thought } from './Deeds.tsx';
import { exchangesOf, type Answer, type Exchange, type Part } from './exchanges.ts';
import { Face } from './Face.tsx';
import { flowOf, mediaIn, type Span } from './flow.ts';
import { Icon } from './Icon.tsx';
import { STATUS, TASK } from './i18n.ts';
import { MediaView } from './MediaView.tsx';
import { brandOf, describe, faceOfAgent, poseOf, sayOf } from './model.ts';
import { usePreferences } from './preferences.tsx';
import { RichText } from './RichText.tsx';
import { ListenButton } from './Voice.tsx';

interface MessagesProps {
  conversation: Conversation;
  providers: ProviderInfo[];
  /** Shows what a request changed in the files. */
  onReview: (messageId: string) => void;
  /** The person wants to say something else than in this message. */
  onEdit: (message: ChatMessage) => void;
  /** Sends it again, as it was. */
  onRetry: (message: ChatMessage) => void;
}

/** A message to show. The hour tells apart two searches that lead to the same one. */
export interface Sought {
  messageId: string;
  at: number;
}

type Author = Pick<ChatMessage, 'teammate' | 'provider' | 'model' | 'by'>;

/** The agent at its desk who says this. A former teammate may have left. */
function agentOf({ agents }: Conversation, { teammate, provider }: Author): Agent | undefined {
  if (teammate) return agents.find(({ job }) => job === teammate);
  if (provider) return agents.find((agent) => agent.job && agent.provider === provider);
  return agents.find(({ parentId }) => parentId === null);
}

const isAtWork = (agent: Agent | undefined): boolean =>
  agent?.status === 'working' || agent?.status === 'waiting';

const MAX_THOUGHT = 220;

interface CardProps extends Pick<MessagesProps, 'conversation' | 'providers'> {
  author: Author;
  answer?: Answer | undefined;
  /** The request to tell the team of, in the first answer. */
  request: ChatMessage | null;
  /** The work to tell here, in its order with the words. */
  span: Span | null;
  /** The media that the chat already shows. */
  known: ReadonlySet<string>;
  /** Somebody still works on this request. */
  isLive: boolean;
  /** The last one: it also says what goes on. */
  isLast: boolean;
}

/** The same face, name and colour as at the desk, then what this agent says. */
function AnswerCard(props: CardProps) {
  const { conversation, providers, author, answer, request, span, known, isLive, isLast } = props;
  const { expert, language, isCompact, t } = usePreferences();
  const agent = agentOf(conversation, author);
  const { steps = [], messages = [] } = answer ?? {};
  const last = messages.at(-1);
  const model = last?.model ?? author.model ?? agent?.model ?? null;
  const { name, color } = faceOfAgent(conversation, { ...author, model });
  const seat = agent?.job ?? (author.provider ? 'code' : 'lead');
  const [lead, ...mates] = request?.crew ?? [];
  const jobs =
    seat !== 'lead'
      ? agent?.job
        ? [TASK[seat][language]]
        : []
      : [
          ...(mates.length > 0 ? [t('lead')] : []),
          ...(lead?.own ?? []).map((task) => TASK[task][language]),
        ];
  // The lead answers for its team: it also says what the others do.
  const team = agent?.parentId === null ? conversation.agents : agent ? [agent] : [];
  const workers = team.filter(isAtWork);
  const isNow = isLast && workers.length > 0;
  const status = agent?.status;
  const isCut = status === 'paused' || status === 'failed' || status === 'sleeping';
  const text = messages.map((message) => message.text.trim()).join('\n\n');
  const tools = !isNow && last && text.trim() && (
    <div className="message-tools">
      <CopyButton text={text} />
      <ListenButton id={last.id} text={text} />
    </div>
  );
  const flow = flowOf(
    agent?.id,
    [...steps, ...messages],
    span ?? { actions: [], from: 0, until: 0 },
    known,
    (activity) => describe(activity, language, expert),
  );
  return (
    <article className="answer" data-start={isLast || undefined}>
      <header>
        <Face
          brand={brandOf(conversation, author)}
          seat={seat}
          pose={(isNow || (isLast && isCut)) && agent ? poseOf(agent) : 'done'}
          color={color}
        />
        <b style={{ background: color }}>{name}</b>
        <span>{jobs.join(', ')}</span>
        {!isCompact && tools}
      </header>
      {request && !(isCompact && isLive) && <CrewNote request={request} providers={providers} />}
      {flow.map((bit, index) =>
        bit.kind === 'thought' ? (
          <Thought key={bit.activity.id} activity={bit.activity} />
        ) : bit.kind === 'work' ? (
          <Deeds
            key={bit.id}
            conversation={conversation}
            work={bit}
            isLive={isLive && isLast && index === flow.length - 1}
          />
        ) : (
          <div
            key={bit.message.id}
            className="words"
            data-message={bit.message.id}
            // A long work opens at its result.
            data-start={(isLast && bit.message === last) || undefined}
          >
            {bit.message.media && <MediaView media={bit.message.media} />}
            {bit.message.text.trim() && <RichText text={bit.message.text} />}
          </div>
        ),
      )}
      {isNow && isCompact && workers.some((one) => one.status === 'working') && (
        // The bar of the agents already tells who does what.
        <p className="now dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </p>
      )}
      {isNow &&
        !isCompact &&
        workers.map((one) => {
          const face = faceOfAgent(conversation, one);
          const now = one.activities.at(-1);
          const thought =
            now?.kind === 'think' && now.state === 'running'
              ? now.lines
                  .map((line) => line.text)
                  .join(' ')
                  .replaceAll('**', '')
              : '';
          return (
            <div key={one.id} className="now" data-status={one.status}>
              <i aria-hidden="true" />
              {(workers.length > 1 || one !== agent) && (
                <b style={{ background: face.color }}>{face.name}</b>
              )}
              <span>{sayOf(one, language, expert)}</span>
              {/* The end of it is what is new. */}
              {thought && <small>{thought.slice(-MAX_THOUGHT)}</small>}
            </div>
          );
        })}
      {isLast && !isNow && agent && messages.length === 0 && (status === 'done' || isCut) && (
        <p className="hint">{isCut ? STATUS[agent.status][language] : t('noAnswer')}</p>
      )}
      {isCompact && tools}
    </article>
  );
}

interface BubbleProps {
  message: ChatMessage;
  /** Nothing when somebody works: the end of the conversation is not there yet. */
  onEdit: ((message: ChatMessage) => void) | null;
}

function RequestBubble({ message, onEdit }: BubbleProps) {
  const { id, text, teammate, at, files, isOwn } = message;
  const { language, isCompact, t } = usePreferences();
  if (isOwn)
    return (
      <p className="note" data-message={id}>
        {t('wentOn')}
      </p>
    );
  const to = teammate ? `, ${t('said').toLowerCase()} ${TASK[teammate][language]}` : '';
  return (
    <article className="user" data-message={id} title={new Date(at).toLocaleString(language)}>
      {(!isCompact || to) && (
        <small>
          {t('you')}
          {to}
        </small>
      )}
      {files && <FileList files={files} />}
      <div className="bubble-text">
        {/* The words of the person stay as they were written, but the pieces of code. */}
        {text.includes('```') ? <RichText text={text} /> : <p>{text}</p>}
      </div>
      {(!isCompact || onEdit) && (
        <div className="message-tools">
          {!isCompact && <CopyButton text={text} />}
          {onEdit && (
            <button type="button" className="listen" onClick={() => onEdit(message)}>
              <Icon name="manage" />
              {t('edit')}
            </button>
          )}
        </div>
      )}
    </article>
  );
}

const isByLead = (part: Part): part is Answer =>
  part.kind === 'answer' && !part.author.teammate && !part.author.provider;

/** When the last words of a part were said. */
const endOf = (part: Part): number =>
  part.kind === 'answer'
    ? Math.max(...[...part.steps, ...part.messages].map(({ at }) => at))
    : part.message.at;

interface ExchangeProps extends MessagesProps {
  /** What was done for each request, by its id. */
  actions: ReadonlyMap<string, Actions[]>;
  known: ReadonlySet<string>;
  exchange: Exchange;
  isLast: boolean;
  /** Who is there. The rest of what they do only counts in the last exchange. */
  cast: string;
}

const isSameList = (before: ChatMessage[], after: ChatMessage[]): boolean =>
  before.length === after.length && before.every((one, index) => one === after[index]);

function isSamePart(before: Part, after: Part | undefined): boolean {
  if (before.kind !== 'answer' || after?.kind !== 'answer')
    return (
      before.kind !== 'answer' && after?.kind !== 'answer' && before.message === after?.message
    );
  return (
    before.author === after.author &&
    isSameList(before.steps, after.steps) &&
    isSameList(before.messages, after.messages)
  );
}

/** A former exchange is over: it is only drawn again when its own words change. */
function isSettled(before: ExchangeProps, after: ExchangeProps): boolean {
  return (
    !before.isLast &&
    !after.isLast &&
    before.cast === after.cast &&
    before.providers === after.providers &&
    before.exchange.request === after.exchange.request &&
    before.exchange.parts.length === after.exchange.parts.length &&
    before.exchange.parts.every((part, index) => isSamePart(part, after.exchange.parts[index]))
  );
}

const castOf = ({ provider, model, agents }: Conversation): string =>
  JSON.stringify([
    provider,
    model,
    agents.some(isAtWork),
    agents.map((one) => [one.id, one.parentId, one.job, one.provider, one.model, one.tool]),
  ]);

const ExchangeView = memo(function ExchangeView({
  exchange: { id, request, parts },
  isLast,
  onReview,
  onEdit,
  onRetry,
  actions,
  ...shared
}: ExchangeProps) {
  const { t } = usePreferences();
  const { conversation } = shared;
  const listener: Author = {
    model: null,
    ...(request?.teammate ? { teammate: request.teammate } : {}),
  };
  const agent = agentOf(conversation, listener);
  const isHeard = (part: Part | undefined): boolean =>
    part?.kind === 'answer' &&
    part.author.teammate === listener.teammate &&
    // The brand of a teammate is always told.
    (listener.teammate !== undefined || part.author.provider === undefined);
  const status = agent?.status;
  const isSilent = parts.length === 0 && status !== 'idle';
  // The place of the answer is there from the start: somebody works on it.
  const isComing = isLast && !isHeard(parts.at(-1)) && (isAtWork(agent) || isSilent);
  const first = parts.findIndex(request?.teammate ? isHeard : isByLead);
  const isLive = isLast && conversation.agents.some(isAtWork);
  const tellsCrew = (request?.crew?.length ?? 0) > 0;
  const done = (request && actions.get(request.id)) ?? [];
  /** An answer begins where what comes before it ends, and tells the work until the next one. */
  const startOf = (place: number): number => {
    const before = parts[place - 1];
    return place <= first || !before ? 0 : endOf(before);
  };
  const spanOf = (place: number): Span | null => {
    if (!request) return null;
    const isHost = request.teammate ? isHeard : isByLead;
    if (place < parts.length && !isHost(parts[place] as Part)) return null;
    const next = parts.findIndex((part, index) => index > place && isHost(part));
    const until = next !== -1 ? startOf(next) : isComing ? startOf(parts.length) : Infinity;
    return {
      request,
      actions: done,
      from: startOf(place),
      until: place < parts.length ? until : Infinity,
    };
  };
  // A problem says enough by itself, unless something was done before it.
  const hasFailed = parts.some(({ kind }) => kind === 'error');
  const isAlone =
    !isComing && first === -1 && ((tellsCrew && !hasFailed) || (done.length > 0 && !isLive));
  const alone = (
    <AnswerCard
      {...shared}
      author={listener}
      request={first === -1 ? request : null}
      span={spanOf(parts.length)}
      isLive={isLive}
      isLast={isLast}
    />
  );

  return (
    <section className="exchange" data-exchange={id}>
      {request && (
        <RequestBubble
          message={request}
          onEdit={conversation.agents.some(isAtWork) ? null : onEdit}
        />
      )}
      {isAlone && alone}
      {parts.map((part, index) => {
        if (part.kind === 'note') {
          return (
            <p key={part.message.id} className="note">
              {t('summarized')}
            </p>
          );
        }
        if (part.kind === 'answer') {
          return (
            <AnswerCard
              key={part.author.id}
              {...shared}
              author={part.author}
              answer={part}
              request={index === first ? request : null}
              span={spanOf(index)}
              isLive={isLive}
              isLast={isLast && !isComing && index === parts.length - 1}
            />
          );
        }
        return (
          <article key={part.message.id} className="error" data-message={part.message.id}>
            <b>{t('problem')}</b>
            <p>{part.message.text}</p>
            {request && isLast && !isLive && index === parts.length - 1 && (
              <button type="button" className="button" onClick={() => onRetry(request)}>
                <Icon name="again" />
                {t('retry')}
              </button>
            )}
          </article>
        );
      })}
      {isComing && alone}
      {request?.changes && !isLive && (
        <ChangesNote request={request} changes={request.changes} onOpen={onReview} />
      )}
    </section>
  );
}, isSettled);

/** Less than this below the edge is nothing to read. */
const REST = 24;

/** The exchange that holds a message. After the last one when it is not in this conversation. */
function indexOf(exchanges: Exchange[], messages: ChatMessage[], messageId: string): number {
  const last = messages.findIndex(({ id }) => id === messageId);
  if (last === -1) return exchanges.length;
  const ids = new Set(messages.slice(0, last + 1).map(({ id }) => id));
  return Math.max(
    0,
    exchanges.findLastIndex(({ id }) => ids.has(id)),
  );
}

/** Where a message is, or the exchange that holds it when it is folded. */
function placeOf(box: HTMLElement, messages: ChatMessage[], messageId: string): HTMLElement | null {
  const find = (name: string, id: string): HTMLElement | null =>
    box.querySelector<HTMLElement>(`[data-${name}="${CSS.escape(id)}"]`);
  const index = messages.findIndex(({ id }) => id === messageId);
  const around = messages.slice(0, index + 1).toReversed();
  return (
    find('message', messageId) ??
    around.reduce<HTMLElement | null>((known, { id }) => known ?? find('exchange', id), null)
  );
}

/** How many exchanges are drawn at first. The former ones come when the person goes up. */
const PAGE = 24;
const NEAR_TOP = 600;

/** The words that the person writes below do not draw the conversation again. */
export const Messages = memo(function Messages({
  conversation,
  providers,
  sought,
  ...acts
}: MessagesProps & { sought: Sought | null }) {
  const { t } = usePreferences();
  const cast = castOf(conversation);
  const isMoving = conversation.agents.some(isAtWork);
  const list = useRef<HTMLDivElement>(null);
  const place = useRef({ request: '', isKept: true, top: 0, room: 0 });
  const [hasMore, setHasMore] = useState(false);
  const all = exchangesOf(conversation.messages);
  const actions = actionsOf(conversation);
  const known = mediaIn(conversation);
  const [pages, setPages] = useState(1);
  const soughtPlace = sought ? indexOf(all, conversation.messages, sought.messageId) : all.length;
  const start = Math.max(0, Math.min(all.length - pages * PAGE, soughtPlace - 2));
  const exchanges = all.slice(start);
  // What comes above pushes the rest down: the person keeps what they read under their eyes.
  const height = useRef<number | null>(null);
  useLayoutEffect(() => {
    const box = list.current;
    if (!box || height.current === null) return;
    box.scrollTop += box.scrollHeight - height.current;
    place.current.top = box.scrollTop;
    height.current = null;
  }, [start]);

  const look = (): void => {
    const { scrollTop = 0, scrollHeight = 0, clientHeight = 0 } = list.current ?? {};
    setHasMore(scrollHeight - scrollTop - clientHeight > REST);
  };
  /** Shows the start of the last answer, as it is read, unless the person went elsewhere. */
  const follow = (): void => {
    const box = list.current;
    if (!box) return;
    place.current.room = box.clientHeight;
    if (place.current.isKept) {
      const starts = box.querySelectorAll('[data-start], .exchange:last-of-type > .user');
      let start = [...starts].at(-1)?.getBoundingClientRect().top;
      const end = box.scrollHeight - box.clientHeight;
      // While they work, the last thing that was done counts more than the start.
      if (isMoving) start = undefined;
      const top = start === undefined ? end : start - box.getBoundingClientRect().top;
      box.scrollTop = start === undefined ? end : Math.min(end, box.scrollTop + top - 8);
      place.current.top = box.scrollTop;
    }
    look();
  };
  // Before it is painted: a conversation never opens at its start to jump to its end.
  useLayoutEffect(() => {
    const request = exchanges.at(-1)?.id ?? '';
    if (request !== place.current.request) Object.assign(place.current, { request, isKept: true });
    follow();
  });
  useEffect(() => {
    const box = list.current;
    const target = sought && box && placeOf(box, conversation.messages, sought.messageId);
    if (!target) return;
    place.current.isKept = false;
    target.scrollIntoView({ block: 'start' });
    box.scrollTop -= 12;
    place.current.top = box.scrollTop;
    const ring = { outlineOffset: '6px', borderRadius: '8px' };
    target.animate(
      [
        { outline: '3px solid var(--accent)', ...ring },
        { outline: '3px solid transparent', ...ring },
      ],
      { duration: 2200, easing: 'ease-in' },
    );
    look();
  }, [sought]);
  // The desks above may take more room, or less.
  const latest = useRef(follow);
  latest.current = follow;
  useEffect(() => {
    const watch = new ResizeObserver(() => latest.current());
    if (list.current) watch.observe(list.current);
    return () => watch.disconnect();
  }, []);
  const onScroll = (): void => {
    const { scrollTop = 0, scrollHeight = 0, clientHeight = 0 } = list.current ?? {};
    // The window or a zone changed its size: the browser moved the text, not the person.
    if (clientHeight !== place.current.room) return follow();
    if (Math.abs(scrollTop - place.current.top) > 4) {
      // Back at the end while they work, the person wants to follow again.
      place.current.isKept = isMoving && scrollHeight - scrollTop - clientHeight < REST;
      place.current.top = scrollTop;
    }
    if (start > 0 && scrollTop < NEAR_TOP && height.current === null) {
      height.current = scrollHeight;
      setPages(Math.ceil((all.length - start) / PAGE) + 1);
    }
    look();
  };

  return (
    <div className="reading">
      <div
        className="messages"
        ref={list}
        onScroll={onScroll}
        // An image takes its place once it is loaded.
        onLoadCapture={follow}
        onLoadedMetadataCapture={follow}
      >
        {exchanges.map((exchange, index) => (
          <ExchangeView
            key={exchange.id}
            exchange={exchange}
            isLast={index === exchanges.length - 1}
            cast={cast}
            actions={actions}
            known={known}
            conversation={conversation}
            providers={providers}
            {...acts}
          />
        ))}
      </div>
      {/* The whole text would be read again at each word. */}
      <p className="unseen" role="status">
        {isMoving ? t('listWorking') : t('listDone')}
      </p>
      {hasMore && (
        <button
          type="button"
          className="button more-below"
          onClick={() => {
            const box = list.current;
            if (!box) return;
            if (!isMoving)
              return box.scrollBy({ top: box.clientHeight * 0.85, behavior: 'smooth' });
            place.current.isKept = true;
            follow();
          }}
        >
          {t(isMoving ? 'latest' : 'readOn')}
        </button>
      )}
    </div>
  );
});
