import type { ReactNode } from 'react';
import { fromRef, isAi, ROUTED, toRef, type Config } from '../shared/config.ts';
import {
  ANSWERS,
  APPROVALS,
  DEFAULT_MODEL,
  effortFor,
  LEVELS,
  PROVIDER_IDS,
  type Answers,
  type Approvals,
  type Effort,
  type Level,
  type ProviderId,
  type ProviderInfo,
} from '../shared/protocol.ts';
import { ANSWER, APPROVAL, EFFORT, PROVIDER, TASK } from './i18n.ts';
import { modelLabel } from './model.ts';
import { useOnPhone } from './phone.ts';
import { usePreferences } from './preferences.tsx';
import { useSure } from './Sure.tsx';

interface SelectProps<T> {
  value: T;
  onChange: (value: T) => void;
}

export function ApprovalsSelect({ value, onChange }: SelectProps<Approvals>) {
  const { language, t } = usePreferences();
  const { ask, sure } = useSure();
  const isOnPhone = useOnPhone();
  // To let the agents do everything is decided in front of the computer.
  const modes = APPROVALS.filter((mode) => mode !== 'all' || value === 'all' || !isOnPhone);
  return (
    <>
      <select
        aria-label={t('approvals')}
        data-mode={value}
        title={APPROVAL[value].help[language]}
        value={value}
        onChange={(event) => {
          const mode = event.target.value as Approvals;
          if (mode !== 'all') return onChange(mode);
          ask({
            text: t('confirmAll'),
            yes: APPROVAL.all.name[language],
            onYes: () => onChange(mode),
          });
        }}
      >
        {modes.map((mode) => (
          <option key={mode} value={mode}>
            {APPROVAL[mode].name[language]}
          </option>
        ))}
      </select>
      {sure}
    </>
  );
}

export function AnswersSelect({ value, onChange }: SelectProps<Answers>) {
  const { language, t } = usePreferences();
  return (
    <select
      aria-label={t('answers')}
      title={ANSWER[value].help[language]}
      value={value}
      onChange={(event) => onChange(event.target.value as Answers)}
    >
      {ANSWERS.map((style) => (
        <option key={style} value={style}>
          {ANSWER[style].name[language]}
        </option>
      ))}
    </select>
  );
}

interface EffortProps extends SelectProps<Effort> {
  /** The levels of the model. All of them when several models are concerned. */
  levels?: readonly Level[];
}

export function EffortSelect({ value, onChange, levels = LEVELS }: EffortProps) {
  const { language, t } = usePreferences();
  const isFixed = levels.length === 0;
  return (
    <select
      aria-label={t('effort')}
      title={t(isFixed ? 'effortFixed' : 'effortHelp')}
      value={effortFor(value, [...levels])}
      disabled={isFixed}
      onChange={(event) => onChange(event.target.value as Effort)}
    >
      {(['auto', ...levels] as const).map((effort) => (
        <option key={effort} value={effort}>
          {EFFORT[effort][language]}
        </option>
      ))}
    </select>
  );
}

interface ModelSelectProps {
  providers: ProviderInfo[];
  value: string | undefined;
  isOptional: boolean;
  /** The words for no choice. */
  empty?: string;
  label?: string;
  help?: string;
  /** A better name for the one that is chosen. */
  valueName?: string;
  /** Also the models that only answer, and cannot work. */
  withTalkers?: boolean;
  /** Other choices, shown last. */
  children?: ReactNode;
  onChange: (ref: string | undefined) => void;
}

