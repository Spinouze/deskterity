import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  fromRef,
  isAi,
  makersOf,
  selectModel,
  suggestTeam,
  talentsOf,
  TASKS,
  teamFor,
  teammatesOf,
  toRef,
  type Config,
  type Means,
  type TeamPlan,
} from '../shared/config.ts';
import { guessTasks } from '../shared/guess.ts';
import {
  DEFAULT_MODEL,
  levelsOf,
  type AccountChoice,
  type Advice,
  type Approvals,
  type CopyCheck,
  type Effort,
  type ErrorCode,
  type FolderListing,
  type Project,
  type ProviderId,
  type ProviderInfo,
  type Request,
} from '../shared/protocol.ts';
import { AccountSelects } from './Accounts.tsx';
import { seenWith, usualOf } from './accounts.ts';
import { AddAi, AiHelp } from './AddAi.tsx';
import { WhereNote, WhereSelect } from './Apart.tsx';
import { useAttach } from './Attach.tsx';
import { NEW, useDraft } from './drafts.ts';
import { useMention, type Names } from './Mention.tsx';
import type { SendMessage } from './server.ts';
import { ApprovalsSelect, EffortSelect, ModelSelect } from './ConfigEditor.tsx';
import { Drawing } from './Drawing.tsx';
import { ExamplePicture } from './ExamplePicture.tsx';
import { Face } from './Face.tsx';
import { Icon } from './Icon.tsx';
import { ScheduleWindow } from './ScheduleWindow.tsx';
import { EXAMPLES, PROVIDER, TASK, type Example } from './i18n.ts';
import { modelColor, moodOf } from './model.ts';
import { useOnPhone } from './phone.ts';
import { christmasOf, usePreferences, type Way } from './preferences.tsx';
import {
  ProjectDialog,
  ProjectSelect,
  type Picking,
  type ProjectChoice,
} from './ProjectPicker.tsx';
import { chiefNameOf, faceOfRef, seedOfSeat, type Seat } from './team.ts';
import { TeamRoom, useAdvice, type AdviceState } from './TeamRoom.tsx';
import { useDictation } from './Voice.tsx';
import { isSendKey } from './writing.ts';

interface Props extends Means {
  /** The beginning of a request, that the person completes. */
  draft: string;
  names: Names | null;
  projects: Project[];
  /** The project chosen at first, if any. */
  folder: string | null;
  projectsHome: string;
  listing: FolderListing | null;
  advice: AdviceState;
  config: Config;
  /** How many requests already leave by themselves. */
  planned: number;
  /** One more was planned: the person sees it among the others. */
  onPlanned: () => void;
  /** Another project of the list was picked. */
  onFolder: (folder: string) => void;
  /** Whether this project can be copied. Null until it is known. */
  check: CopyCheck | null;
  /** An agent works in this project itself, and not in a copy. */
  isBusyThere: boolean;
  /** Why the last message of the page was refused. */
  error: ErrorCode | null;
  /** Opens the versions of the project. */
  onVersions: () => void;
  send: SendMessage;
}

