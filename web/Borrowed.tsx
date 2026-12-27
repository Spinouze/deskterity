import type { Conversation } from '../shared/protocol.ts';
import { usePreferences } from './preferences.tsx';
import type { SendMessage } from './server.ts';

interface Props {
  conversation: Conversation;
  send: SendMessage;
}

/** Before the first message in a conversation that began elsewhere: how much the AI reads again. */
export function Borrowed({ conversation, send }: Props) {
  const { t } = usePreferences();
  const { id, origin, sessionId } = conversation;
  if (!origin || sessionId !== origin.sessionId) return null;
  return (
    <div className="asleep">
      <p>
        <b>{t('cameFrom').replace('{app}', origin.app)}</b>
        <small>{t('rereads')}</small>
      </p>
      <button
        type="button"
        className="button"
        title={t('readLessHelp')}
        onClick={() => send({ type: 'read-less', conversationId: id })}
      >
        {t('readLess')}
      </button>
    </div>
  );
}
