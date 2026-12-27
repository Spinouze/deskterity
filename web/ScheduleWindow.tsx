import { useRef, useState, type FormEvent } from 'react';
import type { Approvals } from '../shared/protocol.ts';
import { nextOf, type When } from '../shared/schedule.ts';
import { ApprovalsSelect } from './ConfigEditor.tsx';
import { usePreferences } from './preferences.tsx';
import { ScheduledHelp } from './Startup.tsx';
import { dayName, formatMoment, momentOf, WEEK, whenOf, type Moment, type Rhythm } from './when.ts';
import { Window } from './Window.tsx';

export interface Planned {
  when: When;
  approvals: Approvals;
  text: string;
}

interface Props {
  /** The words are only there to change what is already planned. */
  planned: { when?: When; approvals: Approvals; text?: string };
  onSave: (planned: Planned) => void;
  onClose: () => void;
}

const RHYTHMS = {
  once: 'whenOnce',
  daily: 'whenDaily',
  days: 'whenDays',
  hours: 'whenHours',
} as const;

/** When a request leaves by itself. */
export function ScheduleWindow({ planned, onSave, onClose }: Props) {
  const { language, t } = usePreferences();
  const ref = useRef<HTMLDialogElement>(null);
  const [moment, setMoment] = useState(() => momentOf(planned.when, Date.now()));
  const [approvals, setApprovals] = useState(planned.approvals);
  const [text, setText] = useState(planned.text ?? '');
  const isNew = planned.text === undefined;
  const change = (changes: Partial<Moment>): void => setMoment({ ...moment, ...changes });
  const { kind, date, time, days, every } = moment;

  const now = Date.now();
  const when = whenOf(moment);
  const next = when && nextOf(when, now);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (when && next !== null) onSave({ when, approvals, text: text.trim() });
  };

  return (
    <Window ref={ref} title={t(isNew ? 'schedule' : 'scheduledChange')} onClose={onClose}>
      <form className="when" onSubmit={submit}>
        {!isNew && (
          <textarea
            rows={4}
            aria-label={t('scheduledWords')}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        )}
        <div className="segments" role="group" aria-label={t('schedule')}>
          {(Object.keys(RHYTHMS) as Rhythm[]).map((one) => (
            <button
              key={one}
              type="button"
              aria-pressed={one === kind}
              onClick={() => change({ kind: one })}
            >
              {t(RHYTHMS[one])}
            </button>
          ))}
        </div>
        {kind === 'once' && (
          <label>
            {t('day')}
            <input
              type="date"
              required
              value={date}
              onChange={(event) => change({ date: event.target.value })}
            />
          </label>
        )}
        {kind === 'days' && (
          <div className="days" role="group" aria-label={t('whenDays')}>
            {WEEK.map((day) => (
              <button
                key={day}
                type="button"
                className="button"
                aria-pressed={days.includes(day)}
                aria-label={dayName(day, language, 'long')}
                onClick={() =>
                  change({
                    days: days.includes(day) ? days.filter((one) => one !== day) : [...days, day],
                  })
                }
              >
                {dayName(day, language, 'short')}
              </button>
            ))}
          </div>
        )}
        {kind === 'hours' ? (
          <label>
            {t('hoursBetween')}
            <input
              type="number"
              min={1}
              max={168}
              required
              value={every}
              onChange={(event) => change({ every: event.target.value })}
            />
          </label>
        ) : (
          <label>
            {t('hour')}
            <input
              type="time"
              required
              value={time}
              onChange={(event) => change({ time: event.target.value })}
            />
          </label>
        )}
        <label>
          {t('approvals')}
          <ApprovalsSelect value={approvals} onChange={setApprovals} />
        </label>
        {approvals === 'ask' && <p className="hint">{t('scheduledAsk')}</p>}
        <p className="next-time" role="status">
          {next !== null ? (
            <>
              {t('nextTime')} <b>{formatMoment(next, now, language)}</b>
            </>
          ) : (
            t(when ? 'timeIsOver' : 'timeIsMissing')
          )}
        </p>
        <ScheduledHelp />
        <div className="actions">
          <button type="button" className="button" onClick={() => ref.current?.close()}>
            {t('cancel')}
          </button>
          <button
            className="button primary"
            disabled={next === null || (!isNew && text.trim() === '')}
          >
            {t(isNew ? 'schedule' : 'save')}
          </button>
        </div>
      </form>
    </Window>
  );
}
