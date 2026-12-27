import { useEffect, useRef, useState } from 'react';
import type { Config } from '../shared/config.ts';
import {
  projectOf,
  type ClientMessage,
  type Conversation,
  type Project,
  type ProviderInfo,
  type Spent,
} from '../shared/protocol.ts';
import { formatCost, formatCount, formatPart, PROVIDER, type Bilingual, type Key } from './i18n.ts';
import {
  firstOf,
  modelColor,
  modelName,
  totalOf,
  usageOf,
  type Paying,
  type UsageRow,
} from './model.ts';
import { usePreferences } from './preferences.tsx';
import { QuotaCards } from './QuotaCards.tsx';
import { Window } from './Window.tsx';

/** The money of the quotas follows the work while the window is open. */
const LOOK_AGAIN_MS = 30_000;

type Scope = 'conversation' | 'project' | 'all';
const SCOPE: Record<Scope, Key> = {
  conversation: 'thisConversation',
  project: 'thisProject',
  all: 'everything',
};
const PAYING: Record<Paying, Bilingual> = {
  subscription: { fr: 'Abonnement', en: 'Subscription' },
  api: { fr: 'Clé API', en: 'API key' },
  free: { fr: 'Gratuit, sur ton ordinateur', en: 'Free, on your computer' },
  online: { fr: 'Compte Ollama', en: 'Ollama account' },
  unknown: { fr: '', en: '' },
};

/** What the work would cost with a key, and what the person really pays. */
function Totals({ rows }: { rows: UsageRow[] }) {
  const { language, t } = usePreferences();
  const { api, paid, covered, tokens, unpriced } = totalOf(rows);
  return (
    <dl className="totals">
      <div>
        <dt>{t('withApi')}</dt>
        <dd>{formatCost(api, language)}</dd>
        <p className="hint">
          {t('withApiHelp')}
          {unpriced.length > 0 && (
            <>
              {' '}
              <b>
                {t('unpriced')} {unpriced.join(', ')}.
              </b>
            </>
          )}
        </p>
      </div>
      <div>
        <dt>{t('toPay')}</dt>
        <dd>{formatCost(paid, language)}</dd>
        <p className="hint">
          {covered > 0 && `${formatCost(covered, language)} ${t('covered')} `}
          {paid > 0 && t('toPayHelp')}
          {covered === 0 && paid === 0 && t('nothingToPay')}
        </p>
      </div>
      <div>
        <dt>{t('tokens')}</dt>
        <dd>{formatCount(tokens, language)}</dd>
        <p className="hint">{t('tokensHelp')}</p>
      </div>
    </dl>
  );
}

