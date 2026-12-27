import { fromRef, isAi, TASKS, toRef, type Config, type TeamPlan } from '../shared/config.ts';
import {
  levelsOf,
  type AccountChoice,
  type ProviderId,
  type ProviderInfo,
} from '../shared/protocol.ts';
import { AccountSelects } from './Accounts.tsx';
import { EffortSelect, ModelSelect } from './ConfigEditor.tsx';
import { PROVIDER } from './i18n.ts';
import { useOnPhone } from './phone.ts';
import { usePreferences, type Way } from './preferences.tsx';
import type { SendMessage } from './server.ts';
import type { Staffing } from './staffing.ts';
import { faceOfRef } from './team.ts';

type Say = ReturnType<typeof usePreferences>['t'];

const byChief = ({ chiefName }: Staffing, words: string): string =>
  words.replace('{name}', chiefName);

interface WayWords {
  id: Way;
  title: string;
  help: string;
}

/** The ways to choose who works, in words. */
export const waysOf = (staffing: Staffing, t: Say): WayWords[] => [
  { id: 'auto', title: t('wayAuto'), help: t('wayAutoHelp') },
  {
    id: 'advice',
    title: byChief(staffing, t('wayAdvice')),
    help: byChief(staffing, t('wayAdviceHelp')),
  },
  { id: 'own', title: t('wayOwn'), help: t('wayOwnHelp') },
  { id: 'alone', title: t('wayAlone'), help: t('wayAloneHelp') },
];

/** What this choice gives now. */
export function noteOf(staffing: Staffing, providers: ProviderInfo[], t: Say): string {
  const { way, auto, advised, isTeam } = staffing;
  if (staffing.isAsking) return `${byChief(staffing, t('adviceWorking'))} ${t('adviceWait')}`;
  if (auto) {
    const { name } = faceOfRef(auto.team.lead, providers);
    const words = isTeam ? t('autoTeam') : t('autoAlone').replace('{name}', name);
    return staffing.hasFailed ? `${byChief(staffing, t('adviceFailed'))} ${words}` : words;
  }
  if (way === 'advice' && advised) return advised.summary || byChief(staffing, t('adviceDone'));
  return waysOf(staffing, t).find(({ id }) => id === way)?.help ?? '';
}

const sameTeam = (one: TeamPlan, other: TeamPlan | undefined): boolean =>
  other !== undefined && (['lead', ...TASKS] as const).every((seat) => one[seat] === other[seat]);

/** Each seat, and the AI or the tool that has it. */
export const seatsOf = ({ team, single }: Staffing): [string, string][] =>
  Object.entries(team ?? (single ? { lead: toRef(single) } : {}));

interface WaysProps {
  staffing: Staffing;
  config: Config;
  providers: ProviderInfo[];
  hasText: boolean;
  send: SendMessage;
}

/** How those who work are chosen. */
export function Ways({ staffing, config, providers, hasText, send }: WaysProps) {
  const { isCompact, t } = usePreferences();
  const isOnPhone = useOnPhone();
  const { way, team, isTeam, isAsking, advised } = staffing;
  return (
    <div className="ways">
      <small id="who-works">{t('whoWorks')}</small>
      <div className="segments" role="group" aria-labelledby="who-works">
        {waysOf(staffing, t).map(({ id, title, help }) => (
          <button
            key={id}
            type="button"
            title={help}
            aria-pressed={way === id}
            onClick={() => staffing.chooseWay(id)}
          >
            {title}
          </button>
        ))}
      </div>
      {!(isCompact && way === 'alone') && <p role="status">{noteOf(staffing, providers, t)}</p>}
      {way === 'advice' && advised && !isAsking && (
        <button type="button" className="button" disabled={!hasText} onClick={staffing.askChief}>
          {byChief(staffing, t('adviceAgain'))}
        </button>
      )}
      {way !== 'auto' && team && isTeam && !isOnPhone && !sameTeam(team, config.team) && (
        <button
          type="button"
          className="button"
          title={t('teamKeepHelp')}
          onClick={() => send({ type: 'configure', config: { ...config, team } })}
        >
          {t('teamKeep')}
        </button>
      )}
    </div>
  );
}

interface WhoProps {
  staffing: Staffing;
  /** With the models and the quota of the chosen accounts. */
  providers: ProviderInfo[];
  /** With all their accounts. */
  all: ProviderInfo[];
  accounts: AccountChoice;
  onAccounts: (accounts: AccountChoice) => void;
}

/** The choices that go with this way: the model, its effort, the accounts. */
export function Who({ staffing, providers, all, accounts, onAccounts }: WhoProps) {
  const { t } = usePreferences();
  const { way, single, alone, selection, chief } = staffing;
  const modelsOf = (wanted: ProviderId): ProviderInfo['models'] =>
    providers.find(({ id }) => id === wanted)?.models ?? [];
  const used = seatsOf(staffing).flatMap(([, ref]) => (isAi(ref) ? [fromRef(ref).provider] : []));
  const account = (
    <AccountSelects providers={all} used={used} chosen={accounts} onChange={onAccounts} />
  );
  return (
    <>
      {way === 'advice' && chief !== undefined && (
        <label>
          <small>{t('composedBy')}</small>
          <ModelSelect
            providers={providers}
            value={chief}
            isOptional={false}
            onChange={(ref) => ref !== undefined && staffing.setChief(ref)}
          />
        </label>
      )}
      {way === 'alone' && (
        <>
          <label>
            <small>{t('model')}</small>
            <ModelSelect
              withTalkers
              providers={providers}
              value={alone ?? undefined}
              isOptional
              empty={
                selection
                  ? `${t('auto')} (${faceOfRef(toRef(selection), providers).name})`
                  : t('auto')
              }
              onChange={(ref) => staffing.setAlone(ref ?? null)}
            />
          </label>
          {account}
          {single && (
            <label className="short">
              <small>{t('effort')}</small>
              <EffortSelect
                value={staffing.effort}
                levels={levelsOf(modelsOf(single.provider), single.model)}
                onChange={staffing.setEffort}
              />
            </label>
          )}
        </>
      )}
      {way !== 'alone' && account}
    </>
  );
}

interface HintsProps {
  info: ProviderInfo | undefined;
  model: string | undefined;
  /** The AI that was wanted, when another one takes over. */
  insteadOf: ProviderId | null | undefined;
}

/** What to know about the only AI that will work. */
export function AloneHints({ info, model, insteadOf }: HintsProps) {
  const { t } = usePreferences();
  const onlyTalks = info?.models.find(({ id }) => id === model)?.onlyTalks === true;
  return (
    <>
      {insteadOf != null && info && (
        <p className="hint">
          {PROVIDER[info.id].name} {t('insteadOf')} {PROVIDER[insteadOf].name}.
        </p>
      )}
      {onlyTalks && <p className="hint">{t('onlyTalksHelp')}</p>}
      {info?.id === 'online' && <p className="hint">{t('onlineUses')}</p>}
    </>
  );
}
