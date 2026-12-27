import { useState } from 'react';
import {
  fromRef,
  isAi,
  makersFor,
  PAINTERS,
  toolOf,
  toolRef,
  type Config,
} from '../shared/config.ts';
import type { ClientMessage, ErrorCode, ProviderInfo, Task, ToolInfo } from '../shared/protocol.ts';
import {
  canMake,
  DIRECT,
  faceOf,
  GEMINI_APP,
  GOOGLE_API,
  isMedia,
  MEDIA,
  OWN_CARD,
  SERVICES,
  type MediaTask,
} from '../shared/services.ts';
import { ModelSelect } from './ConfigEditor.tsx';
import { OwnCard } from './FilmInstall.tsx';
import { DIRECT_NAME, ERROR, PROVIDER, TASK, TASK_HELP } from './i18n.ts';
import { usePreferences } from './preferences.tsx';

type Send = (message: ClientMessage) => void;

/** The AIs that can do this work by themselves. */
export const ableFor = (task: 'lead' | Task, providers: ProviderInfo[]): ProviderInfo[] =>
  isMedia(task)
    ? providers.filter(({ id }) => task === 'image' && PAINTERS.some((one) => one === id))
    : providers;

interface OptionsProps {
  task: Task;
  value: string | undefined;
  tools: ToolInfo[];
}

/** What is not an AI, among those who can do this work. */
export function MakerOptions({ task, value, tools }: OptionsProps) {
  const { language, t } = usePreferences();
  const tool = toolOf(value);
  const fit = (one: ToolInfo): boolean => isMedia(task) && canMake(task, one);
  const known = tools.toSorted((a, b) => Number(fit(b)) - Number(fit(a)));
  const services = SERVICES.filter(
    ({ id, url, makes }) =>
      isMedia(task) &&
      makes.includes(task) &&
      !tools.some(({ name, target }) => name === id || target === url),
  );
  const direct = DIRECT.filter(({ makes }) => isMedia(task) && makes.includes(task));
  const isMissing =
    tool !== undefined &&
    !known.some(({ name }) => name === tool) &&
    !services.some(({ id }) => id === tool);
  return (
    <>
      {[false, true].map((isGoogle) => {
        const some = direct.filter(({ ref }) => (ref !== OWN_CARD) === isGoogle);
        return (
          some.length > 0 && (
            <optgroup key={String(isGoogle)} label={isGoogle ? 'Google' : t('ownCard')}>
              {some.map(({ ref }) => (
                <option key={ref} value={ref}>
                  {DIRECT_NAME[ref]?.[language] ?? ref}
                </option>
              ))}
            </optgroup>
          )
        );
      })}
      {(known.length > 0 || isMissing) && (
        <optgroup label={t('seatTools')}>
          {known.map(({ name }) => (
            <option key={name} value={toolRef(name)}>
              {faceOf(name).name}
            </option>
          ))}
          {isMissing && <option value={value}>{faceOf(tool).name}</option>}
        </optgroup>
      )}
      {services.length > 0 && (
        <optgroup label={t('seatServices')}>
          {services.map(({ id, name }) => (
            <option key={id} value={toolRef(id)}>
              {name}
            </option>
          ))}
        </optgroup>
      )}
    </>
  );
}

/** The key of Google. It goes to Deskterity only, and no AI sees it. */
function GoogleKey({ isKnown, send }: { isKnown: boolean; send: Send }) {
  const { t } = usePreferences();
  const [key, setKey] = useState('');
  if (isKnown)
    return (
      <p className="hint">
        {t('keyReady')}{' '}
        <button
          type="button"
          className="button"
          onClick={() => send({ type: 'set-key', service: GOOGLE_API, key: null })}
        >
          {t('keyRemove')}
        </button>
      </p>
    );
  const save = (): void => {
    if (key.trim()) send({ type: 'set-key', service: GOOGLE_API, key });
    setKey('');
  };
  return (
    <div className="key">
      <p className="hint">
        {t('keyHelp')}{' '}
        <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">
          {t('keyCreate')}
        </a>
      </p>
      <p className="hint">
        {t('keyCredit')}{' '}
        <a
          href="https://aistudio.google.com/learn/claim-google-ai-plan-credits-in-ai-studio"
          target="_blank"
          rel="noreferrer"
        >
          {t('keyClaim')}
        </a>
      </p>
      <div className="line">
        <input
          type="password"
          autoComplete="off"
          aria-label={t('pasteKey')}
          placeholder={t('pasteKey')}
          value={key}
          onChange={(event) => setKey(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            // It may stand inside a larger form.
            event.preventDefault();
            save();
          }}
        />
        <button type="button" className="button" disabled={!key.trim()} onClick={save}>
          {t('keySave')}
        </button>
      </div>
    </div>
  );
}

