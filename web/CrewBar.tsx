import type { Agent, Conversation } from '../shared/protocol.ts';
import { Face } from './Face.tsx';
import { Icon } from './Icon.tsx';
import { brandOf, faceOfAgent, poseOf, sayOf } from './model.ts';
import { usePreferences } from './preferences.tsx';

/** More heads than this say nothing more. */
const HEADS = 4;

/** The one who waits for the person, then the one who works for the others, then the lead. */
const mostTelling = (agents: Agent[]): Agent | undefined =>
  agents.find(({ status }) => status === 'waiting') ??
  agents.findLast(({ status }) => status === 'working') ??
  agents[0];

interface Props {
  conversation: Conversation;
  /** The workshop takes the place of the discussion. */
  isOpen: boolean;
  onToggle: () => void;
}

/** On a small screen: who is there and what goes on, in one line. The workshop is behind it. */
export function CrewBar({ conversation, isOpen, onToggle }: Props) {
  const { expert, language, t } = usePreferences();
  const { agents, pending } = conversation;
  const agent = mostTelling(agents);
  if (!agent) return null;
  if (isOpen) {
    return (
      <button type="button" className="crew-bar" onClick={onToggle}>
        <Icon name="left" />
        <b>{t('discussion')}</b>
        {pending.length > 0 && <span className="badge">{pending.length}</span>}
      </button>
    );
  }
  const heads = [agent, ...agents.filter((one) => one !== agent)].slice(0, HEADS);
  return (
    <button type="button" className="crew-bar" title={t('seeWorkshop')} onClick={onToggle}>
      <span className="heads">
        {heads.map((one) => (
          <Face
            key={one.id}
            brand={brandOf(conversation, one)}
            seat={one.parentId === null ? 'lead' : (one.job ?? 'code')}
            pose={poseOf(one)}
            color={faceOfAgent(conversation, one).color}
          />
        ))}
      </span>
      <span className="telling" data-status={agent.status}>
        <b>{faceOfAgent(conversation, agent).name}</b>
        <span>{sayOf(agent, language, expert)}</span>
      </span>
      <span className="go">{t('workshop')}</span>
      <Icon name="right" />
    </button>
  );
}
