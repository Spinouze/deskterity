import { useContext, useEffect, useRef, useState } from 'react';
import { SUMMARY, suggestConfig, type Config } from '../shared/config.ts';
import {
  COPYING,
  EDITORS,
  MAX_WISHES,
  WHEN_EMPTY,
  type ConfigState,
  type Copying,
  type Editor,
  type WhenEmpty,
  type ErrorCode,
  type ProviderInfo,
  type ToolInfo,
  type VoicePack,
} from '../shared/protocol.ts';
import { AiHelp } from './AddAi.tsx';
import type { Cast } from './character.ts';
import { chime } from './chime.ts';
import { ConfigEditor, ImportButton } from './ConfigEditor.tsx';
import { isSame, rebase } from './edits.ts';
import { formatPercent, LANGUAGES, type Key, type Language } from './i18n.ts';
import { MakerSettings } from './MakerSelect.tsx';
import { OnlineGuide } from './OnlineGuide.tsx';
import { Keys } from './Palette.tsx';
import { PhonesContext, useOnPhone } from './phone.ts';
import { PhoneSettings } from './PhoneSettings.tsx';
import {
  CASTS,
  TEXT_SIZES,
  THEMES,
  usePreferences,
  type TextSize,
  type ThemeChoice,
} from './preferences.tsx';
import type { SendMessage } from './server.ts';
import { VoiceSettings } from './SettingsVoice.tsx';
import { SHORTCUTS, type ShortcutId } from './shortcuts.ts';
import { StartupSwitch } from './Startup.tsx';
import { useSure } from './Sure.tsx';
import { Window } from './Window.tsx';

/** The parts of the settings, by name. */
export const PARTS = {
  display: 'display',
  work: 'whileWorking',
  wishes: 'wishes',
  roles: 'aiSettings',
  ais: 'myAis',
  makers: 'makers',
  voice: 'voice',
  phone: 'phone',
  keys: 'shortcuts',
  data: 'about',
} as const satisfies Record<string, Key>;
export type Part = keyof typeof PARTS;

/** Other words that people look for. */
export const ALSO = {
  display: 'alsoDisplay',
  work: 'alsoWork',
  wishes: 'alsoWishes',
  roles: 'alsoRoles',
  ais: 'alsoAis',
  makers: 'alsoMakers',
  voice: 'alsoVoice',
  phone: 'alsoPhone',
  keys: 'alsoKeys',
  data: 'alsoData',
} as const satisfies Record<Part, Key>;

/** On a phone, only what the person sees there. */
export function partsHere(isOnPhone: boolean, canInvite: boolean): Part[] {
  if (isOnPhone) return ['display'];
  return (Object.keys(PARTS) as Part[]).filter((one) => one !== 'phone' || canInvite);
}

interface Props {
  config: Config;
  settings: ConfigState;
  providers: ProviderInfo[];
  tools: ToolInfo[];
  direct: string[];
  error: ErrorCode | null;
  voices: VoicePack[];
  /** The part to show first. */
  start: Part;
  onImport: () => void;
  send: SendMessage;
  onClose: () => void;
}

/** Names of programs: the same in every language. */
const EDITOR: Partial<Record<Editor, string>> = {
  vscode: 'VS Code',
  cursor: 'Cursor',
  windsurf: 'Windsurf',
  zed: 'Zed',
};

const COPIES = { busy: 'copiesBusy', always: 'copiesAlways', never: 'copiesNever' } as const;
const EMPTY = { ask: 'emptyAsk', wait: 'emptyWait', relay: 'emptyRelay' } as const;

const LEVELS = [30, 40, 50, 60, 70, 80, 90];