/** Asked once a year. Nothing changes without a yes, and the settings can undo it. */
function SeasonOffer() {
  const { cast, theme, christmas, change, t } = usePreferences();
  const year = christmasOf(new Date());
  if (year === null || christmas === year || cast === 'elves' || theme === 'christmas') return null;
  return (
    <div className="season">
      <span>{t('seasonOffer')}</span>
      <button
        type="button"
        className="button"
        onClick={() => change({ cast: 'elves', theme: 'christmas', christmas: year })}
      >
        {t('seasonYes')}
      </button>
      <button type="button" className="button" onClick={() => change({ christmas: year })}>
        {t('seasonNo')}
      </button>
    </div>
  );
}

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
function Crew({ config, chosen, busy, onPick, onAdd, ...means }: CrewProps) {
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

/** What an AI proposed, until the person changes it. */
type Advised = Pick<Advice, 'team' | 'reasons' | 'summary'>;

const sameTeam = (one: TeamPlan, other: TeamPlan | undefined): boolean =>
  other !== undefined && (['lead', ...TASKS] as const).every((seat) => one[seat] === other[seat]);

const isExample = (text: string): boolean =>
  Object.values(EXAMPLES).some(({ text: { fr, en } }) => text === fr || text === en);

/** The workshop before a request: what to make, and who sits down to make it. */
interface HeadsProps {
  /** Each seat, and the AI or the tool that has it. */
  seats: [string, string][];
  providers: ProviderInfo[];
}

/** Those who are about to work. A tool has no head. */
function Heads({ seats, providers }: HeadsProps) {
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

export function NewConversation(props: Props) {
  const { draft, projects, folder, projectsHome, listing, advice, config, send } = props;
  const { tools, direct, names, planned, onPlanned, onFolder } = props;
  const { check, isBusyThere, error, onVersions } = props;
  const { language, chosenBy, sendKey, isCompact, change, t } = usePreferences();
  const isOnPhone = useOnPhone();
  /** On a small screen, a request only needs words. The rest is there for those who want it. */
  const [hasChoices, setHasChoices] = useState(false);
  /** Only what the person chose here: the usual account of each AI does the rest. */
  const [ownAccounts, setOwnAccounts] = useState<AccountChoice>({});
  const accounts = { ...usualOf(props.providers), ...ownAccounts };
  const providers = seenWith(props.providers, { accounts });
  const means = { providers, tools, direct };
  const usual = suggestTeam(config, providers);
  const found = providers.filter(({ isFound }) => isFound);
  const hasOthers = found.length > 1;
  const page = useRef<HTMLFormElement>(null);

  const [project, setProject] = useState<ProjectChoice>(
    folder === null ? { name: '' } : { folder },
  );
  useEffect(() => {
    if (folder !== null) setProject({ folder });
  }, [folder]);
  const [picking, setPicking] = useState<Picking | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  // Until the person chooses here, the settings apply, even when they change.
  const [ownApprovals, setApprovals] = useState<Approvals | null>(null);
  const approvals = ownApprovals ?? config.approvals;
  const [ownEffort, setEffort] = useState<Effort | null>(null);
  const written = useDraft(NEW, draft);
  const { text, files, setText } = written;
  const attach = useAttach(written);
  const place = 'folder' in project ? project.folder : null;
  useEffect(() => {
    if (place !== null && place !== folder) onFolder(place);
  }, [place]);
  /** Null: the settings choose. */
  const [ownPlace, setOwnPlace] = useState<boolean | null>(null);
  useEffect(() => setOwnPlace(null), [place]);
  const canCopy = check?.kind === 'ready';
  const isUsual = config.copies === 'always' || (config.copies === 'busy' && isBusyThere);
  const isApart = place !== null && (ownPlace ?? (isUsual && canCopy));
  /** A large project takes some time. */
  const [isCopying, setIsCopying] = useState(false);
  useEffect(() => {
    if (error) setIsCopying(false);
  }, [error]);
  const mention = useMention({ folder: place, text, setText, names, send });
  const hasText = text.trim() !== '';
  const dictation = useDictation({ text, onText: setText });

  // A request that Deskterity began is small: one AI is enough.
  const [ownWay, setOwnWay] = useState<Way | null>(draft === '' ? null : 'alone');
  // Without quota anywhere, nobody can come in a team.
  const way = usual ? (ownWay ?? (hasOthers ? chosenBy : 'alone')) : 'alone';
  const [ownChief, setChief] = useState<string | null>(null);
  const chief = ownChief ?? usual?.lead;
  const chiefName = chief === undefined ? '' : chiefNameOf(chief, providers);
  const byChief = (words: string): string => words.replace('{name}', chiefName);
  /** Null: the settings choose from the request. */
  const [alone, setAlone] = useState<string | null>(null);
  const selection = selectModel(config, providers, text);

  const tasks = useMemo(() => guessTasks(text), [text]);
  const auto = hasText ? teamFor(tasks, config, means) : null;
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

  // One word is not an idea yet: everybody stays at their desks until there is one.
  const isAutoTeam = way === 'auto' && auto !== null && tasks.length > 0;
  const team = isAsking
    ? null
    : isAutoTeam
      ? auto.team
      : way === 'own'
        ? (ownTeam ?? config.team ?? usual)
        : way === 'advice'
          ? (advised?.team ?? null)
          : null;
  const isTeam = team !== null && Object.keys(team).length > 1;
  const single =
    way === 'auto' ? auto && fromRef(auto.team.lead) : (alone && fromRef(alone)) || selection;

  const chooseWay = (next: Way): void => {
    if (isAsking) cancel();
    setHasFailed(false);
    // The person goes on from the team that they see.
    if (next === 'own' && team && !config.team) setOwnTeam((known) => known ?? team);
    setOwnWay(next);
    change({ chosenBy: next });
  };
  const changeTeam = (next: TeamPlan): void => {
    if (way === 'advice' && advised) {
      // A reason is no longer true once the person chose somebody else.
      const kept = Object.entries(advised.reasons).filter(
        ([seat]) => advised.team[seat as keyof TeamPlan] === next[seat as keyof TeamPlan],
      );
      return setAdvised({ ...advised, team: next, reasons: Object.fromEntries(kept) });
    }
    setOwnTeam(next);
    setOwnWay('own');
  };
  const askChief = (): void => {
    setHasFailed(false);
    if (chief !== undefined) ask({ by: chief, text });
  };

  const request = (): Request | null => {
    const lead = team ? fromRef(team.lead) : single;
    if (!lead) return null;
    const members = team ? teammatesOf(team, providers, tools) : [];
    const isAuto = way === 'auto' || (way === 'alone' && alone === null);
    return {
      provider: lead.provider,
      model: lead.model,
      project,
      approvals,
      effort: (way === 'alone' ? ownEffort : null) ?? lead.effort ?? config.effort,
      text,
      ...(files.length > 0 ? { files: files.map(({ id }) => id) } : {}),
      ...(members.length > 0 ? { team: members } : {}),
      ...(team ? { makers: makersOf(team) } : {}),
      ...(isAuto ? { auto: tasks.filter((task) => !auto?.missing.includes(task)) } : {}),
      ...(Object.keys(ownAccounts).length > 0 ? { accounts: ownAccounts } : {}),
    };
  };
  const cannotLeave = isCopying || (isApart && check !== null && !canCopy);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (!hasText || isAsking || attach.isSending) return;
    if (way === 'advice' && !advised) return askChief();
    if (cannotLeave) return;
    const now = request();
    if (!now) return;
    const hasLeft = send({ type: 'create', ...now, ...(place === null ? {} : { isApart }) });
    if (hasLeft && isApart) setIsCopying(true);
  };

  const [isPlanning, setIsPlanning] = useState(false);
  /** How many there were when this one left. Its words stay until it is among them. */
  const [before, setBefore] = useState<number | null>(null);
  useEffect(() => {
    if (before === null || planned <= before) return;
    setBefore(null);
    setIsPlanning(false);
    written.clear();
    onPlanned();
  }, [planned]);

  const pickExample = (kind: Example): void => {
    setText(EXAMPLES[kind].text[language]);
    setHasFailed(false);
    setOwnWay('auto');
    page.current?.scrollTo({ top: 0 });
    // There is nothing to look at in a new project.
    if (kind === 'folder' && 'name' in project) setPicking('folder');
  };

  // Without any AI, only one thing is useful: a first one.
  if (found.length === 0) {
    return (
      <div className="opening">
        <div className="ask">
          <h1>{t('addAi')}</h1>
          <p>{t('noAi')}</p>
          <AiHelp providers={providers} send={send} />
        </div>
      </div>
    );
  }

  const info = providers.find(({ id }) => id === single?.provider);
  const cannotStart =
    !hasText || attach.isSending || cannotLeave || (way === 'alone' && !info?.isFound);
  const WAYS = [
    { id: 'auto', title: t('wayAuto'), help: t('wayAutoHelp') },
    { id: 'advice', title: byChief(t('wayAdvice')), help: byChief(t('wayAdviceHelp')) },
    { id: 'own', title: t('wayOwn'), help: t('wayOwnHelp') },
    { id: 'alone', title: t('wayAlone'), help: t('wayAloneHelp') },
  ] as const;
  const note = (): string => {
    if (isAsking) return `${byChief(t('adviceWorking'))} ${t('adviceWait')}`;
    if (way === 'auto' && auto) {
      const name = faceOfRef(auto.team.lead, providers).name;
      const words = isTeam ? t('autoTeam') : t('autoAlone').replace('{name}', name);
      return hasFailed ? `${byChief(t('adviceFailed'))} ${words}` : words;
    }
    if (way === 'advice' && advised) return advised.summary || byChief(t('adviceDone'));
    return WAYS.find(({ id }) => id === way)?.help ?? '';
  };

  const room = team ? (
    <TeamRoom
      {...means}
      config={config}
      team={team}
      own={isAutoTeam ? auto.own : []}
      missing={isAutoTeam ? auto.missing : []}
      reasons={way === 'advice' ? (advised?.reasons ?? {}) : {}}
      send={send}
      onChange={changeTeam}
    />
  ) : (
    <Crew
      {...means}
      config={config}
      chosen={way === 'alone' || way === 'auto' ? (single?.provider ?? null) : null}
      busy={isAsking && chief !== undefined ? fromRef(chief).provider : null}
      onPick={(id) => {
        setOwnWay('alone');
        // Online, the price depends on the model: it must be visible.
        const [first] = providers.find((one) => one.id === id)?.models ?? [];
        const model = id === 'online' && first ? first.id : DEFAULT_MODEL;
        setAlone(toRef({ provider: id, model }));
        setEffort(null);
      }}
      onAdd={() => setIsAdding(true)}
    />
  );
  const ways = usual && (
    <div className="ways">
      <small id="who-works">{t('whoWorks')}</small>
      <div className="segments" role="group" aria-labelledby="who-works">
        {WAYS.map(({ id, title, help }) => (
          <button
            key={id}
            type="button"
            title={help}
            aria-pressed={way === id}
            onClick={() => chooseWay(id)}
          >
            {title}
          </button>
        ))}
      </div>
      {!(isCompact && way === 'alone') && <p role="status">{note()}</p>}
      {way === 'advice' && advised && !isAsking && (
        <button type="button" className="button" disabled={!hasText} onClick={askChief}>
          {byChief(t('adviceAgain'))}
        </button>
      )}
      {way !== 'auto' && isTeam && !isOnPhone && !sameTeam(team, config.team) && (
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
  const used = Object.values(team ?? (single ? { lead: toRef(single) } : {})).flatMap((ref) =>
    isAi(ref) ? [fromRef(ref).provider] : [],
  );
  const account = (
    <AccountSelects
      providers={props.providers}
      used={used}
      chosen={accounts}
      onChange={setOwnAccounts}
    />
  );
  const who = (
    <>
      {way === 'advice' && chief !== undefined && (
        <label>
          <small>{t('composedBy')}</small>
          <ModelSelect
            providers={providers}
            value={chief}
            isOptional={false}
            onChange={(ref) => ref !== undefined && setChief(ref)}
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
              onChange={(ref) => {
                setAlone(ref ?? null);
                setEffort(null);
              }}
            />
          </label>
          {account}
          {single && (
            <label className="short">
              <small>{t('effort')}</small>
              <EffortSelect
                value={ownEffort ?? single.effort ?? config.effort}
                levels={levelsOf(info?.models ?? [], single.model)}
                onChange={setEffort}
              />
            </label>
          )}
        </>
      )}
      {way !== 'alone' && account}
    </>
  );
  const permissions = (
    <label>
      <small>{t('approvals')}</small>
      <ApprovalsSelect value={approvals} onChange={setApprovals} />
    </label>
  );
  const where = place !== null && <WhereSelect isApart={isApart} onChange={setOwnPlace} />;
  const later = (way !== 'advice' || advised) && (
    <button
      type="button"
      className="button later"
      title={t('scheduleHelp')}
      disabled={cannotStart}
      onClick={() => setIsPlanning(true)}
    >
      <Icon name="clock" />
      {t('schedule')}
    </button>
  );
  /** Those who are about to work, for the line of a small screen. */
  const seats = Object.entries(team ?? (single ? { lead: toRef(single) } : {}));
  const workers = [...new Set(seats.map(([, ref]) => faceOfRef(ref, providers).name))];

  return (
    <>
      <form className="opening" ref={page} onSubmit={submit} {...attach.drop}>
        {!isCompact && room}
        <div className="ask">
          <h1>{t('welcome')}</h1>
          <div className="order">
            <div className="request-text">
              {mention.list}
              <textarea
                rows={2}
                autoFocus={draft !== ''}
                value={text}
                onChange={(event) => setText(event.target.value)}
                onPaste={attach.onPaste}
                {...mention.field}
                onKeyDown={(event) => {
                  if (mention.onKey(event)) return;
                  // On a phone, this key only starts a new line, as everywhere there.
                  if (!isSendKey(event, isOnPhone ? 'ctrl' : sendKey)) return;
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }}
                aria-label={t('welcome')}
                placeholder={t('requestExample')}
              />
              {attach.button}
              {dictation.button}
            </div>
            {attach.list}
            {dictation.notice}
            {!isCompact && ways}
            <footer>
              {!isCompact && who}
              <label>
                <small>{t('project')}</small>
                <ProjectSelect
                  value={project}
                  projects={projects}
                  onChange={setProject}
                  onPick={setPicking}
                />
              </label>
              {!isCompact && where}
              {!isCompact && permissions}
              {/* They stay together when the row is too short. */}
              {isAsking ? (
                <span className="leave">
                  <button type="button" className="button primary" onClick={cancel}>
                    {t('cancel')}
                  </button>
                </span>
              ) : (
                <span className="leave">
                  {!isCompact && later}
                  <button className="button primary" disabled={cannotStart}>
                    {t(
                      way === 'advice' && !advised ? 'prepareTeam' : isTeam ? 'startTeam' : 'start',
                    )}
                  </button>
                </span>
              )}
            </footer>
            {place !== null && (
              <WhereNote
                isApart={isApart}
                isBusyThere={isBusyThere}
                check={check}
                isCopying={isCopying}
                onVersions={onVersions}
              />
            )}
          </div>
          {isCompact && (
            <button
              type="button"
              className="crew-bar"
              aria-expanded={hasChoices}
              onClick={() => setHasChoices(!hasChoices)}
            >
              <Heads seats={seats} providers={providers} />
              <span className="telling">
                <b>{WAYS.find(({ id }) => id === way)?.title}</b>
                <span>{workers.length > 0 ? workers.join(', ') : note()}</span>
              </span>
              <span className="go">{t('seatChange')}</span>
              <Icon name="right" />
            </button>
          )}
          {isCompact && hasChoices && (
            <div className="order staffing">
              {ways}
              {team && room}
              <footer>
                {who}
                {where}
                {permissions}
                {!isAsking && later}
              </footer>
            </div>
          )}
          {way === 'alone' ? (
            <AloneHints
              info={info}
              model={single?.model}
              insteadOf={alone === null ? selection?.insteadOf : null}
            />
          ) : (
            !hasOthers && usual && <p className="hint">{t('teamAlone')}</p>
          )}
          {usual && !isAsking && (!hasText || isExample(text)) && (
            <section className="examples" aria-labelledby="examples">
              <h2 id="examples">{t('examples')}</h2>
              <div>
                {(Object.keys(EXAMPLES) as Example[]).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    aria-pressed={text === EXAMPLES[kind].text[language]}
                    onClick={() => pickExample(kind)}
                  >
                    <ExamplePicture kind={kind} />
                    <b>{EXAMPLES[kind].name[language]}</b>
                  </button>
                ))}
              </div>
            </section>
          )}
          <SeasonOffer />
        </div>
      </form>
      {/* Beside the form: a window may have a form of its own. */}
      {isAdding && <AddAi providers={providers} send={send} onClose={() => setIsAdding(false)} />}
      {isPlanning && (
        <ScheduleWindow
          planned={{ approvals }}
          onSave={({ when, approvals: mode }) => {
            const later = request();
            if (!later) return;
            // Without a choice, the settings decide at that moment: another agent may work then.
            const own = ownPlace === null || place === null ? {} : { isApart: ownPlace };
            const wanted = { ...later, ...own, approvals: mode };
            if (send({ type: 'schedule', request: wanted, when })) setBefore(planned);
          }}
          onClose={() => setIsPlanning(false)}
        />
      )}
      {picking && (
        <ProjectDialog
          picking={picking}
          home={projectsHome}
          listing={listing}
          send={send}
          onChange={setProject}
          onClose={() => setPicking(null)}
        />
      )}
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
function AloneHints({ info, model, insteadOf }: HintsProps) {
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
