import { useEffect, useMemo, useState } from 'react';
import {
  fromRef,
  makersOf,
  selectModel,
  suggestTeam,
  teamFor,
  teammatesOf,
  toRef,
  type AutoTeam,
  type Config,
  type Means,
  type ModelChoice,
  type Selection,
  type TeamPlan,
} from '../shared/config.ts';
import { guessTasks } from '../shared/guess.ts';
import {
  DEFAULT_MODEL,
  type Advice,
  type Effort,
  type ProviderId,
  type Request,
} from '../shared/protocol.ts';
import { usePreferences, type Way } from './preferences.tsx';
import type { SendMessage } from './server.ts';
import { chiefNameOf } from './team.ts';
import { useAdvice, type AdviceState } from './TeamRoom.tsx';

/** What an AI proposed, until the person changes it. */
type Advised = Pick<Advice, 'team' | 'reasons' | 'summary'>;

/** The part of a request that says who works. */
type Workers = Pick<Request, 'provider' | 'model' | 'effort' | 'team' | 'makers' | 'auto'>;

interface Options {
  /** What Deskterity wrote by itself, if anything. */
  draft: string;
  text: string;
  config: Config;
  means: Means;
  advice: AdviceState;
  send: SendMessage;
}

export interface Staffing {
  /** How those who work are chosen. */
  way: Way;
  chooseWay: (way: Way) => void;
  /** Deskterity chooses, from what the request says. */
  letGuess: () => void;
  /** Without quota anywhere, nobody can come in a team. */
  canTeam: boolean;
  /** Each seat and who has it. Null when a single AI works. */
  team: TeamPlan | null;
  isTeam: boolean;
  changeTeam: (team: TeamPlan) => void;
  /** Why each one was proposed, when an AI did it. */
  reasons: Advised['reasons'];
  /** What Deskterity chose from the request, when it is what will happen. */
  auto: AutoTeam | null;
  /** The only one that works, without a team. */
  single: ModelChoice | null;
  /** The one that the person chose to work alone. Null: the settings choose. */
  alone: string | null;
  setAlone: (ref: string | null) => void;
  /** Its desk was clicked. */
  sitAlone: (id: ProviderId) => void;
  /** Who the settings choose. */
  selection: Selection | null;
  effort: Effort;
  setEffort: (effort: Effort) => void;
  /** The one that is asked to choose a team. */
  chief: string | undefined;
  setChief: (ref: string) => void;
  chiefName: string;
  /** Asks it. */
  askChief: () => void;
  isAsking: boolean;
  cancel: () => void;
  advised: Advised | null;
  /** It could not answer: Deskterity chose instead. */
  hasFailed: boolean;
  /** Null when nobody can work. */
  workers: () => Workers | null;
}

/** Decides who works on a request: Deskterity, an AI, or the person. */
export function useStaffing({ draft, text, config, means, advice, send }: Options): Staffing {
  const { chosenBy, change } = usePreferences();
  const { providers, tools } = means;
  const usual = suggestTeam(config, providers);
  const hasOthers = providers.filter(({ isFound }) => isFound).length > 1;

  // A request that Deskterity began is small: one AI is enough.
  const [ownWay, setOwnWay] = useState<Way | null>(draft === '' ? null : 'alone');
  const way = usual ? (ownWay ?? (hasOthers ? chosenBy : 'alone')) : 'alone';
  const [ownChief, setChief] = useState<string | null>(null);
  const chief = ownChief ?? usual?.lead;
  const [alone, chooseAlone] = useState<string | null>(null);
  // Until the person chooses here, the settings apply, even when they change.
  const [ownEffort, setEffort] = useState<Effort | null>(null);
  const selection = selectModel(config, providers, text);

  const tasks = useMemo(() => guessTasks(text), [text]);
  const auto = text.trim() === '' ? null : teamFor(tasks, config, means);
  const [ownTeam, setOwnTeam] = useState<TeamPlan | null>(null);
  const [advised, setAdvised] = useState<Advised | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const { state, ask, cancel } = useAdvice(advice, send, setAdvised);
  const isAsking = state === 'working';
  useEffect(() => {
    if (state !== 'failed') return;
    setHasFailed(true);
    setOwnWay('auto');
  }, [state]);

  const team = ((): TeamPlan | null => {
    if (isAsking) return null;
    if (way === 'own') return ownTeam ?? config.team ?? usual;
    if (way === 'advice') return advised?.team ?? null;
    // One word is not an idea yet: everybody stays at their desks until there is one.
    return way === 'auto' && auto !== null && tasks.length > 0 ? auto.team : null;
  })();
  const single =
    way === 'auto' ? auto && fromRef(auto.team.lead) : (alone && fromRef(alone)) || selection;

  const setAlone = (ref: string | null): void => {
    chooseAlone(ref);
    setEffort(null);
  };

  return {
    way,
    chooseWay: (next) => {
      if (isAsking) cancel();
      setHasFailed(false);
      // The person goes on from the team that they see.
      if (next === 'own' && team && !config.team) setOwnTeam((known) => known ?? team);
      setOwnWay(next);
      change({ chosenBy: next });
    },
    letGuess: () => {
      setHasFailed(false);
      setOwnWay('auto');
    },
    canTeam: usual !== null,
    team,
    isTeam: team !== null && Object.keys(team).length > 1,
    changeTeam: (next) => {
      if (way === 'advice' && advised) {
        // A reason is no longer true once the person chose somebody else.
        const kept = Object.entries(advised.reasons).filter(
          ([seat]) => advised.team[seat as keyof TeamPlan] === next[seat as keyof TeamPlan],
        );
        return setAdvised({ ...advised, team: next, reasons: Object.fromEntries(kept) });
      }
      setOwnTeam(next);
      setOwnWay('own');
    },
    reasons: way === 'advice' ? (advised?.reasons ?? {}) : {},
    auto: way === 'auto' ? auto : null,
    single,
    alone,
    setAlone,
    sitAlone: (id) => {
      setOwnWay('alone');
      // Online, the price depends on the model: it must be visible.
      const [first] = providers.find((one) => one.id === id)?.models ?? [];
      const model = id === 'online' && first ? first.id : DEFAULT_MODEL;
      setAlone(toRef({ provider: id, model }));
    },
    selection,
    effort: ownEffort ?? single?.effort ?? config.effort,
    setEffort,
    chief,
    setChief,
    chiefName: chief === undefined ? '' : chiefNameOf(chief, providers),
    askChief: () => {
      setHasFailed(false);
      if (chief !== undefined) ask({ by: chief, text });
    },
    isAsking,
    cancel,
    advised,
    hasFailed,
    workers: () => {
      const lead = team ? fromRef(team.lead) : single;
      if (!lead) return null;
      const members = team ? teammatesOf(team, providers, tools) : [];
      const isAuto = way === 'auto' || (way === 'alone' && alone === null);
      return {
        provider: lead.provider,
        model: lead.model,
        effort: (way === 'alone' ? ownEffort : null) ?? lead.effort ?? config.effort,
        ...(members.length > 0 ? { team: members } : {}),
        ...(team ? { makers: makersOf(team) } : {}),
        ...(isAuto ? { auto: tasks.filter((task) => !auto?.missing.includes(task)) } : {}),
      };
    },
  };
}
