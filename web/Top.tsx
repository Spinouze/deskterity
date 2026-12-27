import { useState, type ReactNode } from 'react';
import type { Config } from '../shared/config.ts';
import {
  levelsOf,
  type Choice,
  type Conversation,
  type Project,
  type ProviderInfo,
} from '../shared/protocol.ts';
import { AccountSelects } from './Accounts.tsx';
import { seenWith } from './accounts.ts';
import { AnswersSelect, ApprovalsSelect, EffortSelect } from './ConfigEditor.tsx';
import { formatCost, formatPercent, TASK } from './i18n.ts';
import { Icon } from './Icon.tsx';
import { ManageConversation } from './Manage.tsx';
import { faceOfAgent, fullnessOf, totalOf, usageOf } from './model.ts';
import { ModelPicker, wantedOf } from './ModelPicker.tsx';
import { useOnPhone } from './phone.ts';
import { usePreferences } from './preferences.tsx';
import { Quotas } from './Quotas.tsx';
import type { SendMessage } from './server.ts';

interface TopProps {
  projects: Project[];
  onMove: (conversation: Conversation, folder: string) => void;
  onDelete: (conversation: Conversation) => void;
  onArchive: (conversation: Conversation) => void;
  providers: ProviderInfo[];
  conversation: Conversation | undefined;
  send: SendMessage;
  onMenu: () => void;
  isMenuOpen: boolean;
  /** The questions of the other conversations. */
  waiting: number;
  onStaff: () => void;
  config: Config | null;
  children?: ReactNode;
}

/** The bar above a conversation: its name, who leads it, and how. */
export function Top({
  projects,
  onMove,
  onDelete,
  onArchive,
  providers,
  conversation,
  send,
  onMenu,
  onStaff,
  config,
  isMenuOpen,
  waiting,
  children,
}: TopProps) {
  const { expert, language, t } = usePreferences();
  const isOnPhone = useOnPhone();
  const [isManaging, setIsManaging] = useState(false);
  /** In a narrow window, the choices of the conversation only come when asked for. */
  const [isUnfolded, setIsUnfolded] = useState(false);
  const { paid } = totalOf(conversation ? usageOf([conversation], providers) : []);
  const fullness = conversation ? fullnessOf(conversation) : null;
  const wanted = conversation && wantedOf(conversation);
  // Two subscriptions do not always have the same models, nor the same quota left.
  const seen = seenWith(providers, wanted);
  const mates = (conversation?.agents ?? []).flatMap(({ job, ...agent }) =>
    job && conversation
      ? [{ ...faceOfAgent(conversation, agent), id: agent.id, job: TASK[job][language] }]
      : [],
  );
  const adjust = (choice: Omit<Choice, 'staff'>): void => {
    if (!conversation || !wanted) return;
    const { approvals, effort } = wanted;
    send({ type: 'adjust', conversationId: conversation.id, approvals, effort, ...choice });
  };
  return (
    <header className="top">
      <button
        className="quiet menu"
        aria-label={t('menu')}
        aria-expanded={isMenuOpen}
        onClick={onMenu}
      >
        <Icon name="menu" />
        {waiting > 0 && <span className="badge">{waiting}</span>}
      </button>
      {conversation && (
        <>
          <b className="subject">{conversation.title}</b>
          <button
            className="quiet unfold"
            aria-label={t('options')}
            title={t('options')}
            aria-expanded={isUnfolded}
            onClick={() => setIsUnfolded(!isUnfolded)}
          >
            <Icon name="settings" />
          </button>
        </>
      )}
      {children}
      <Quotas providers={seen} />
      {conversation && wanted && (
        <div className="about" data-open={isUnfolded || undefined}>
          {expert && fullness !== null && (
            <span title={t('length')}>
              {t('lengthShort')} {formatPercent(fullness, language)}
            </span>
          )}
          {paid > 0 && (
            <span title={t('toPayHelp')}>
              <b>{formatCost(paid, language)}</b> {t('toPay').toLowerCase()}
            </span>
          )}
          <label>
            <small>{t(mates.length > 0 ? 'lead' : 'model')}</small>
            <ModelPicker conversation={conversation} providers={seen} onChoose={adjust} />
          </label>
          <AccountSelects
            providers={providers}
            used={[wanted.provider, ...(conversation.team ?? []).map((one) => one.provider)]}
            chosen={wanted.accounts}
            onChange={(accounts) => adjust({ accounts })}
          />
          <label>
            <small>{t('effort')}</small>
            <EffortSelect
              value={wanted.effort}
              levels={levelsOf(
                seen.find(({ id }) => id === wanted.provider)?.models ?? [],
                wanted.model,
              )}
              onChange={(effort) => adjust({ effort })}
            />
          </label>
          {config && !isOnPhone && (
            <label className="style">
              <small>{t('answersShort')}</small>
              <AnswersSelect
                value={config.answers}
                onChange={(answers) => send({ type: 'configure', config: { ...config, answers } })}
              />
            </label>
          )}
          <label>
            <small>{t('approvals')}</small>
            <ApprovalsSelect
              value={wanted.approvals}
              onChange={(approvals) => adjust({ approvals })}
            />
          </label>
          <button
            className="quiet"
            title={
              mates.map(({ name, job }) => `${name}, ${job.toLowerCase()}`).join('\n') ||
              t('staffHelp')
            }
            onClick={onStaff}
          >
            <Icon name="team" />
            {t('team')}
            {mates.length > 0 && (
              <span className="colors" aria-hidden="true">
                {mates.map(({ id, color }) => (
                  <i key={id} style={{ background: color }} />
                ))}
              </span>
            )}
          </button>
          <button className="quiet" onClick={() => setIsManaging(true)}>
            <Icon name="manage" />
            {t('manage')}
          </button>
        </div>
      )}
      {conversation && isManaging && (
        <ManageConversation
          conversation={conversation}
          projects={projects}
          send={send}
          onMove={onMove}
          onDelete={onDelete}
          onArchive={onArchive}
          onClose={() => setIsManaging(false)}
        />
      )}
    </header>
  );
}
