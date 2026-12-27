import { useEffect, useRef, useState } from 'react';
import {
  brandOfRef,
  candidatesFor,
  fromRef,
  isAi,
  isReady,
  seatFor,
  strengthOf,
  TASKS,
  toRef,
  type Config,
  type Means,
  type Task,
  type TeamPlan,
} from '../shared/config.ts';
import { levelsOf, type Advice, type ClientMessage } from '../shared/protocol.ts';
import { isMedia } from '../shared/services.ts';
import { Bubble } from './Bubble.tsx';
import { EffortSelect, ModelSelect } from './ConfigEditor.tsx';
import { Drawing } from './Drawing.tsx';
import { MAKER_ABOUT, STRENGTH, TASK, TASK_HELP } from './i18n.ts';
import { ableFor, MakerOptions, MakerState } from './MakerSelect.tsx';
import { usePreferences } from './preferences.tsx';
import { faceOfRef, roleOfSeat, seedOfSeat, type Seat } from './team.ts';

type Send = (message: ClientMessage) => void;
export type AdviceState = Advice | 'working' | 'failed' | null;

interface Ask {
  /** The AI that chooses. */
  by: string;
  text: string;
  /** The lead of a conversation that already began. */
  lead?: string;
}

/** One question to an AI: who should do what. An answer to a former question is ignored. */
export function useAdvice(advice: AdviceState, send: Send, onAdvice: (advice: Advice) => void) {
  const { language } = usePreferences();
  const [state, setState] = useState<'none' | 'working' | 'failed'>('none');
  const seen = useRef(advice);
  useEffect(() => {
    if (advice === seen.current) return;
    seen.current = advice;
    if (state !== 'working' || advice === null || advice === 'working') return;
    if (advice === 'failed') return setState('failed');
    setState('none');
    onAdvice(advice);
  }, [advice, state, onAdvice]);
  const isWorking = useRef(false);
  isWorking.current = state === 'working';
  useEffect(
    () => () => {
      if (isWorking.current) send({ type: 'advise', ask: null });
    },
    [send],
  );
  return {
    state,
    ask: ({ by, text, lead }: Ask): void => {
      const { provider, model } = fromRef(by);
      setState('working');
      send({
        type: 'advise',
        ask: { provider, model, text, language, ...(lead === undefined ? {} : { lead }) },
      });
    },
    cancel: (): void => {
      if (state === 'working') send({ type: 'advise', ask: null });
      setState('none');
    },
  };
}

export interface TeamProps extends Means {
  team: TeamPlan;
  config: Config;
  /** Why an AI proposed each one. */
  reasons: Advice['reasons'];
  send: Send;
  onChange: (team: TeamPlan) => void;
}

interface RoomProps extends TeamProps {
  /** What the lead does itself. */
  own?: Task[];
  /** Needed, but nobody here can do it yet. */
  missing?: Task[];
}

interface ChoiceProps extends RoomProps {
  seat: Seat;
  near: Element;
  onPick: (ref: string) => void;
  onRemove: () => void;
  onClose: () => void;
}

/** Who sits at this desk: the best of each brand first, then every model. */
function SeatChoice(props: ChoiceProps) {
  const { seat, near, team, providers, tools, direct, send } = props;
  const { onPick, onRemove, onClose } = props;
  const { language, t } = usePreferences();
  const value = team[seat];
  const means = { providers, tools, direct };
  const isLead = seat === 'lead';
  const label = isLead ? t('lead') : TASK[seat][language];
  const choice = value !== undefined && isAi(value) ? fromRef(value) : null;
  const plain = choice ? toRef({ provider: choice.provider, model: choice.model }) : value;
  const proposed = candidatesFor(seat, means);
  const about = (ref: string): string => {
    if (!isAi(ref)) return (MAKER_ABOUT[ref] ?? MAKER_ABOUT.tool)?.[language] ?? '';
    const { provider, model } = fromRef(ref);
    if (provider === 'local') return STRENGTH.free[language];
    if (!isLead && isMedia(seat)) return STRENGTH.maker[language];
    return STRENGTH[strengthOf(provider, model) ?? 'usual'][language];
  };
  const levels = choice
    ? levelsOf(providers.find(({ id }) => id === choice.provider)?.models ?? [], choice.model)
    : [];
  return (
    <Bubble near={near} label={label} className="seat-choice" onClose={onClose}>
      <h3>{label}</h3>
      <p className="hint">{isLead ? t('leadHelp') : TASK_HELP[seat][language]}</p>
      <div className="proposed">
        {proposed.map((ref, index) => {
          const { name, color } = faceOfRef(ref, providers);
          return (
            <button
              key={ref}
              type="button"
              aria-pressed={ref === plain}
              data-first={index === 0 || undefined}
              onClick={() => {
                onPick(ref);
                if (isReady(ref, means)) onClose();
              }}
            >
              <i style={{ background: color }} />
              <b>{name}</b>
              <small>{about(ref)}</small>
            </button>
          );
        })}
      </div>
      <label>
        {t('allModels')}
        <ModelSelect
          providers={ableFor(seat, providers)}
          value={plain}
          isOptional={value === undefined}
          empty={t('seatChoose')}
          onChange={(ref) => ref !== undefined && onPick(ref)}
        >
          {!isLead && <MakerOptions task={seat} value={value} tools={tools} />}
        </ModelSelect>
      </label>
      {choice && (
        <label>
          {t('effort')}
          <EffortSelect
            value={choice.effort ?? 'auto'}
            levels={levels}
            onChange={(effort) => {
              const { provider, model } = choice;
              onPick(toRef({ provider, model, ...(effort === 'auto' ? {} : { effort }) }));
            }}
          />
        </label>
      )}
      {value === undefined && <p className="hint">{t('seatEmpty')}</p>}
      {value !== undefined && !choice && (
        <MakerState value={value} tools={tools} direct={direct} send={send} />
      )}
      {!isLead && (
        <button type="button" className="button" onClick={onRemove}>
          {t('seatRemove')}
        </button>
      )}
    </Bubble>
  );
}

