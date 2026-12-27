import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  canJudge,
  isForComputer,
  type ActivityKind,
  type Conversation,
  type Pending,
} from '../shared/protocol.ts';
import { copyText } from './clipboard.ts';
import { explain, leavesProject } from './explain.ts';
import { Face } from './Face.tsx';
import { formatCost, PURPOSE, TASK, type Key } from './i18n.ts';
import { Icon } from './Icon.tsx';
import { brandOf, faceOfAgent } from './model.ts';
import { useOnPhone } from './phone.ts';
import { usePreferences } from './preferences.tsx';
import type { SendMessage } from './server.ts';

type Ask = Extract<Pending, { type: 'question' }>;
type Permission = Extract<Pending, { type: 'permission' }>;
type Help = Extract<Pending, { type: 'errand' }>;

/** How the wish begins. The name of the file ends it. */
const WANTS: Partial<Record<ActivityKind, Key>> = {
  write: 'wantsWrite',
  edit: 'wantsEdit',
  run: 'wantsRun',
  read: 'wantsRead',
  search: 'wantsSearch',
  web: 'wantsWeb',
  setup: 'wantsSetup',
};

const CALM_MS = 500;
const RETRY_MS = 4000;

/**
 * A second click meant for the former question must not answer the next one, that nobody read.
 * `answer` gives false when the message could not leave.
 */
function useOnce(step: unknown): [boolean, (answer: () => boolean) => void] {
  const since = useRef(Infinity);
  const [isSent, setIsSent] = useState(false);
  useEffect(() => {
    since.current = performance.now();
  }, [step]);
  useEffect(() => {
    if (!isSent) return undefined;
    // Still there: the answer was lost on the way.
    const timer = setTimeout(() => setIsSent(false), RETRY_MS);
    return () => clearTimeout(timer);
  }, [isSent]);
  return [
    isSent,
    (answer) => {
      if (isSent || performance.now() - since.current < CALM_MS) return;
      if (answer()) setIsSent(true);
    },
  ];
}

interface AskFormProps {
  pending: Ask;
  onAnswer: (answers: Record<string, string>) => boolean;
}

function AskForm({ pending, onAnswer }: AskFormProps) {
  const { t } = usePreferences();
  const isAway = useOnPhone() && isForComputer(pending);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [own, setOwn] = useState('');
  const [isSent, once] = useOnce(step);
  const item = pending.items[step];
  if (!item) return null;
  const isLast = step === pending.items.length - 1;

  const finish = (answer: string): void => {
    const all = { ...answers, [item.question]: answer };
    if (isLast) return once(() => onAnswer(all));
    setAnswers(all);
    setStep(step + 1);
    setPicked([]);
    setOwn('');
  };
  const back = (): void => {
    setStep(step - 1);
    setPicked([]);
    setOwn(answers[pending.items[step - 1]?.question ?? ''] ?? '');
  };
  const choose = (label: string): void => {
    if (!item.multiSelect) return isLast ? finish(label) : once(() => (finish(label), false));
    setPicked(picked.includes(label) ? picked.filter((p) => p !== label) : [...picked, label]);
  };
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const answer = [...picked, own.trim()].filter(Boolean).join(', ');
    if (answer) finish(answer);
  };

  return (
    <>
      <h2>{item.question}</h2>
      {pending.items.length > 1 && (
        <p className="hint">
          {step + 1} / {pending.items.length}
        </p>
      )}
      {item.isSecret && <p className="hint">{t(isAway ? 'onComputerOnly' : 'secretHelp')}</p>}
      <div className="choices">
        {item.options.map(({ label, description }) => (
          <button
            key={label}
            onClick={() => choose(label)}
            aria-pressed={item.multiSelect ? picked.includes(label) : undefined}
          >
            <b>{label}</b>
            <span>{description}</span>
          </button>
        ))}
      </div>
      <form className="line" onSubmit={submit}>
        <input
          value={own}
          onChange={(event) => setOwn(event.target.value)}
          type={item.isSecret ? 'password' : 'text'}
          autoComplete="off"
          aria-label={t(item.isSecret ? 'pasteKey' : 'ownAnswer')}
          placeholder={t(item.isSecret ? 'pasteKey' : 'ownAnswer')}
        />
        {step > 0 && (
          <button type="button" className="button" onClick={back}>
            {t('back')}
          </button>
        )}
        <button
          className="button primary"
          disabled={isSent || isAway || (picked.length === 0 && !own.trim())}
        >
          {t(isLast ? 'answer' : 'next')}
        </button>
      </form>
    </>
  );
}