interface StateProps {
  value: string | undefined;
  tools: ToolInfo[];
  direct: string[];
  send: Send;
}

/** What is still missing before it can work, with the button that solves it. */
export function MakerState({ value, tools, direct, send }: StateProps) {
  const { t } = usePreferences();
  if (value === GOOGLE_API) return <GoogleKey isKnown={direct.includes(value)} send={send} />;
  if (value === OWN_CARD) return <OwnCard isReady={direct.includes(value)} send={send} />;
  if (value === GEMINI_APP) return <p className="hint">{t('appHelp')}</p>;
  const name = toolOf(value);
  if (name === undefined) return null;
  const tool = tools.find((one) => one.name === name);
  const service = SERVICES.find(({ id }) => id === name);
  switch (tool?.status) {
    case 'ready':
      return <p className="hint">{t('seatReady')}</p>;
    case 'connecting':
      return <p className="hint">{t('seatConnecting')}</p>;
    case 'login':
      return (
        <p className="hint">
          {t('seatLogin')}{' '}
          {tool.loginUrl !== null && (
            <a className="button" href={tool.loginUrl} target="_blank" rel="noreferrer">
              {t('signIn')}
            </a>
          )}
        </p>
      );
    case 'failed':
      return (
        <p className="problem">
          {t('seatFailed')}{' '}
          <button
            type="button"
            className="button"
            onClick={() => send({ type: 'retry-tool', name })}
          >
            {t('retry')}
          </button>
        </p>
      );
    default:
      if (!tool && !service) return <p className="problem">{t('seatGone')}</p>;
      return (
        <p className="hint">
          {t('seatOff')}{' '}
          <button
            type="button"
            className="button"
            onClick={() =>
              tool
                ? send({ type: 'switch-tool', name, isOn: true })
                : service && send({ type: 'add-tool', text: service.url, name })
            }
          >
            {t('seatConnect')} {faceOf(name).name}
          </button>
        </p>
      );
  }
}

/** What the person just tried, and did not work. The dialog hides the notice of the page. */
const PROBLEMS: Record<string, ErrorCode[]> = {
  [OWN_CARD]: ['films-not-found'],
  [GOOGLE_API]: ['key-refused', 'service-unreachable'],
};

interface SettingsProps {
  error: ErrorCode | null;
  config: Config;
  providers: ProviderInfo[];
  tools: ToolInfo[];
  direct: string[];
  send: Send;
}

/** Who makes the images, the videos and the sounds, for every agent. */
export function MakerSettings(props: SettingsProps) {
  const { error, config, providers, tools, direct, send } = props;
  const { language, t } = usePreferences();
  const change = (task: MediaTask, ref: string | undefined): void => {
    const { [task]: _, ...others } = config.models;
    const models = { ...others, ...(ref === undefined ? {} : { [task]: ref }) };
    send({ type: 'configure', config: { ...config, models } });
  };
  // The person sees who will do it before asking.
  const auto = (task: MediaTask): string => {
    const [first] = makersFor(task, { providers, tools, direct });
    if (first === undefined) return t('makerNobody');
    const name = isAi(first)
      ? PROVIDER[fromRef(first).provider].name
      : (DIRECT_NAME[first]?.[language] ?? faceOf(toolOf(first) ?? first).name);
    return `${t('makerAuto')} (${name})`;
  };
  return (
    <section>
      <p className="hint">{t('makersHelp')}</p>
      {MEDIA.map((task) => {
        const value = config.models[task];
        return (
          <div className="maker" key={task}>
            <label>
              <span title={TASK_HELP[task][language]}>{TASK[task][language]}</span>
              <ModelSelect
                providers={ableFor(task, providers)}
                value={value}
                isOptional
                empty={auto(task)}
                onChange={(ref) => change(task, ref)}
              >
                <MakerOptions task={task} value={value} tools={tools} />
              </ModelSelect>
            </label>
            {value !== undefined && !isAi(value) && (
              <MakerState value={value} tools={tools} direct={direct} send={send} />
            )}
            {error !== null && PROBLEMS[value ?? '']?.includes(error) && (
              <p className="problem" role="alert">
                {ERROR[error][language]}
              </p>
            )}
          </div>
        );
      })}
    </section>
  );
}
