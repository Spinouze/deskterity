import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Agent, Conversation, ProviderInfo } from '../shared/protocol.ts';
import { drawCat } from './character.ts';
import { Drawing } from './Drawing.tsx';
import { fitDesks, fitRoom, SCREEN } from './fit.ts';
import { STATUS, TASK } from './i18n.ts';
import {
  brandOf,
  GROUPS,
  isIn,
  faceOfAgent,
  moodOf,
  poseOf,
  progressOf,
  sayOf,
  type Group,
} from './model.ts';
import { AppView, PageView, type Send } from './PagePreview.tsx';
import { usePreferences } from './preferences.tsx';
import { Journal, Screen } from './Screen.tsx';
import { Splitter } from './Splitter.tsx';
import { seedOfAgent } from './team.ts';
import { Timeline } from './Timeline.tsx';

interface AgentProps {
  conversation: Conversation;
  agent: Agent;
}

interface PersonProps extends AgentProps {
  isTired: boolean;
  crop?: boolean;
}

const Person = ({ conversation, agent, isTired, crop = false }: PersonProps) => (
  <Drawing
    seed={seedOfAgent(conversation, agent)}
    role={agent.role}
    pose={poseOf(agent)}
    isTired={isTired}
    crop={crop}
  />
);

/** What an agent is, in the words of the person. */
function useLabels({ conversation, agent }: AgentProps) {
  const { expert, language, t } = usePreferences();
  const { name, color } = faceOfAgent(conversation, agent);
  // In a team, each one is known by its job. Alone, there is nothing to say.
  const place = agent.job
    ? TASK[agent.job][language]
    : agent.parentId !== null
      ? agent.task
      : conversation.agents.length > 1
        ? t('lead')
        : null;
  const say = sayOf(agent, language, expert);
  const status = STATUS[agent.status][language];
  return {
    name,
    style: { '--c': color },
    place,
    say,
    /** Beside its screen, which already says what it does. */
    state: say === status ? status : t('listWorking'),
    label: `${[name, place, say].filter(Boolean).join(', ')}. ${t('seeDesk')}`,
  };
}

function Progress({ agent }: { agent: Agent }) {
  const progress = progressOf(agent);
  if (progress === null) return null;
  return (
    <i className="progress">
      <i style={{ width: `${progress * 100}%` }} />
    </i>
  );
}

interface DeskProps extends AgentProps {
  isTired: boolean;
  onOpen: () => void;
}

function Desk({ conversation, agent, isTired, onOpen }: DeskProps) {
  const { name, style, place, say, label } = useLabels({ conversation, agent });
  return (
    <button
      className="desk"
      data-agent={agent.id}
      data-status={agent.status}
      style={style}
      onClick={onOpen}
      aria-label={label}
    >
      <span className="scene">
        <span className="set">
          <Person conversation={conversation} agent={agent} isTired={isTired} />
          <span className="monitor" aria-hidden="true">
            <Screen conversation={conversation} agent={agent} isSmall />
          </span>
          {agent.status === 'waiting' && <span className="bubble">?</span>}
        </span>
      </span>
      <span className="plate">
        <b>{name}</b>
        <span className="place">{place}</span>
        <span className="say">{say}</span>
      </span>
      <Progress agent={agent} />
    </button>
  );
}

/** Nobody works here yet: the person gives the next task in the chat. */
function FreeDesk({ isSlim }: { isSlim: boolean }) {
  const { t } = usePreferences();
  return (
    <button
      className={isSlim ? 'desk free slim' : 'desk free'}
      onClick={() => document.getElementById('message')?.focus()}
    >
      <span className="plus" aria-hidden="true">
        +
      </span>
      {t('freeDesk')}
    </button>
  );
}

/** The size of what is around, each time that it changes: the desks follow it. */
function useSpace() {
  const box = useRef<HTMLDivElement>(null);
  const [space, setSpace] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const around = box.current?.parentElement;
    if (!around) return undefined;
    const look = (): void => setSpace({ width: around.clientWidth, height: around.clientHeight });
    look();
    const watch = new ResizeObserver(look);
    watch.observe(around);
    return () => watch.disconnect();
  }, []);
  return { box, ...space };
}

interface RoomProps {
  count: number;
  children: ReactNode;
}

/** The desks take the whole room. */
function Room({ count, hasFree, children }: RoomProps & { hasFree: boolean }) {
  const { box, width, height } = useSpace();
  const { columns, rows, free } = fitRoom(count, width, height);
  const isSlim = free === 'slim';
  return (
    <div
      className="room"
      ref={box}
      data-slim={(hasFree && isSlim) || undefined}
      style={{ '--columns': columns, '--rows': rows }}
    >
      {children}
      {hasFree && free && <FreeDesk isSlim={isSlim} />}
    </div>
  );
}

