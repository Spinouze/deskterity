import type { Activity, Agent, Conversation, Line } from '../shared/protocol.ts';
import { MediaView } from './MediaView.tsx';
import { TASK } from './i18n.ts';
import { describe, faceOfAgent, sayOf } from './model.ts';
import { SmallApp, SmallPage } from './PagePreview.tsx';
import { useOnPhone } from './phone.ts';
import { usePreferences } from './preferences.tsx';
import { placesOf } from './search.ts';
import { SearchMap } from './SearchMap.tsx';
import { RichText } from './RichText.tsx';

export function Lines({ activity }: { activity: Activity }) {
  if (activity.kind === 'text') {
    return (
      <div className="said">
        <RichText text={activity.lines.map(({ text }) => text).join('\n')} />
      </div>
    );
  }
  const isFile = activity.kind === 'write' || activity.kind === 'edit';
  // Until it answers, the command itself is all there is to see.
  const isWaiting =
    activity.kind === 'run' && activity.lines.length === 0 && activity.state === 'running';
  const lines: Line[] = isWaiting
    ? activity.title.split('\n').map((text) => ({ mark: ' ', text }))
    : activity.lines;
  return (
    <ol className={isFile ? 'lines numbered' : 'lines'}>
      {lines.map((line, index) => (
        <li
          key={index}
          className={line.mark === '+' ? 'added' : line.mark === '-' ? 'removed' : undefined}
        >
          {line.text || ' '}
        </li>
      ))}
    </ol>
  );
}

const isFile = ({ kind }: Activity): boolean => kind === 'write' || kind === 'edit';

/** The last action, or the last thing made once the work is over. */
export function shownActivity({ activities, status }: Agent): Activity | undefined {
  activities = activities.filter(({ kind }) => kind !== 'think');
  if (status === 'working' || status === 'waiting') {
    const last = activities.at(-1);
    // What was just made stays in view while the agent writes about it.
    const before = activities.at(-2);
    return last?.kind === 'text' && before?.media ? before : last;
  }
  return (
    activities.findLast((one) => isFile(one) || (one.media && one.kind !== 'read')) ??
    activities.findLast(({ kind }) => kind !== 'text') ??
    activities.at(-1)
  );
}

/** The board of the lead: who does what right now. */
function Board({ helpers, conversation }: { helpers: Agent[]; conversation: Conversation }) {
  const { expert, language, t } = usePreferences();
  return (
    <div className="screen board">
      <b>{t('lead')}</b>
      <ul>
        {helpers.map((helper) => {
          const { name, color } = faceOfAgent(conversation, helper);
          return (
            <li key={helper.id} data-status={helper.status} style={{ '--c': color }}>
              <b>{name}</b>
              <span>{helper.job ? TASK[helper.job][language] : helper.task}</span>
              <span>{sayOf(helper, language, expert)}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

interface ScreenProps {
  conversation: Conversation;
  agent: Agent;
  isSmall?: boolean;
}

/** The screen of an agent: always its real work. */
export function Screen({ conversation, agent, isSmall = false }: ScreenProps) {
  const { expert, language, t } = usePreferences();
  const activity = shownActivity(agent);
  const helpers = conversation.agents.filter(({ parentId }) => parentId === agent.id);
  if (helpers.length > 0 && (!activity || activity.kind === 'agent')) {
    return <Board helpers={helpers} conversation={conversation} />;
  }
  // The pages of the agents only open on the computer.
  const { app, preview } = useOnPhone() ? {} : conversation;
  if (
    isSmall &&
    app?.status === 'running' &&
    app.agentId === agent.id &&
    agent.status !== 'waiting'
  ) {
    return (
      <div className="screen">
        <SmallApp app={app} />
      </div>
    );
  }
  if (isSmall && preview?.agentId === agent.id && agent.status !== 'waiting') {
    return (
      <div className="screen">
        <SmallPage preview={preview} />
      </div>
    );
  }
  if (!activity) return <div className="screen empty">{t('nothingYet')}</div>;
  const { media } = activity;
  const places = placesOf(activity, conversation.folder);
  const isEmpty =
    !media &&
    activity.kind !== 'load' &&
    activity.lines.length === 0 &&
    activity.state !== 'running';
  return (
    <div className={`screen ${activity.kind}`} data-state={activity.state}>
      <div className="screen-title">{describe(activity, language, expert)}</div>
      {media && <MediaView media={media} isSmall={isSmall} isMain />}
      {isEmpty && <p className="hint">{t('noOutput')}</p>}
      {places.length > 0 && <SearchMap words={activity.title} places={places} isSmall={isSmall} />}
      {!(isSmall && (media || places.length > 0)) && <Lines activity={activity} />}
      {activity.state === 'running' && <span className="cursor" />}
    </div>
  );
}

export function Journal({ agent }: { agent: Agent }) {
  const { expert, language, t } = usePreferences();
  if (agent.activities.length === 0) return <div className="screen empty">{t('nothingYet')}</div>;
  return (
    <div className="screen journal">
      {agent.activities.toReversed().map((activity) => (
        <details key={activity.id} data-state={activity.state}>
          <summary>
            <time>{new Date(activity.at).toLocaleTimeString(language)}</time>
            <span>{describe(activity, language, expert)}</span>
          </summary>
          {activity.media && <MediaView media={activity.media} />}
          <Lines activity={activity} />
        </details>
      ))}
    </div>
  );
}
