import { useState, type SyntheticEvent } from 'react';
import type { Activity, Conversation } from '../shared/protocol.ts';
import type { Deed } from './deeds.ts';
import { useEnlarged } from './Enlarged.tsx';
import { activitiesOf, keyOf, sumUp, type Work } from './flow.ts';
import { Icon } from './Icon.tsx';
import { MediaView } from './MediaView.tsx';
import { describe, faceOfAgent } from './model.ts';
import { usePreferences } from './preferences.tsx';
import { RichText } from './RichText.tsx';
import { Lines } from './Screen.tsx';

/** While the work goes on, the last lines stay in sight. */
const LATEST = 3;

/** What the person opened. A line changes its place while the work goes on: it must stay open. */
const opened = new Set<string>();

function useOpen(id: string): [boolean, (event: SyntheticEvent<HTMLDetailsElement>) => void] {
  const [, setCount] = useState(0);
  return [
    opened.has(id),
    ({ currentTarget, target }) => {
      // The event of a line inside also comes here.
      if (target !== currentTarget || currentTarget.open === opened.has(id)) return;
      if (currentTarget.open) opened.add(id);
      else opened.delete(id);
      setCount((count) => count + 1);
    },
  ];
}

const idOf = (deed: Deed): string => {
  if (deed.kind === 'words') return deed.message.id;
  const [first] = deed.activities;
  return first ? keyOf(deed.agent, first) : '';
};

function ActivityDetails({ activity }: { activity: Activity }) {
  const { expert, language } = usePreferences();
  const { kind, title, lines, media } = activity;
  const isTold = describe(activity, language, expert).includes(title);
  return (
    <div className="deed-details" data-kind={kind}>
      {!isTold && <pre>{title}</pre>}
      {media && <MediaView media={media} isSmall />}
      {lines.length > 0 && <Lines activity={activity} />}
    </div>
  );
}

function DeedRow({ deed, conversation }: { deed: Deed; conversation: Conversation }) {
  const { expert, language, t } = usePreferences();
  const [isOpen, onToggle] = useOpen(idOf(deed));
  if (deed.kind === 'words') {
    return (
      <li className="deed-words">
        <RichText text={deed.message.text} />
      </li>
    );
  }
  const { agent, activities } = deed;
  const [first] = activities;
  if (!first) return null;
  const { name, color } = faceOfAgent(conversation, agent);
  const hasMore = activities.some(({ kind, lines }) => lines.length > 0 || kind === 'run');
  const line = (
    <>
      <i style={{ background: color }} title={name} />
      <span>
        {describe(first, language, expert)}
        {activities.length > 1 && ` (${activities.length})`}
      </span>
      {first.state === 'error' && <em>{t('deedFailed')}</em>}
    </>
  );
  return (
    <li>
      {hasMore ? (
        <details open={isOpen} onToggle={onToggle}>
          <summary>{line}</summary>
          {activities.map((activity) => (
            <ActivityDetails key={keyOf(agent, activity)} activity={activity} />
          ))}
        </details>
      ) : (
        <p>{line}</p>
      )}
    </li>
  );
}

/** What the agent thinks or is about to do. A long thought is cut: one click shows it all. */
export function Thought({ activity }: { activity: Activity }) {
  const id = `thought/${activity.id}`;
  const [isOpen, setIsOpen] = useState(opened.has(id));
  const text = activity.lines
    .map((line) => line.text)
    .join('\n')
    .replaceAll('**', '')
    .trim();
  if (text === '') return null;
  return (
    <button
      type="button"
      className="thought"
      aria-expanded={isOpen}
      onClick={() => {
        if (isOpen) opened.delete(id);
        else opened.add(id);
        setIsOpen(!isOpen);
      }}
    >
      <Icon name="think" />
      <span>{text}</span>
    </button>
  );
}

/** The pictures that the agent looked at, small, where it looked at them. */
function Glimpses({ files }: { files: string[] }) {
  const { t } = usePreferences();
  const pictures = files.map((file) => ({ src: `/media/${file}`, name: t('enlarge') }));
  const [enlarge, enlarged] = useEnlarged(pictures);
  return (
    <div className="glimpses">
      {pictures.map(({ src }) => (
        <button
          key={src}
          type="button"
          className="enlarge"
          title={t('enlarge')}
          onClick={() => enlarge(src)}
        >
          {/* A picture that was thrown away since leaves no hole. */}
          <img
            src={src}
            alt=""
            onError={({ currentTarget }) => {
              if (currentTarget.parentElement) currentTarget.parentElement.hidden = true;
            }}
          />
        </button>
      ))}
      {enlarged}
    </div>
  );
}

interface Props {
  conversation: Conversation;
  work: Work;
  /** It still goes on: its last lines stay in sight. */
  isLive: boolean;
}

/** What was done between two sentences: one line to open, then the pictures. */
export function Deeds({ conversation, work: { id, deeds, pictures }, isLive }: Props) {
  const { language, isCompact, t } = usePreferences();
  const [isOpen, onToggle] = useOpen(`work/${id}`);
  // On a small screen, the last words of the agent, below, tell enough of where it is.
  const latest = isLive && !isCompact ? deeds.slice(-LATEST) : [];
  const before = deeds.slice(0, deeds.length - latest.length);
  const label = sumUp(activitiesOf(before), language);
  const faces = new Map(
    before.flatMap((deed) => {
      if (deed.kind !== 'actions') return [];
      const { name, color } = faceOfAgent(conversation, deed.agent);
      return [[name, color] as const];
    }),
  );
  const rows = (list: Deed[]) => (
    <ul>
      {list.map((deed) => (
        <DeedRow key={idOf(deed)} deed={deed} conversation={conversation} />
      ))}
    </ul>
  );
  const isPlain = before.length === 1;
  return (
    <div className="deeds">
      {label !== '' &&
        (isPlain ? (
          rows(before)
        ) : (
          <details
            // A line that was opened stays open when it joins the others.
            open={isOpen || before.some((deed) => opened.has(idOf(deed)))}
            onToggle={onToggle}
          >
            <summary>
              {[...faces].map(([name, color]) => (
                <i key={name} style={{ background: color }} title={name} />
              ))}
              <span>{latest.length > 0 ? `${t('before')} ${label}` : label}</span>
            </summary>
            {rows(before)}
          </details>
        ))}
      {latest.length > 0 && rows(latest)}
      {pictures.length > 0 && <Glimpses files={pictures} />}
    </div>
  );
}