export function ModelSelect(props: ModelSelectProps) {
  const { providers, value, valueName, isOptional, empty, label, help } = props;
  const { withTalkers, children, onChange } = props;
  const { t } = usePreferences();
  const found = providers.filter(({ isFound }) => isFound);
  const refs = found.flatMap(({ id, models }) =>
    [
      ...(id === 'online' ? [] : [DEFAULT_MODEL]),
      // The default local model is the first: it would be there twice.
      ...models
        .slice(id === 'local' ? 1 : 0)
        .flatMap((one) => (one.onlyTalks && !withTalkers ? [] : [one.id])),
    ].map((model) => toRef({ provider: id, model })),
  );
  return (
    <select
      aria-label={label}
      title={help}
      value={value ?? ''}
      onChange={(event) => onChange(event.target.value || undefined)}
    >
      {isOptional && <option value="">{empty ?? t('sameAsDefault')}</option>}
      {value !== undefined && isAi(value) && !refs.includes(value) && (
        <option value={value}>{valueName ?? value}</option>
      )}
      {found.flatMap(({ id, models }) => {
        const own = refs
          .map((ref) => ({ ref, choice: fromRef(ref) }))
          .filter(({ choice }) => choice.provider === id);
        const isOlder = ({ choice }: (typeof own)[number]): boolean =>
          models.some((one) => one.id === choice.model && one.isOlder);
        const groups = [
          { name: PROVIDER[id].program, list: own.filter((one) => !isOlder(one)) },
          {
            name: `${PROVIDER[id].program}, ${t('olderModels').toLowerCase()}`,
            list: own.filter(isOlder),
          },
        ];
        return groups
          .filter(({ list }) => list.length > 0)
          .map(({ name, list }) => (
            <optgroup key={name} label={name}>
              {list.map(({ ref, choice }) => (
                <option key={ref} value={ref}>
                  {ref === value && valueName !== undefined
                    ? valueName
                    : modelLabel(providers, choice, t('defaultModel'))}
                </option>
              ))}
            </optgroup>
          ));
      })}
      {children}
    </select>
  );
}

interface EditorProps {
  config: Config;
  providers: ProviderInfo[];
  onChange: (config: Config) => void;
}

export function ConfigEditor({ config, providers, onChange }: EditorProps) {
  const { language, t } = usePreferences();
  const change = (changes: Partial<Config>): void => onChange({ ...config, ...changes });
  const changeModel = (
    task: (typeof ROUTED)[number] | 'default',
    ref: string | undefined,
  ): void => {
    const { [task]: _, ...others } = config.models;
    change({ models: { ...others, ...(ref ? { [task]: ref } : {}) } as Config['models'] });
  };
  const changeFallback = (index: number, id: string): void => {
    const next = config.fallbacks.with(index, id as ProviderId).filter(Boolean);
    change({ fallbacks: [...new Set(next)] });
  };

  return (
    <div className="editor">
      <label>
        {t('choice')}
        <select
          value={config.choice}
          onChange={(event) => change({ choice: event.target.value as Config['choice'] })}
        >
          <option value="auto">{t('choiceAuto')}</option>
          <option value="default">{t('choiceDefault')}</option>
        </select>
      </label>
      <label>
        {TASK.default[language]}
        <ModelSelect
          providers={providers}
          value={config.models.default}
          isOptional={false}
          onChange={(ref) => changeModel('default', ref)}
        />
      </label>
      {config.choice === 'auto' &&
        ROUTED.map((task) => (
          <label key={task}>
            {TASK[task][language]}
            <ModelSelect
              providers={providers}
              value={config.models[task]}
              isOptional
              onChange={(ref) => changeModel(task, ref)}
            />
          </label>
        ))}
      <label>
        {t('approvals')}
        <ApprovalsSelect value={config.approvals} onChange={(approvals) => change({ approvals })} />
      </label>
      <p className="hint">{APPROVAL[config.approvals].help[language]}</p>
      <label>
        {t('effort')}
        <EffortSelect value={config.effort} onChange={(effort) => change({ effort })} />
      </label>
      <label>
        {t('answers')}
        <AnswersSelect value={config.answers} onChange={(answers) => change({ answers })} />
      </label>
      <h4>{t('fallbacks')}</h4>
      {[...config.fallbacks, ''].slice(0, PROVIDER_IDS.length).map((id, index) => (
        <label key={id || 'next'}>
          {index + 1}
          <select
            value={id}
            onChange={(event) =>
              id
                ? changeFallback(index, event.target.value)
                : change({
                    fallbacks: [...config.fallbacks, event.target.value as ProviderId],
                  })
            }
          >
            <option value="">{t('noFallback')}</option>
            {PROVIDER_IDS.filter((one) => one === id || !config.fallbacks.includes(one)).map(
              (one) => (
                <option key={one} value={one}>
                  {PROVIDER[one].program}
                </option>
              ),
            )}
          </select>
        </label>
      ))}
    </div>
  );
}

interface ImportProps {
  onText: (yaml: string) => void;
}

export function ImportButton({ onText }: ImportProps) {
  const { t } = usePreferences();
  const choose = (): void => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.yaml,.yml';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (file) onText(await file.text());
    };
    input.click();
  };
  return (
    <button type="button" className="button" onClick={choose}>
      {t('importFile')}
    </button>
  );
}
