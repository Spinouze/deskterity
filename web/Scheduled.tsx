import { useRef, useState } from 'react';
import type { Conversation, Project, Scheduled as Plan } from '../shared/protocol.ts';
import { nextOf } from '../shared/schedule.ts';
import { ERROR, PROVIDER } from './i18n.ts';
import { Icon } from './Icon.tsx';
import { isActive } from './model.ts';
import { usePreferences } from './preferences.tsx';
import { ScheduleWindow } from './ScheduleWindow.tsx';
import type { SendMessage } from './server.ts';
import { ScheduledHelp, StartupSwitch } from './Startup.tsx';
import { useSure } from './Sure.tsx';
import { describeWhen, formatMoment } from './when.ts';
import { Window } from './Window.tsx';

interface Props {
  scheduled: Plan[];
  conversations: Conversation[];
  projects: Project[];
  send: SendMessage;
  onOpen: (id: string) => void;
  onClose: () => void;
}

interface RowProps extends Pick<Props, 'conversations' | 'projects' | 'send' | 'onOpen'> {
  plan: Plan;
  onChange: () => void;
  onRemove: () => void;
}

function Row({ plan, conversations, projects, send, onOpen, onChange, onRemove }: RowProps) {
  const { language, t } = usePreferences();
  const { id, request, when, next, last, missed } = plan;
  const { project, provider, team = [], text } = request;
  const now = Date.now();
  const place = 'folder' in project ? projects.find((one) => one.folder === project.folder) : null;
  const names = new Set(
    [provider, ...team.map((one) => one.provider)].map((one) => PROVIDER[one].name),
  );
  const facts = [
    describeWhen(when, now, language),
    place?.name ?? ('name' in project && project.name),
    [...names].join(', '),
  ];
  const answer = conversations.find((one) => one.id === last?.conversationId);
  // A pause can only end when there is a moment to come.
  const isOver = next === null && nextOf(when, now) === null;
  const state = !isOver ? 'scheduledPaused' : last ? 'scheduledOver' : 'timeIsOver';
  return (
    <li>
      <div className="what">
        <b>{text.split('\n', 1)[0]}</b>
        <small>{facts.filter(Boolean).join(', ')}</small>
        {next === null ? (
          <small>{t(state)}</small>
        ) : (
          when.kind !== 'once' && (
            <small>
              {t('nextTime')} {formatMoment(next, now, language)}
            </small>
          )
        )}
        {last && !last.problem && !isOver && (
          <small>
            {t('lastTime')} {formatMoment(last.at, now, language)}
          </small>
        )}
        {missed !== undefined && (
          <p className="problem">
            {t('scheduledMissed').replace('{when}', formatMoment(missed, now, language))}
          </p>
        )}
        {last?.problem && (
          <p className="problem">
            {t('scheduledFailed').replace('{when}', formatMoment(last.at, now, language))}{' '}
            {last.problem === 'agent-busy' ? t('formerNotOver') : ERROR[last.problem][language]}
          </p>
        )}
        <div className="acts">
          {answer && (
            <button type="button" className="quiet" onClick={() => onOpen(answer.id)}>
              <Icon name="right" />
              {t('seeAnswer')}
            </button>
          )}
          <button
            type="button"
            className="quiet"
            disabled={answer !== undefined && isActive(answer)}
            onClick={() => send({ type: 'run-scheduled', id })}
          >
            <Icon name="send" />
            {t('runNow')}
          </button>
          <button type="button" className="quiet" onClick={onChange}>
            <Icon name="manage" />
            {t('edit')}
          </button>
          <button type="button" className="quiet" onClick={onRemove}>
            <Icon name="bin" />
            {t('delete')}
          </button>
        </div>
      </div>
      {!isOver && (
        <label className="check" title={t(next === null ? 'scheduledPaused' : 'scheduledOn')}>
          <input
            type="checkbox"
            aria-label={t('scheduledOn')}
            checked={next !== null}
            onChange={(event) => send({ type: 'reschedule', id, isOn: event.target.checked })}
          />
        </label>
      )}
    </li>
  );
}

/** The requests that leave by themselves, and what they gave. */
export function Scheduled({ scheduled, onClose, ...props }: Props) {
  const { t } = usePreferences();
  const ref = useRef<HTMLDialogElement>(null);
  const [changed, setChanged] = useState<string | null>(null);
  const { ask, sure } = useSure();
  const { send, onOpen } = props;
  const plan = scheduled.find(({ id }) => id === changed);
  return (
    <Window ref={ref} title={t('scheduled')} onClose={onClose}>
      {scheduled.length === 0 ? <p className="hint">{t('noScheduled')}</p> : <ScheduledHelp />}
      <StartupSwitch send={send} />
      <ul className="scheduled">
        {scheduled.map((one) => (
          <Row
            key={one.id}
            {...props}
            plan={one}
            onOpen={(id) => {
              onOpen(id);
              ref.current?.close();
            }}
            onChange={() => setChanged(one.id)}
            onRemove={() =>
              ask({
                text: t('unscheduleSure'),
                yes: t('delete'),
                onYes: () => send({ type: 'unschedule', id: one.id }),
              })
            }
          />
        ))}
      </ul>
      {sure}
      {plan && (
        <ScheduleWindow
          planned={{ when: plan.when, approvals: plan.request.approvals, text: plan.request.text }}
          onSave={({ when, approvals, text }) => {
            // The hours would count from now again. After a pause, it leaves at the time that is shown.
            const isSame = plan.next !== null && JSON.stringify(when) === JSON.stringify(plan.when);
            send({
              type: 'reschedule',
              id: plan.id,
              approvals,
              text,
              ...(isSame ? {} : { when }),
            });
            setChanged(null);
          }}
          onClose={() => setChanged(null)}
        />
      )}
    </Window>
  );
}