interface PermissionFormProps {
  pending: Permission;
  folder: string;
  /** The AI can judge by itself, instead of asking each time. */
  canRelax: boolean;
  onDecide: (decision: 'once' | 'always' | 'judge' | 'refuse', reason?: string) => boolean;
}

const baseName = (path: string): string => path.split(/[\\/]/).at(-1) ?? path;

function PermissionForm({ pending, folder, canRelax, onDecide }: PermissionFormProps) {
  const { expert, language, t } = usePreferences();
  const { kind, title, lines, note, isReading, replaces } = pending;
  const [isSent, once] = useOnce(pending.id);
  const isAway = useOnPhone() && isForComputer(pending);
  /** Null until the person wants to say what to do instead. */
  const [reason, setReason] = useState<string | null>(null);
  const isRun = kind === 'run';
  const isFile = kind === 'write' || kind === 'edit' || kind === 'read';
  const { purposes, isClear } = isRun ? explain(title) : { purposes: [], isClear: true };
  const known = purposes.length === 0 && isReading ? (['look'] as const) : purposes;
  const [first, ...others] = known.map((purpose) => PURPOSE[purpose].want[language]);
  const wish =
    pending.price !== undefined
      ? t('wantsPay')
      : pending.isApp
        ? t('wantsApp')
        : first !== undefined
          ? t('wants').replace('{what}', first)
          : t(replaces ? 'wantsReplace' : (WANTS[kind] ?? 'wantsOther')).replace(
              '{file}',
              title.split(', ').map(baseName).join(', '),
            );
  const isDoubtful = isRun && !isReading && !isClear;
  return (
    <>
      <h2>{wish}</h2>
      {note && <blockquote>{note}</blockquote>}
      {pending.isFirst && <p>{t('firstRun')}</p>}
      {isReading && <p>{t('onlyLooks')}</p>}
      {replaces && <p className="loses">{t('replaces')}</p>}
      {purposes.includes('discard') && <p className="loses">{t('discards')}</p>}
      {others.length > 0 && <p>{t('wantsAlso').replace('{what}', others.join(', '))}</p>}
      {isRun && leavesProject(title, folder) && <p>{t('leavesProject')}</p>}
      {pending.price !== undefined && (
        <p>
          {t('priceAbout')} <b>{formatCost(pending.price, language)}</b>. {t('priceHelp')}
        </p>
      )}
      {/* An address or some words to look for are clear by themselves. */}
      {!isRun && !isFile && <pre className="request">{title}</pre>}
      {(isRun || isFile || lines.length > 0) && (
        <details className="proof" open={expert || isDoubtful || kind === 'setup'}>
          <summary>{t(isRun ? 'seeCommand' : 'seeContent')}</summary>
          {(isRun || isFile) && <pre className="request">{title}</pre>}
          {lines.length > 0 && (
            <ol className="request lines">
              {lines.map(({ mark, text }, index) => (
                <li
                  key={index}
                  className={mark === '+' ? 'added' : mark === '-' ? 'removed' : undefined}
                >
                  {text || ' '}
                </li>
              ))}
            </ol>
          )}
        </details>
      )}
      {kind === 'setup' && <p className="hint">{t(isAway ? 'onComputerOnly' : 'setupTrust')}</p>}
      {isDoubtful && <p className="hint">{t('commandHelp')}</p>}
      {reason !== null ? (
        <form
          className="decide"
          onSubmit={(event) => {
            event.preventDefault();
            once(() => onDecide('refuse', reason.trim()));
          }}
        >
          <input
            autoFocus
            value={reason}
            maxLength={2000}
            onChange={(event) => setReason(event.target.value)}
            onKeyDown={({ key }) => key === 'Escape' && setReason(null)}
            aria-label={t('refuseReason')}
            placeholder={t('refuseReason')}
          />
          <button className="button primary" disabled={isSent || !reason.trim()}>
            {t('refuse')}
          </button>
          <button type="button" className="button" onClick={() => setReason(null)}>
            {t('back')}
          </button>
        </form>
      ) : (
        <div className="decide">
          <button
            className="button primary"
            disabled={isSent || isAway}
            onClick={() => once(() => onDecide('once'))}
          >
            {t(pending.isFirst ? 'allowHere' : pending.canRemember ? 'allowOnce' : 'allow')}
          </button>
          <button
            className="button"
            disabled={isSent}
            onClick={() => once(() => onDecide('refuse'))}
          >
            {t('refuse')}
          </button>
          <button className="quiet" disabled={isSent} onClick={() => setReason('')}>
            {t('refuseWhy')}
          </button>
          {pending.canRemember && (
            <button
              className="quiet"
              disabled={isSent}
              title={t('allowAlwaysHelp')}
              onClick={() => once(() => onDecide('always'))}
            >
              {t(isRun ? 'allowAlwaysRun' : 'allowAlways')}
            </button>
          )}
          {canRelax && canJudge(pending) && (
            <button
              className="quiet"
              disabled={isSent}
              title={t('judgeHelp')}
              onClick={() => once(() => onDecide('judge'))}
            >
              {t('judge')}
            </button>
          )}
        </div>
      )}
    </>
  );
}

