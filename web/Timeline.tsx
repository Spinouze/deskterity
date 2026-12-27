import type { Conversation } from '../shared/protocol.ts';
import { brandOf, describe, modelColor, modelName, workOf } from './model.ts';
import { usePreferences } from './preferences.tsx';

/** When each agent worked, from the real start and end of each action. */
export function Timeline({
  conversation,
  onOpen,
}: {
  conversation: Conversation;
  onOpen: (agentId: string) => void;
}) {
  const { expert, language, t } = usePreferences();
  const now = Date.now();
  const rows = conversation.agents.map((agent) => ({ agent, work: workOf(agent, now) }));
  const times = rows.flatMap(({ work }) => work.flatMap(({ from, to }) => [from, to]));
  if (times.length === 0) return <p className="hint timeline">{t('nothingYet')}</p>;
  const start = Math.min(...times);
  const length = Math.max(Math.max(...times) - start, 1000);
  const place = (time: number): string => `${((time - start) / length) * 100}%`;
  const hour = (time: number): string => new Date(time).toLocaleTimeString(language);

  return (
    <div className="timeline">
      {rows.map(({ agent, work }) => {
        const brand = brandOf(conversation, agent);
        const [first] = work;
        const last = work.at(-1);
        return (
          <button key={agent.id} onClick={() => onOpen(agent.id)}>
            <b>{modelName(brand, agent.model)}</b>
            <span className="track" style={{ '--c': modelColor(brand, agent.model) }}>
              {first && last && (
                <i
                  className="presence"
                  style={{ left: place(first.from), right: `calc(100% - ${place(last.to)})` }}
                />
              )}
              {work.map(({ activity, from, to }, index) => (
                <i
                  key={index}
                  data-state={activity.state}
                  title={`${hour(from)}\n${describe(activity, language, expert)}`}
                  style={{ left: place(from), width: `${((to - from) / length) * 100}%` }}
                />
              ))}
            </span>
          </button>
        );
      })}
      <div className="hours">
        <span>{hour(start)}</span>
        <span>{hour(start + length)}</span>
      </div>
      <p className="hint">{t('timelineHelp')}</p>
    </div>
  );
}
