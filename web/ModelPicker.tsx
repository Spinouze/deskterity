import { planOf, toRef, fromRef } from '../shared/config.ts';
import {
  DEFAULT_MODEL,
  type Choice,
  type Conversation,
  type ProviderInfo,
} from '../shared/protocol.ts';
import { ModelSelect } from './ConfigEditor.tsx';
import { modelLabel } from './model.ts';
import { usePreferences } from './preferences.tsx';

interface Props {
  conversation: Conversation;
  providers: ProviderInfo[];
  onChoose: (choice: Pick<Choice, 'provider' | 'model' | 'isAuto'>) => void;
}

/** What the person chose last, even when it waits for the end of the work. */
export const wantedOf = ({ next, ...conversation }: Conversation) => ({
  provider: next?.provider ?? conversation.provider,
  model: next?.model ?? conversation.model,
  effort: next?.effort ?? conversation.effort,
  approvals: next?.approvals ?? conversation.approvals,
  isAuto: next?.isAuto ?? conversation.isAuto === true,
  accounts: next?.accounts ?? conversation.accounts ?? {},
});

/** Who will lead, by the name that the person knows. */
export function leadName(conversation: Conversation, providers: ProviderInfo[]): string {
  const { provider, model } = wantedOf(conversation);
  const isHere = provider === conversation.provider && model === conversation.model;
  // The usual model of an AI gets its name once it works.
  const real = isHere && model === DEFAULT_MODEL ? conversation.agents[0]?.model : undefined;
  return modelLabel(providers, { provider, model: real ?? model }, '').replace(/, $/, '');
}

/** The team, as the person wants it for the next message. */
export function wantedTeam(conversation: Conversation): ReturnType<typeof planOf> {
  const { staff } = conversation.next ?? {};
  const { provider, model, effort } = wantedOf(conversation);
  const members = staff?.team.map((one) => ({ ...one, sessionId: null, cost: null }));
  return planOf({
    ...conversation,
    provider,
    model,
    effort,
    ...(staff && members ? { team: members, makers: staff.makers } : {}),
  });
}

/** Any AI, at any time: Auto, or the one that the person names. */
export function ModelPicker({ conversation, providers, onChoose }: Props) {
  const { t } = usePreferences();
  const { provider, model, isAuto } = wantedOf(conversation);
  const name = leadName(conversation, providers);
  return (
    <ModelSelect
      label={t('model')}
      help={t(isAuto ? 'autoHelp' : 'modelHelp')}
      providers={providers}
      value={isAuto ? undefined : toRef({ provider, model })}
      valueName={name}
      isOptional
      empty={isAuto ? `${t('auto')} (${name})` : t('auto')}
      onChange={(ref) => {
        if (ref === undefined) return onChoose({ isAuto: true });
        const { provider: brand, model: id } = fromRef(ref);
        onChoose({ provider: brand, model: id });
      }}
    />
  );
}