/** The person makes it in the Gemini app: Deskterity prepares it and takes the result. */
function ErrandForm({ pending, onRefuse }: { pending: Help; onRefuse: () => void }) {
  const { t } = usePreferences();
  const [isCopied, setIsCopied] = useState(false);
  const isVideo = pending.task === 'video';
  return (
    <>
      <h2>{t(isVideo ? 'errandVideo' : 'errandImage')}</h2>
      <ol className="steps">
        <li>
          <a
            className="button primary"
            href="https://gemini.google.com/app"
            target="_blank"
            rel="noreferrer"
            onClick={() => {
              void copyText(pending.prompt).then(setIsCopied);
            }}
          >
            {t('errandOpen')}
          </a>
          {isCopied && <span className="hint"> {t('errandCopied')}</span>}
        </li>
        {pending.images.length > 0 && (
          <li>
            {t('errandImages')} {pending.images.join(', ')}
          </li>
        )}
        <li>{t('errandPaste')}</li>
        <li>{t(isVideo ? 'errandSaveVideo' : 'errandSaveImage')}</li>
      </ol>
      <pre className="request preview">{pending.prompt}</pre>
      <p className="hint" role="status">
        {t('errandWait')} {pending.file}
      </p>
      <div>
        <button type="button" className="button" onClick={onRefuse}>
          {t('errandRefuse')}
        </button>
      </div>
    </>
  );
}

/** The work stands still until the person answers. It takes the place of the message to write. */
export function Question({
  conversation,
  send,
}: {
  conversation: Conversation;
  send: SendMessage;
}) {
  const { language, t } = usePreferences();
  const [pending] = conversation.pending;
  if (!pending) return null;
  const agent = conversation.agents.find(({ id }) => id === pending.agentId);
  const face = faceOfAgent(conversation, agent ?? { model: null });
  const { approvals } = conversation;
  const brand = brandOf(conversation, agent ?? {});
  const canRelax = approvals === 'ask' || approvals === 'edits';
  const target = { conversationId: conversation.id, pendingId: pending.id };
  return (
    <section className="question" aria-live="assertive">
      <header>
        <Face brand={brand} seat={agent?.job ?? 'lead'} pose="ask" color={face.color} />
        <b style={{ background: face.color }}>{face.name}</b>
        {agent?.job && <span>{TASK[agent.job][language]}</span>}
        {conversation.pending.length > 1 && <span>1 / {conversation.pending.length}</span>}
        <button
          type="button"
          className="quiet"
          onClick={() => send({ type: 'stop', conversationId: conversation.id })}
        >
          <Icon name="stop" />
          {t('stop')}
        </button>
      </header>
      {pending.type === 'question' ? (
        <AskForm
          key={pending.id}
          pending={pending}
          onAnswer={(answers) => send({ type: 'answer', ...target, answers })}
        />
      ) : pending.type === 'errand' ? (
        <ErrandForm
          key={pending.id}
          pending={pending}
          onRefuse={() => send({ type: 'decide', ...target, decision: 'refuse' })}
        />
      ) : (
        <PermissionForm
          key={pending.id}
          pending={pending}
          folder={conversation.folder}
          canRelax={canRelax}
          onDecide={(decision, reason) =>
            send({ type: 'decide', ...target, decision, ...(reason ? { reason } : {}) })
          }
        />
      )}
    </section>
  );
}