function Wall({ count, children }: RoomProps) {
  const { box, width, height } = useSpace();
  const { columns } = fitDesks(count, width, height, SCREEN);
  return (
    <div className="wall" ref={box} style={{ '--columns': columns }}>
      {children}
    </div>
  );
}

type Side = 'app' | 'page' | 'screen' | 'journal';

/** The maker of a page or an app shows it, and so does the lead, who answers for it. */
const isShownBy = (agent: Agent, one: { agentId: string } | undefined): boolean =>
  one !== undefined && (agent.id === one.agentId || agent.parentId === null);

interface CloseUpProps extends AgentProps {
  isTired: boolean;
  send: Send;
  onTalkTo: (agent: Agent) => void;
  /** Goes to the agent before or after. Missing when there is only one. */
  onMove?: ((step: 1 | -1) => void) | undefined;
  onClose?: (() => void) | undefined;
}

function CloseUp(props: CloseUpProps) {
  const { conversation, agent, isTired, send, onTalkTo, onMove, onClose } = props;
  const app = isShownBy(agent, conversation.app) ? conversation.app : undefined;
  const preview = isShownBy(agent, conversation.preview) ? conversation.preview : undefined;
  const { expert, t } = usePreferences();
  const { name, style, place, say, state } = useLabels({ conversation, agent });
  const [wanted, setWanted] = useState<Side | null>(null);
  const sides: Side[] = [
    ...(app ? (['app'] as const) : []),
    // The files of an app are only a part of it: the whole app is shown instead.
    ...(preview && app?.status !== 'running' ? (['page'] as const) : []),
    'screen',
    ...(expert ? (['journal'] as const) : []),
  ];
  const side = wanted !== null && sides.includes(wanted) ? wanted : (sides[0] ?? 'screen');
  return (
    <section className="close-up" data-status={agent.status} style={style}>
      <div className="portrait">
        <p>{side === 'screen' ? state : say}</p>
        <Person conversation={conversation} agent={agent} isTired={isTired} crop />
      </div>
      <Splitter zone="portrait" />
      <div className="work">
        <header>
          {onMove && (
            <>
              <button
                className="button arrow"
                aria-label={t('previousAgent')}
                title={t('previousAgent')}
                onClick={() => onMove(-1)}
              >
                ←
              </button>
              <button
                className="button arrow"
                aria-label={t('nextAgent')}
                title={t('nextAgent')}
                onClick={() => onMove(1)}
              >
                →
              </button>
            </>
          )}
          <b>{name}</b>
          <span>{place}</span>
          {agent.job && (
            <button className="button" onClick={() => onTalkTo(agent)}>
              {t('talkToAgent')}
            </button>
          )}
          {sides.length > 1 &&
            sides.map((one) => (
              <button
                key={one}
                className="button"
                aria-pressed={one === side}
                onClick={() => setWanted(one)}
              >
                {t(one)}
              </button>
            ))}
          {onClose && (
            <button className="button" autoFocus onClick={onClose}>
              {t('close')}
            </button>
          )}
        </header>
        <Progress agent={agent} />
        {side === 'app' && app ? (
          <AppView conversation={conversation} app={app} send={send} />
        ) : side === 'page' && preview ? (
          <PageView preview={preview} />
        ) : side === 'journal' ? (
          <Journal agent={agent} />
        ) : (
          <Screen conversation={conversation} agent={agent} />
        )}
      </div>
    </section>
  );
}

function ScreenCard({ conversation, agent, onOpen }: AgentProps & { onOpen: () => void }) {
  const { name, style, place, state, label } = useLabels({ conversation, agent });
  return (
    <button
      className={agent.parentId === null ? 'card lead' : 'card'}
      data-agent={agent.id}
      data-status={agent.status}
      style={style}
      onClick={onOpen}
      aria-label={label}
    >
      <span className="card-title">
        <b>{name}</b>
        <span>{place}</span>
      </span>
      <span className="card-screen" aria-hidden="true">
        <Screen conversation={conversation} agent={agent} isSmall />
      </span>
      <span className="card-say">{state}</span>
      <Progress agent={agent} />
    </button>
  );
}

const GROUP_LABEL = {
  all: 'groupAll',
  atWork: 'groupAtWork',
  waiting: 'groupWaiting',
  resting: 'groupResting',
} as const;

/** More agents than a glance can follow. */
const MANY = 4;

type View = 'room' | 'screens' | 'timeline';