/** Each role at its desk, before the work begins. A click changes who sits there. */
export function TeamRoom(props: RoomProps) {
  const { team, config, reasons, providers, tools, direct, onChange } = props;
  const { own = [], missing = [] } = props;
  const { language, t } = usePreferences();
  // Added, but still without anybody.
  const [added, setAdded] = useState<Task[]>([]);
  const empty = [...added, ...missing];
  const [open, setOpen] = useState<{ seat: Seat | 'add'; near: Element } | null>(null);
  const means = { providers, tools, direct };
  const change = (seat: Seat, ref: string | undefined): void => {
    const { [seat]: _, ...others } = team;
    onChange({ ...others, ...(ref === undefined ? {} : { [seat]: ref }) } as TeamPlan);
    setAdded(empty.filter((one) => one !== seat));
  };
  const isHere = (task: Task): boolean => team[task] !== undefined || empty.includes(task);
  const free = TASKS.filter((task) => !isHere(task));
  const seats: Seat[] = ['lead', ...TASKS.filter(isHere)];
  const add = (task: Task): void => {
    const ref = seatFor(task, config, means);
    if (ref === undefined) setAdded([...added, task]);
    else change(task, ref);
    setOpen(null);
  };
  const leadBrand = fromRef(team.lead).provider;
  const isTeam = seats.length > 1;
  // Alone, an AI is known by its work.
  const [first = 'plan', ...rest] = own;
  const leadLabel = isTeam || own.length === 0 ? t('lead') : TASK[first][language];
  const leadWork = isTeam ? own : rest;

  return (
    <div className="room crew" style={{ '--desks': seats.length + (free.length > 0 ? 1 : 0) }}>
      {seats.map((seat) => {
        const ref = team[seat];
        const face = ref === undefined ? null : faceOfRef(ref, providers);
        const canWork = ref !== undefined && isReady(ref, means);
        const label = seat === 'lead' ? leadLabel : TASK[seat][language];
        const about = face && !canWork ? t('seatWaits') : reasons[seat];
        return (
          <button
            key={seat}
            type="button"
            className={face ? 'desk' : 'desk free'}
            style={{ '--c': face?.color ?? 'var(--edge)' }}
            aria-haspopup="dialog"
            title={seat === 'lead' ? t('leadHelp') : TASK_HELP[seat][language]}
            onClick={({ currentTarget }) => setOpen({ seat, near: currentTarget })}
          >
            <span className="scene">
              {ref !== undefined && (
                <Drawing
                  seed={seedOfSeat(brandOfRef(ref) ?? leadBrand, seat)}
                  role={roleOfSeat(seat)}
                  pose={canWork ? 'done' : 'idle'}
                />
              )}
              <span className="monitor">
                <b>{label}</b>
                {seat === 'lead' &&
                  leadWork.map((task) => <i key={task}>{TASK[task][language]}</i>)}
              </span>
            </span>
            <span className="who">
              <b>{face?.name ?? '?'}</b>
              <u>{t(face ? 'seatChange' : 'seatChoose')}</u>
              {about && <small>{about}</small>}
            </span>
          </button>
        );
      })}
      {free.length > 0 && (
        <button
          type="button"
          className="desk free"
          aria-haspopup="dialog"
          onClick={({ currentTarget }) => setOpen({ seat: 'add', near: currentTarget })}
        >
          <span className="scene">
            <span className="plus">+</span>
          </span>
          <span className="who">
            <span>{t('seatAdd')}</span>
          </span>
        </button>
      )}
      {open?.seat === 'add' ? (
        <Bubble
          near={open.near}
          label={t('seatAdd')}
          className="seat-choice roles"
          onClose={() => setOpen(null)}
        >
          <h3>{t('seatAdd')}</h3>
          <div className="proposed">
            {free.map((task, index) => (
              <button
                key={task}
                type="button"
                data-first={index === 0 || undefined}
                onClick={() => add(task)}
              >
                <b>{TASK[task][language]}</b>
                <small>{TASK_HELP[task][language]}</small>
              </button>
            ))}
          </div>
        </Bubble>
      ) : (
        open && (
          <SeatChoice
            key={open.seat}
            {...props}
            seat={open.seat}
            near={open.near}
            onPick={(ref) => change(open.seat as Seat, ref)}
            onRemove={() => {
              change(open.seat as Seat, undefined);
              setOpen(null);
            }}
            onClose={() => setOpen(null)}
          />
        )
      )}
    </div>
  );
}
