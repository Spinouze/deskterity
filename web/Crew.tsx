import { isAi, fromRef, talentsOf, type Config, type Means } from '../shared/config.ts';
import type { ProviderId, ProviderInfo } from '../shared/protocol.ts';
import { Drawing } from './Drawing.tsx';
import { Face } from './Face.tsx';
import { PROVIDER, TASK } from './i18n.ts';
import { modelColor, moodOf } from './model.ts';
import { usePreferences } from './preferences.tsx';
import { faceOfRef, seedOfSeat, type Seat } from './team.ts';

const MAX_TALENTS = 3;

interface CrewProps extends Means {
  config: Config;
  /** The one that works alone, when a single one is wanted. */
  chosen: ProviderId | null;
  /** The one that chooses the team now. */
  busy: ProviderId | null;
  onPick: (id: ProviderId) => void;
  onAdd: () => void;
}

/** The AIs of the person at their desks, before any request. */
export function Crew({ config, chosen, busy, onPick, onAdd, ...means }: CrewProps) {
  const { language, t } = usePreferences();
  // Nobody needs to see the online models before they add one.
  const here = means.providers.filter(({ isFound }) => isFound);
  const hasFreeDesk =
    busy === null && means.providers.some(({ id, isFound }) => id !== 'online' && !isFound);
  return (
    <div
      className="room crew"
      style={{ '--desks': here.length + (hasFreeDesk ? 1 : 0) }}
      data-alone={chosen !== null || busy !== null || undefined}
    >
      {here.map((provider, index) => {
        const { id } = provider;
        const mood = moodOf(provider);
        const isBusy = id === busy;
        const talents = talentsOf(id, config, means).slice(0, MAX_TALENTS);
        const words = [
          ...talents.map((task) => TASK[task][language]),
          ...(id === 'local' ? [t('free')] : []),
        ].slice(-MAX_TALENTS);
        return (
          <button
            key={id}
            type="button"
            className="desk"
            style={{ '--c': modelColor(id, null) }}
            data-status={isBusy ? 'working' : undefined}
            aria-pressed={id === (busy ?? chosen)}
            disabled={busy !== null}
            title={t('workAlone')}
            onClick={() => onPick(id)}
          >
            <span className="scene">
              <Drawing
                seed={seedOfSeat(id, 'lead')}
                role={HOME_ROLE[id]}
                pose={isBusy ? 'plan' : mood === 'exhausted' ? 'sleep' : index % 2 ? 'idle' : 'mug'}
                isTired={mood === 'tired'}
              />
              <span className="monitor">
                {isBusy ? <b>{t('composing')}</b> : words.map((word) => <i key={word}>{word}</i>)}
              </span>
            </span>
            <span className="who">
              <b>{id === 'local' ? t('yourComputer') : PROVIDER[id].name}</b>
              <small>{t(mood ?? 'ready')}</small>
            </span>
          </button>
        );
      })}
      {hasFreeDesk && (
        <button type="button" className="desk free" onClick={onAdd}>
          <span className="scene">
            <span className="plus">+</span>
          </span>
          <span className="who">
            <span>{t('addAi')}</span>
          </span>
        </button>
      )}
    </div>
  );
}

const HOME_ROLE = {
  claude: 'plan',
  codex: 'code',
  gemini: 'design',
  local: 'tool',
  online: 'search',
} as const satisfies Record<ProviderId, string>;

interface HeadsProps {
  /** Each seat, and the AI or the tool that has it. */
  seats: [string, string][];
  providers: ProviderInfo[];
}

/** Those who are about to work. A tool has no head. */
export function Heads({ seats, providers }: HeadsProps) {
  return (
    <span className="heads">
      {seats
        .filter(([, ref]) => isAi(ref))
        .slice(0, 3)
        .map(([seat, ref]) => (
          <Face
            key={seat}
            brand={fromRef(ref).provider}
            seat={seat as Seat}
            pose="idle"
            color={faceOfRef(ref, providers).color}
          />
        ))}
    </span>
  );
}
