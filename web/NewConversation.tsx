import { useEffect, useRef, useState, type FormEvent } from 'react';
import { fromRef, type Config, type Means } from '../shared/config.ts';
import {
  type AccountChoice,
  type Approvals,
  type CopyCheck,
  type ErrorCode,
  type FolderListing,
  type Project,
  type Request,
} from '../shared/protocol.ts';
import { seenWith, usualOf } from './accounts.ts';
import { AddAi, AiHelp } from './AddAi.tsx';
import { Crew, Heads } from './Crew.tsx';
import { Examples, isExample, SeasonOffer } from './Examples.tsx';
import { useStaffing } from './staffing.ts';
import { AloneHints, noteOf, seatsOf, Ways, waysOf, Who } from './WhoWorks.tsx';
import { WhereNote, WhereSelect } from './Apart.tsx';
import { useAttach } from './Attach.tsx';
import { NEW, useDraft } from './drafts.ts';
import { useMention, type Names } from './Mention.tsx';
import type { SendMessage } from './server.ts';
import { ApprovalsSelect } from './ConfigEditor.tsx';
import { Icon } from './Icon.tsx';
import { ScheduleWindow } from './ScheduleWindow.tsx';
import { EXAMPLES, type Example } from './i18n.ts';
import { useOnPhone } from './phone.ts';
import { usePreferences } from './preferences.tsx';
import {
  ProjectDialog,
  ProjectSelect,
  type Picking,
  type ProjectChoice,
} from './ProjectPicker.tsx';
import { faceOfRef } from './team.ts';
import { TeamRoom, type AdviceState } from './TeamRoom.tsx';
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

export function NewConversation(props: Props) {
  const { draft, projects, folder, projectsHome, listing, advice, config, send } = props;
  const { tools, direct, names, planned, onPlanned, onFolder } = props;
  const { check, isBusyThere, error, onVersions } = props;
  const { language, sendKey, isCompact, t } = usePreferences();
  const isOnPhone = useOnPhone();
  /** On a small screen, a request only needs words. The rest is there for those who want it. */
  const [hasChoices, setHasChoices] = useState(false);
  /** Only what the person chose here: the usual account of each AI does the rest. */
  const [ownAccounts, setOwnAccounts] = useState<AccountChoice>({});
  const accounts = { ...usualOf(props.providers), ...ownAccounts };
  const providers = seenWith(props.providers, { accounts });
  const means = { providers, tools, direct };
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

  const staffing = useStaffing({ draft, text, config, means, advice, send });
  const { way, team, isTeam, single, isAsking } = staffing;

  const request = (): Request | null => {
    const workers = staffing.workers();
    return (
      workers && {
        ...workers,
        project,
        approvals,
        text,
        ...(files.length > 0 ? { files: files.map(({ id }) => id) } : {}),
        ...(Object.keys(ownAccounts).length > 0 ? { accounts: ownAccounts } : {}),
      }
    );
  };
  const cannotLeave = isCopying || (isApart && check !== null && !canCopy);
  /** The team is not proposed yet. */
  const hasToAsk = way === 'advice' && !staffing.advised;
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (!hasText || isAsking || attach.isSending) return;
    if (hasToAsk) return staffing.askChief();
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
    staffing.letGuess();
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
  const room = team ? (
    <TeamRoom
      {...means}
      config={config}
      team={team}
      own={staffing.auto?.own ?? []}
      missing={staffing.auto?.missing ?? []}
      reasons={staffing.reasons}
      send={send}
      onChange={staffing.changeTeam}
    />
  ) : (
    <Crew
      {...means}
      config={config}
      chosen={way === 'alone' || way === 'auto' ? (single?.provider ?? null) : null}
      busy={isAsking && staffing.chief !== undefined ? fromRef(staffing.chief).provider : null}
      onPick={staffing.sitAlone}
      onAdd={() => setIsAdding(true)}
    />
  );
  const ways = staffing.canTeam && (
    <Ways staffing={staffing} config={config} providers={providers} hasText={hasText} send={send} />
  );
  const who = (
    <Who
      staffing={staffing}
      providers={providers}
      all={props.providers}
      accounts={accounts}
      onAccounts={setOwnAccounts}
    />
  );
  const permissions = (
    <label>
      <small>{t('approvals')}</small>
      <ApprovalsSelect value={approvals} onChange={setApprovals} />
    </label>
  );
  const where = place !== null && <WhereSelect isApart={isApart} onChange={setOwnPlace} />;
  const later = !hasToAsk && (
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
  const seats = seatsOf(staffing);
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
                  <button type="button" className="button primary" onClick={staffing.cancel}>
                    {t('cancel')}
                  </button>
                </span>
              ) : (
                <span className="leave">
                  {!isCompact && later}
                  <button className="button primary" disabled={cannotStart}>
                    {t(hasToAsk ? 'prepareTeam' : isTeam ? 'startTeam' : 'start')}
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
                <b>{waysOf(staffing, t).find(({ id }) => id === way)?.title}</b>
                <span>
                  {workers.length > 0 ? workers.join(', ') : noteOf(staffing, providers, t)}
                </span>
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
              insteadOf={staffing.alone === null ? staffing.selection?.insteadOf : null}
            />
          ) : (
            !hasOthers && staffing.canTeam && <p className="hint">{t('teamAlone')}</p>
          )}
          {staffing.canTeam && !isAsking && (!hasText || isExample(text)) && (
            <Examples text={text} onPick={pickExample} />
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
