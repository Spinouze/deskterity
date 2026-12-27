import { useRef } from 'react';
import { projectOf, type Conversation, type Project } from '../shared/protocol.ts';
import { formatWhen } from './i18n.ts';
import { usePreferences } from './preferences.tsx';
import type { SendMessage } from './server.ts';
import { Window } from './Window.tsx';

interface Props {
  /** The latest first. */
  conversations: Conversation[];
  projects: Project[];
  send: SendMessage;
  onOpen: (id: string) => void;
  onDelete: (conversation: Conversation) => void;
  onClose: () => void;
}

/** The conversations that were put away. */
export function Archives({ conversations, projects, send, onOpen, onDelete, onClose }: Props) {
  const { language, t } = usePreferences();
  const ref = useRef<HTMLDialogElement>(null);
  const now = Date.now();
  return (
    <Window ref={ref} title={t('archives')} onClose={onClose}>
      <p className="hint">{t(conversations.length === 0 ? 'noArchives' : 'archivesHelp')}</p>
      <ul className="archives">
        {conversations.map((conversation) => {
          const { id, title, messages, createdAt } = conversation;
          const project = projects.find((one) => one.folder === projectOf(conversation))?.name;
          const when = formatWhen(messages.at(-1)?.at ?? createdAt, now, language);
          return (
            <li key={id}>
              <button
                type="button"
                onClick={() => {
                  onOpen(id);
                  ref.current?.close();
                }}
              >
                <b>{title}</b>
                <small>{[project, when].filter(Boolean).join(', ')}</small>
              </button>
              <button
                type="button"
                className="button"
                onClick={() => send({ type: 'place', conversationId: id, isArchived: false })}
              >
                {t('unarchive')}
              </button>
              <button
                type="button"
                className="button danger"
                onClick={() => onDelete(conversation)}
              >
                {t('delete')}
              </button>
            </li>
          );
        })}
      </ul>
    </Window>
  );
}