/** One agent alone is shown up close; a team is shown around the room. */
export function Workshop({
  conversation,
  providers,
  send,
  onTalkTo,
}: {
  conversation: Conversation;
  providers: ProviderInfo[];
  send: Send;
  onTalkTo: (agent: Agent) => void;
}) {
  const { cast, expert, isCompact, t } = usePreferences();
  const [openId, setOpenId] = useState<string | null>(null);
  const [view, setView] = useState<View>('room');
  const [group, setGroup] = useState<Group>('all');
  const { agents } = conversation;
  const room = useRef<HTMLDivElement>(null);
  /** The desk that was left: the keyboard goes on from there. */
  const left = useRef<string | null>(null);
  useEffect(() => {
    const { current: id } = left;
    left.current = openId;
    if (openId !== null || id === null) return;
    const desk = room.current?.querySelector<HTMLElement>(`[data-agent="${CSS.escape(id)}"]`);
    desk?.focus({ preventScroll: true });
  }, [openId]);
  const wanted = agents.filter((agent) => isIn(group, agent));
  const alone = agents.length === 1 ? agents[0] : undefined;
  const opened = agents.find((agent) => agent.id === openId);
  const isTired = (agent: Agent): boolean => {
    const provider = providers.find(({ id }) => id === brandOf(conversation, agent));
    const mood = provider ? moodOf(provider) : null;
    return mood === 'tired' || mood === 'exhausted';
  };
  const isResting = agents.every(({ status }) => status === 'done' || status === 'idle');

  const nobody = wanted.length === 0 && <p className="nobody">{t('noAgentHere')}</p>;
  const shown = opened ?? (view === 'timeline' ? undefined : alone);
  const content = shown ? (
    <CloseUp
      key={shown.id}
      conversation={conversation}
      agent={shown}
      isTired={isTired(shown)}
      send={send}
      onTalkTo={onTalkTo}
      onMove={
        alone
          ? undefined
          : (step) =>
              setOpenId(agents.at((agents.indexOf(shown) + step) % agents.length)?.id ?? null)
      }
      onClose={opened && !(alone && view === 'room') ? () => setOpenId(null) : undefined}
    />
  ) : view === 'timeline' ? (
    <Timeline conversation={conversation} onOpen={setOpenId} />
  ) : view === 'screens' ? (
    <Wall count={wanted.length}>
      {nobody}
      {wanted.map((agent) => (
        <ScreenCard
          key={agent.id}
          conversation={conversation}
          agent={agent}
          onOpen={() => setOpenId(agent.id)}
        />
      ))}
    </Wall>
  ) : (
    // On a small screen, the place to write is not beside the desks.
    <Room count={wanted.length} hasFree={group === 'all' && !isCompact}>
      {nobody}
      {wanted.map((agent) => (
        <Desk
          key={agent.id}
          conversation={conversation}
          agent={agent}
          isTired={isTired(agent)}
          onOpen={() => setOpenId(agent.id)}
        />
      ))}
      {isResting && <span className="walk" dangerouslySetInnerHTML={{ __html: drawCat(cast) }} />}
    </Room>
  );

  const views: View[] = [
    'room',
    ...(alone ? [] : (['screens'] as const)),
    ...(expert ? (['timeline'] as const) : []),
  ];
  const LABEL = { room: 'workshop', screens: 'allScreens', timeline: 'timeline' } as const;
  return (
    <div
      className="workshop"
      ref={room}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || openId === null) return;
        event.stopPropagation();
        setOpenId(null);
      }}
    >
      {views.length > 1 && !(isCompact && opened) && (
        <header>
          <h2 title={conversation.title}>{conversation.title}</h2>
          {/* With a few agents, everybody is already in sight. */}
          {!shown && view !== 'timeline' && (agents.length > MANY || group !== 'all') && (
            <select
              aria-label={t('showAgents')}
              value={group}
              onChange={({ target }) =>
                setGroup(GROUPS.find((one) => one === target.value) ?? 'all')
              }
            >
              {GROUPS.map((one) => (
                <option key={one} value={one}>
                  {t(GROUP_LABEL[one])} ({agents.filter((agent) => isIn(one, agent)).length})
                </option>
              ))}
            </select>
          )}
          <div className="segments">
            {views.map((one) => (
              <button
                key={one}
                type="button"
                aria-pressed={view === one && opened === undefined}
                onClick={() => {
                  setView(one);
                  setOpenId(null);
                }}
              >
                {t(LABEL[one])}
              </button>
            ))}
          </div>
        </header>
      )}
      <div className="view">{content}</div>
    </div>
  );
}