/** What helps anybody during the work. It applies at once. */
function WorkSettings({ config, send }: Pick<Props, 'config' | 'send'>) {
  const { language, notifies, chimes, sendKey, change, t } = usePreferences();
  const [isBlocked, setIsBlocked] = useState(false);
  const configure = (changes: Partial<Config>): void =>
    void send({ type: 'configure', config: { ...config, ...changes } });
  const notify = async (isWanted: boolean): Promise<void> => {
    const isAllowed = !isWanted || (await Notification.requestPermission()) === 'granted';
    setIsBlocked(!isAllowed);
    change({ notifies: isWanted && isAllowed });
  };
  const levels = [...new Set([...LEVELS, config.summary])].filter((one) => one !== 'off');
  return (
    <section>
      <label>
        {t('sendKey')}
        <select
          value={sendKey}
          onChange={({ target }) => change({ sendKey: target.value === 'ctrl' ? 'ctrl' : 'enter' })}
        >
          <option value="enter">{t('sendEnter')}</option>
          <option value="ctrl">{t('sendCtrl')}</option>
        </select>
      </label>
      <label>
        {t('summaryAt')}
        <select
          value={config.summary}
          onChange={({ target }) =>
            configure({ summary: target.value === 'off' ? 'off' : Number(target.value) })
          }
        >
          {levels
            .toSorted((a, b) => a - b)
            .map((level) => (
              <option key={level} value={level}>
                {t('summaryFull')} {formatPercent(level, language)}
                {level === SUMMARY && ` (${t('advised')})`}
              </option>
            ))}
          <option value="off">{t('summaryNever')}</option>
        </select>
      </label>
      <p className="hint">{t('summaryHelp')}</p>
      <label>
        {t('whenEmpty')}
        <select
          value={config.whenEmpty}
          onChange={({ target }) => configure({ whenEmpty: target.value as WhenEmpty })}
        >
          {WHEN_EMPTY.map((one) => (
            <option key={one} value={one}>
              {t(EMPTY[one])}
            </option>
          ))}
        </select>
      </label>
      <label title={t('whereHelp')}>
        {t('copies')}
        <select
          value={config.copies}
          onChange={({ target }) => configure({ copies: target.value as Copying })}
        >
          {COPYING.map((one) => (
            <option key={one} value={one}>
              {t(COPIES[one])}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t('editor')}
        <select
          value={config.editor}
          onChange={({ target }) => configure({ editor: target.value as Editor })}
        >
          {EDITORS.map((one) => (
            <option key={one} value={one}>
              {EDITOR[one] ?? t('editorFolder')}
            </option>
          ))}
        </select>
      </label>
      <label className="check" title={t('notifyHelp')}>
        <input
          type="checkbox"
          checked={notifies}
          onChange={(event) => void notify(event.target.checked)}
        />
        {t('notify')}
      </label>
      <label className="check" title={t('notifyHelp')}>
        <input
          type="checkbox"
          checked={chimes}
          onChange={({ target }) => {
            change({ chimes: target.checked });
            // The person hears what they just chose.
            if (target.checked) void chime('noticeDone').catch(() => undefined);
          }}
        />
        {t('chimes')}
      </label>
      {isBlocked && <p className="problem">{t('notifyBlocked')}</p>}
      <StartupSwitch send={send} />
      <label className="check" title={t('awakeHelp')}>
        <input
          type="checkbox"
          checked={config.awake}
          onChange={(event) => configure({ awake: event.target.checked })}
        />
        {t('awake')}
      </label>
      <label className="check" title={t('resumeHelp')}>
        <input
          type="checkbox"
          checked={config.resume}
          onChange={(event) => configure({ resume: event.target.checked })}
        />
        {t('resume')}
      </label>
      <label className="check" title={t('keepFilesHelp')}>
        <input
          type="checkbox"
          checked={config.history}
          onChange={(event) => configure({ history: event.target.checked })}
        />
        {t('keepFiles')}
      </label>
    </section>
  );
}

const SIZE: Record<TextSize, Key> = {
  small: 'sizeSmall',
  normal: 'sizeNormal',
  large: 'sizeLarge',
  huge: 'sizeHuge',
};

function Display() {
  const { language, themeChoice, textSize, wantsCalm, cast, expert, change, t } = usePreferences();
  return (
    <section>
      <label>
        {t('language')}
        <select
          value={language}
          onChange={(event) => change({ language: event.target.value as Language })}
        >
          {Object.entries(LANGUAGES).map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t('level')}
        <select
          value={expert ? 'expert' : 'simple'}
          onChange={(event) => change({ expert: event.target.value === 'expert' })}
        >
          <option value="simple">{t('simple')}</option>
          <option value="expert">{t('expert')}</option>
        </select>
      </label>
      <label>
        {t('textSize')}
        <select
          value={textSize}
          onChange={(event) => change({ textSize: event.target.value as TextSize })}
        >
          {(Object.keys(TEXT_SIZES) as TextSize[]).map((size) => (
            <option key={size} value={size}>
              {t(SIZE[size])}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t('theme')}
        <select
          value={themeChoice}
          onChange={(event) => change({ theme: event.target.value as ThemeChoice })}
        >
          {Object.entries(THEMES).map(([code, name]) => (
            <option key={code} value={code}>
              {name[language]}
            </option>
          ))}
          <option value="system">{t('themeSystem')}</option>
        </select>
      </label>
      <label>
        {t('cast')}
        <select value={cast} onChange={(event) => change({ cast: event.target.value as Cast })}>
          {Object.entries(CASTS).map(([code, name]) => (
            <option key={code} value={code}>
              {name[language]}
            </option>
          ))}
        </select>
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={wantsCalm}
          onChange={(event) => change({ isCalm: event.target.checked })}
        />
        {t('calm')}
      </label>
    </section>
  );
}

interface WishesProps {
  config: Config;
  onChange: (changes: Partial<Config>) => void;
}

/** What every AI must know, whatever its brand. */
function Wishes({ config, onChange }: WishesProps) {
  const { t } = usePreferences();
  return (
    <section>
      <p className="hint">{t('wishesHelp')}</p>
      <textarea
        rows={9}
        maxLength={MAX_WISHES}
        aria-label={t('wishes')}
        placeholder={t('wishesExample')}
        value={config.wishes}
        onChange={(event) => onChange({ wishes: event.target.value })}
      />
      <label className="check" title={t('notesHelp')}>
        <input
          type="checkbox"
          checked={config.notes}
          onChange={(event) => onChange({ notes: event.target.checked })}
        />
        {t('notes')}
      </label>
      <p className="hint">{t('wishesProject')}</p>
    </section>
  );
}

function Shortcuts() {
  const { sendKey, t } = usePreferences();
  const enter = t('keyEnter');
  return (
    <section>
      <dl className="shortcuts">
        {(Object.keys(SHORTCUTS) as ShortcutId[]).map((id) => (
          <div key={id}>
            <dt>{t(SHORTCUTS[id].label)}</dt>
            <dd>
              <Keys id={id} />
            </dd>
          </div>
        ))}
        <div>
          <dt>{t('send')}</dt>
          <dd className="keys">
            {sendKey === 'ctrl' && <kbd>Ctrl</kbd>}
            <kbd>{enter}</kbd>
          </dd>
        </div>
        <div>
          <dt>{t('keyLine')}</dt>
          <dd className="keys">
            <kbd>{t('keyShift')}</kbd>
            <kbd>{enter}</kbd>
          </dd>
        </div>
        <div>
          <dt>{t('keyMention')}</dt>
          <dd className="keys">
            <kbd>@</kbd>
          </dd>
        </div>
        <div>
          <dt>{t('keyRecall')}</dt>
          <dd className="keys">
            <kbd>↑</kbd>
          </dd>
        </div>
      </dl>
    </section>
  );
}

function download(yaml: string): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([yaml], { type: 'text/yaml' }));
  link.download = 'deskterity.yaml';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

interface FileProps extends Pick<Props, 'settings' | 'send'> {
  /** The text that the person changed. Null when it is the one of the file. */
  yaml: string | null;
  onChange: (yaml: string | null) => void;
  /** The file changed since the person started to write. */
  isLate: boolean;
}

/** The same configuration as text, for the people who prefer it. */
function ConfigFile({ settings, send, yaml, onChange, isLate }: FileProps) {
  const { t } = usePreferences();
  return (
    <section>
      <h3>{t('configFile')}</h3>
      <p className="hint">
        {t('configFileHelp')} {settings.file}
        <br />
        {t('newToolsOff')}
      </p>
      <textarea
        className="yaml"
        rows={14}
        spellCheck={false}
        aria-label={t('configFile')}
        value={yaml ?? settings.yaml}
        onChange={({ target }) => onChange(target.value === settings.yaml ? null : target.value)}
      />
      {isLate && (
        <p className="problem" role="alert">
          {t('configLate')}
        </p>
      )}
      <div className="actions">
        <button className="button" onClick={() => download(settings.yaml)}>
          {t('exportFile')}
        </button>
        {yaml !== null && (
          <button className="button" onClick={() => onChange(null)}>
            {t('configAgain')}
          </button>
        )}
        <button
          className="button"
          disabled={yaml === null}
          onClick={() => yaml !== null && send({ type: 'import', yaml })}
        >
          {t('saveText')}
        </button>
      </div>
    </section>
  );
}

export function Settings(props: Props) {
  const { error, config, settings, providers, tools, direct, voices, start, onImport, send } =
    props;
  const { onClose } = props;
  const { expert, t } = usePreferences();
  const dialog = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [part, setPart] = useState<Part>(settings.problem === null ? start : 'roles');
  const parts = partsHere(useOnPhone(), useContext(PhonesContext) !== null);
  const [draft, setDraft] = useState(config);
  const [yaml, setYaml] = useState<string | null>(null);
  const [isLate, setIsLate] = useState(false);
  const { ask, sure } = useSure();
  const online = providers.find(({ id }) => id === 'online');

  // Another setting may be saved while the person prepares these.
  const base = useRef(config);
  useEffect(() => {
    const before = base.current;
    base.current = config;
    setDraft((one) => rebase(before, one, config));
  }, [config]);
  const known = useRef(settings.yaml);
  useEffect(() => {
    if (known.current === settings.yaml) return;
    known.current = settings.yaml;
    // Saved by the person, or changed by something else.
    setYaml((one) => (one === settings.yaml ? null : one));
    setIsLate(true);
  }, [settings.yaml]);

  const isEdited = !isSame(draft, config);
  const mayClose = (): boolean => {
    if (!isEdited && yaml === null) return true;
    ask({
      text: t('confirmLeave'),
      yes: t('leave'),
      onYes: () => dialog.current?.close(),
    });
    return false;
  };
  // In a narrow window, the names pass by on one line.
  useEffect(() => {
    dialog.current
      ?.querySelector('.settings-parts [aria-pressed="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [part]);
  const show = (next: Part): void => {
    setPart(next);
    content.current?.parentElement?.scrollTo(0, 0);
  };
  const save = (
    <button
      className="button primary"
      disabled={!isEdited}
      onClick={() => send({ type: 'configure', config: draft })}
    >
      {t('save')}
    </button>
  );

  return (
    <Window
      ref={dialog}
      title={t('settings')}
      className="settings"
      mayClose={mayClose}
      onClose={onClose}
    >
      {/* A choice between one thing is not a choice. */}
      {parts.length > 1 && (
        <div className="settings-parts" role="group" aria-label={t('settings')}>
          {parts.map((one) => (
            <button
              key={one}
              type="button"
              aria-pressed={one === part}
              data-edited={
                isEdited &&
                one ===
                  (isSame(draft.wishes, config.wishes) && draft.notes === config.notes
                    ? 'roles'
                    : 'wishes')
              }
              onClick={() => show(one)}
            >
              {t(PARTS[one])}
            </button>
          ))}
        </div>
      )}
      <div className="settings-part" ref={content}>
        <h3>{t(PARTS[part])}</h3>
        {part === 'display' && <Display />}
        {part === 'work' && <WorkSettings config={config} send={send} />}
        {part === 'wishes' && (
          <>
            <Wishes
              config={draft}
              onChange={(changes) => setDraft((one) => ({ ...one, ...changes }))}
            />
            <div className="actions">{save}</div>
          </>
        )}
        {part === 'roles' && (
          <>
            {settings.problem !== null && (
              <p className="problem" role="alert">
                {t('configProblem')}
                {'\n'}
                {settings.problem}
              </p>
            )}
            <section>
              <ConfigEditor config={draft} providers={providers} onChange={setDraft} />
            </section>
            <div className="actions">
              <button
                className="button"
                onClick={() =>
                  // Only who does what: the wishes and the habits of the person stay.
                  setDraft((one) => {
                    const { choice, models, fallbacks } = suggestConfig(providers);
                    return { ...one, choice, models, fallbacks };
                  })
                }
              >
                {t('createAgain')}
              </button>
              {save}
            </div>
          </>
        )}
        {part === 'ais' && (
          <>
            <section>
              <AiHelp providers={providers} send={send} />
            </section>
            {online && (
              <section>
                <h3>{t('onlineTitle')}</h3>
                <OnlineGuide provider={online} send={send} />
              </section>
            )}
          </>
        )}
        {part === 'makers' && (
          <MakerSettings
            error={error}
            config={config}
            providers={providers}
            tools={tools}
            direct={direct}
            send={send}
          />
        )}
        {part === 'voice' && <VoiceSettings packs={voices} send={send} />}
        {part === 'phone' && <PhoneSettings send={send} />}
        {part === 'keys' && <Shortcuts />}
        {part === 'data' && (
          <>
            <section>
              <p className="hint">{t('importTalksHelp')}</p>
              <div className="acts">
                <button className="button" onClick={onImport}>
                  {t('importTalks')}
                </button>
              </div>
            </section>
            <section>
              <p className="hint">{t('dataHelp')}</p>
              <div className="acts">
                <button className="button" onClick={() => send({ type: 'open-data' })}>
                  {t('openData')}
                </button>
                <button className="button" onClick={() => download(settings.yaml)}>
                  {t('exportSettings')}
                </button>
                <ImportButton onText={(text) => send({ type: 'import', yaml: text })} />
              </div>
              <p className="hint version">
                Deskterity {__VERSION__}. {t('licence')}
              </p>
            </section>
            {expert && (
              <ConfigFile
                settings={settings}
                send={send}
                yaml={yaml}
                isLate={isLate && yaml !== null}
                onChange={(next) => {
                  if (yaml === null) setIsLate(false);
                  setYaml(next);
                }}
              />
            )}
          </>
        )}
      </div>
      {sure}
    </Window>
  );
}
