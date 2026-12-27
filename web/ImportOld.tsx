import { useEffect, useRef, useState } from 'react';
import type { OldConversation } from '../shared/protocol.ts';
import { counted, formatWhen, PROVIDER } from './i18n.ts';
import { usePreferences } from './preferences.tsx';
import type { SendMessage, ServerState } from './server.ts';
import { Window } from './Window.tsx';

interface Props {
  state: Pick<ServerState, 'old' | 'taking' | 'taken'>;
  send: SendMessage;
  onClose: () => void;
}

/** These apps only know one AI: its name says nothing more. */
const OWN = new Set(['Claude', 'Claude Code', 'Codex']);

interface Group {
  key: string;
  name: string;
  /** Null for those that have no folder of their own. */
  folder: string | null;
  conversations: OldConversation[];
}

/** By project, as they will be in the list. */
function groupsOf(old: OldConversation[], other: string): Group[] {
  const groups = new Map<string, Group>();
  for (const one of old) {
    const folder = one.project === null ? null : one.folder;
    const key = folder?.toLowerCase() ?? '';
    let group = groups.get(key);
    if (!group) {
      group = { key, name: one.project ?? other, folder, conversations: [] };
      groups.set(key, group);
    }
    group.conversations.push(one);
  }
  return [...groups.values()];
}

interface RowProps {
  conversation: OldConversation;
  isWanted: boolean;
  onChange: () => void;
}

function Row({ conversation, isWanted, onChange }: RowProps) {
  const { language, t } = usePreferences();
  const { title, app, provider, at, isFresh, isArchived } = conversation;
  const facts = [
    OWN.has(app) ? app : `${app} (${PROVIDER[provider].name})`,
    formatWhen(at, Date.now(), language),
    isArchived && t('archivedThere'),
    isFresh && t('maybeOpen'),
  ];
  return (
    <li>
      <label>
        <input type="checkbox" checked={isWanted} onChange={onChange} />
        <span>
          <b>{title || t('untitled')}</b>
          <small>{facts.filter(Boolean).join(', ')}</small>
        </span>
      </label>
    </li>
  );
}

/** Brings the conversations of the other apps here. */
export function ImportOld({ state, send, onClose }: Props) {
  const { language, t } = usePreferences();
  const ref = useRef<HTMLDialogElement>(null);
  const [left, setLeft] = useState<ReadonlySet<string> | null>(null);
  const [isSent, setIsSent] = useState(false);
  const { old, taking, taken } = state;
  useEffect(() => void send({ type: 'list-old' }), [send]);

  // One that may still go on elsewhere is only taken when the person says so.
  const out = left ?? new Set(old?.filter(({ isFresh }) => isFresh).map(({ id }) => id));
  const toggle = (ids: string[], isWanted: boolean): void => {
    const next = new Set(out);
    for (const id of ids) {
      if (isWanted) next.delete(id);
      else next.add(id);
    }
    setLeft(next);
  };
  const wanted = (old ?? []).filter(({ id }) => !out.has(id)).map(({ id }) => id);
  const all = (old ?? []).map(({ id }) => id);

  if (isSent && taken)
    return (
      <Window ref={ref} title={t('importTalks')} className="old end" onClose={onClose}>
        <p role="status">{counted('imported', taken.count, language)}</p>
        {taken.missed.length > 0 && (
          <>
            <p className="hint">{t('notImported')}</p>
            <ul>
              {taken.missed.map((title, index) => (
                <li key={index}>{title || t('untitled')}</li>
              ))}
            </ul>
          </>
        )}
        <button type="button" className="button primary" onClick={() => ref.current?.close()}>
          {t('close')}
        </button>
      </Window>
    );
  return (
    <Window ref={ref} title={t('importTalks')} className="old" onClose={onClose}>
      <p className="hint">{t(old?.length === 0 ? 'nothingToImport' : 'importTalksHelp')}</p>
      {old === null && !isSent && (
        <p className="hint" role="status">
          {t('lookingForTalks')}
        </p>
      )}
      {!isSent &&
        groupsOf(old ?? [], t('importedProject')).map(({ key, name, folder, conversations }) => {
          const ids = conversations.map(({ id }) => id);
          const count = ids.filter((id) => !out.has(id)).length;
          return (
            <section key={key}>
              <h3>
                <label title={folder ?? t('homelessHelp')}>
                  <input
                    type="checkbox"
                    ref={(box) => {
                      if (box) box.indeterminate = count > 0 && count < ids.length;
                    }}
                    checked={count === ids.length}
                    onChange={() => toggle(ids, count < ids.length)}
                  />
                  <span>{name}</span>
                  <small>
                    {count}/{ids.length}
                  </small>
                </label>
              </h3>
              <ul>
                {conversations.map((one) => (
                  <Row
                    key={one.id}
                    conversation={one}
                    isWanted={!out.has(one.id)}
                    onChange={() => toggle([one.id], out.has(one.id))}
                  />
                ))}
              </ul>
            </section>
          );
        })}
      {isSent && (
        <p role="status">
          {t('importing')}
          {taking && ` ${taking.done}/${taking.total}`}
          {taking && <progress value={taking.done} max={taking.total} />}
        </p>
      )}
      {!isSent && all.length > 0 && (
        <footer>
          <button
            type="button"
            className="button primary"
            disabled={wanted.length === 0}
            onClick={() => {
              if (send({ type: 'take-old', ids: wanted, place: t('importedProject') }))
                setIsSent(true);
            }}
          >
            {counted('toImport', wanted.length, language)}
          </button>
          <button
            type="button"
            className="quiet"
            onClick={() => toggle(all, wanted.length < all.length)}
          >
            {t(wanted.length < all.length ? 'checkAll' : 'uncheckAll')}
          </button>
        </footer>
      )}
    </Window>
  );
}