function ByAi({ rows, hasEnergy }: { rows: UsageRow[]; hasEnergy: boolean }) {
  const { language, t } = usePreferences();
  const show = (cost: number | null, paying: Paying): string => {
    if (paying === 'free') return formatCost(0, language);
    return cost === null ? t('unknownPrice') : formatCost(cost, language);
  };
  return (
    <div className="table">
      <table>
        <thead>
          <tr>
            <th>{t('ai')}</th>
            <th>{t('withApi')}</th>
            {hasEnergy && <th title={t('spentHelp')}>{t('spent')}</th>}
            <th>{t('read')}</th>
            <th title={t('reusedHelp')}>{t('reused')}</th>
            <th>{t('written')}</th>
          </tr>
        </thead>
        {rows.map((row) => (
          <tbody key={`${row.provider} ${row.paying}`}>
            <tr>
              <th>
                <i style={{ background: modelColor(row.provider, null) }} />
                {PROVIDER[row.provider].name}
                <small>{PAYING[row.paying][language]}</small>
              </th>
              <td>{show(row.cost, row.paying)}</td>
              {hasEnergy && <td>{row.energy === null ? '–' : formatPart(row.energy, language)}</td>}
              <td>{formatCount(row.input, language)}</td>
              <td>{formatCount(row.cached, language)}</td>
              <td>{formatCount(row.output, language)}</td>
            </tr>
            {row.models.map((one) => (
              <tr key={one.model} className="part">
                <th>{modelName(row.provider, one.model || null)}</th>
                <td>{show(one.cost, row.paying)}</td>
                {hasEnergy && <td />}
                <td>{formatCount(one.input, language)}</td>
                <td>{formatCount(one.cached, language)}</td>
                <td>{formatCount(one.output, language)}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

interface PartsProps {
  title: Key;
  parts: { key: string; name: string; conversations: Conversation[] }[];
  providers: ProviderInfo[];
}

/** The largest first, so that what counts is seen at once. */
function Parts({ title, parts, providers }: PartsProps) {
  const { language, t } = usePreferences();
  const [isAll, setIsAll] = useState(false);
  const lines = parts
    .map(({ key, name, conversations }) => ({
      key,
      name,
      total: totalOf(usageOf(conversations, providers)),
    }))
    .filter(({ total }) => total.tokens > 0 || total.api > 0)
    .toSorted((a, b) => b.total.api - a.total.api || b.total.tokens - a.total.tokens);
  if (lines.length === 0) return null;
  const shown = isAll ? lines : firstOf(lines);
  const hasBill = lines.some(({ total }) => total.paid > 0);
  return (
    <>
      <h3>{t(title)}</h3>
      <div className="table">
        <table>
          <thead>
            <tr>
              <th>{t('name')}</th>
              <th>{t('withApi')}</th>
              {hasBill && <th>{t('toPay')}</th>}
              <th>{t('tokens')}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(({ key, name, total }) => (
              <tr key={key}>
                <th className="long">{name}</th>
                <td>
                  {total.api === 0 && total.unpriced.length > 0
                    ? t('unknownPrice')
                    : formatCost(total.api, language)}
                </td>
                {hasBill && <td>{formatCost(total.paid, language)}</td>}
                <td>{formatCount(total.tokens, language)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {shown.length < lines.length && (
        <button className="button" onClick={() => setIsAll(true)}>
          {t('showAll')} ({lines.length})
        </button>
      )}
    </>
  );
}

interface Props {
  conversations: Conversation[];
  projects: Project[];
  providers: ProviderInfo[];
  current: Conversation | undefined;
  spent: Spent[] | null;
  config: Config | null;
  send: (message: ClientMessage) => unknown;
  onClose: () => void;
}

export function Usage(props: Props) {
  const { conversations, projects, providers, current, spent, config, send, onClose } = props;
  const { t } = usePreferences();
  const dialog = useRef<HTMLDialogElement>(null);
  const [wanted, setScope] = useState<Scope>(current ? 'conversation' : 'all');
  const scope = current ? wanted : 'all';
  useEffect(() => {
    const look = (): unknown => send({ type: 'spending' });
    look();
    const timer = setInterval(look, LOOK_AGAIN_MS);
    return () => clearInterval(timer);
  }, []);

  const inProject = conversations.filter(
    (one) => current !== undefined && projectOf(one) === projectOf(current),
  );
  const chosen = scope === 'all' ? conversations : scope === 'project' ? inProject : [current];
  const shown = chosen.filter((one) => one !== undefined);
  const rows = usageOf(shown, providers);
  return (
    <Window ref={dialog} title={t('usage')} className="wide" onClose={onClose}>
      <h3>{t('yourQuotas')}</h3>
      <QuotaCards providers={providers} spent={spent} config={config} send={send} />
      <h3>{t('inDeskterity')}</h3>
      {current && (
        <div className="segments">
          {(['conversation', 'project', 'all'] as const).map((one) => (
            <button
              key={one}
              type="button"
              aria-pressed={one === scope}
              onClick={() => setScope(one)}
            >
              {t(SCOPE[one])}
            </button>
          ))}
        </div>
      )}
      {rows.length === 0 ? (
        <p className="hint">{t('noUsage')}</p>
      ) : (
        <>
          <Totals rows={rows} />
          <ByAi rows={rows} hasEnergy={scope === 'conversation'} />
        </>
      )}
      {scope === 'project' && (
        <Parts
          title="byConversation"
          providers={providers}
          parts={inProject.map((one) => ({ key: one.id, name: one.title, conversations: [one] }))}
        />
      )}
      {scope === 'all' && (
        <Parts
          title="byProject"
          providers={providers}
          parts={projects.map(({ folder, name }) => ({
            key: folder,
            name,
            conversations: conversations.filter((one) => projectOf(one) === folder),
          }))}
        />
      )}
      {scope === 'all' && <p className="hint">{t('usageDeleted')}</p>}
    </Window>
  );
}
