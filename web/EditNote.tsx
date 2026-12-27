import type { ChatMessage } from '../shared/protocol.ts';
import type { Edit } from './drafts.ts';
import { usePreferences } from './preferences.tsx';

interface Props {
  edited: Edit;
  messages: ChatMessage[];
  onChange: (changes: Partial<Edit>) => void;
  onLeave: () => void;
}

/** Above the field: what happens to the rest of the conversation. */
export function EditNote({ edited, messages, onChange, onLeave }: Props) {
  const { t } = usePreferences();
  const { messageId, isApart, restoresFiles } = edited;
  const from = messages.findIndex(({ id }) => id === messageId);
  const hasChanges = messages
    .slice(Math.max(from, 0))
    .some(({ changes, undoneBy }) => changes !== undefined && undoneBy === undefined);
  return (
    <div className="editing">
      <p>
        <b>{t('editTitle')}</b> {t(isApart ? 'editApartHelp' : 'editHereHelp')}
      </p>
      <div className="segments">
        <button type="button" aria-pressed={!isApart} onClick={() => onChange({ isApart: false })}>
          {t('editHere')}
        </button>
        <button type="button" aria-pressed={isApart} onClick={() => onChange({ isApart: true })}>
          {t('editApart')}
        </button>
      </div>
      {hasChanges && !isApart && (
        <label>
          <input
            type="checkbox"
            checked={restoresFiles}
            onChange={({ target }) => onChange({ restoresFiles: target.checked })}
          />
          {t('editFiles')}
        </label>
      )}
      <button type="button" className="button" onClick={onLeave}>
        {t('cancel')}
      </button>
    </div>
  );
}
