import { useRef, useState, type FormEvent } from 'react';
import type { ClientMessage, FolderListing } from '../shared/protocol.ts';
import { usePreferences } from './preferences.tsx';
import { Folders } from './ProjectPicker.tsx';
import { Window } from './Window.tsx';

interface Props {
  home: string;
  listing: FolderListing | null;
  send: (message: ClientMessage) => void;
  onClose: () => void;
}

/** Adds a project without having to write a request at once. */
export function AddProject({ home, listing, send, onClose }: Props) {
  const { t } = usePreferences();
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState('');
  const [isBrowsing, setIsBrowsing] = useState(false);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    send({ type: 'create-project', name: name.trim() });
    dialog.current?.close();
  };
  return (
    <Window ref={dialog} title={t('addProject')} onClose={onClose}>
      <fieldset aria-label={t('addProject')}>
        <button
          type="button"
          aria-pressed={!isBrowsing}
          title={t('newProjectHelp')}
          onClick={() => setIsBrowsing(false)}
        >
          <b>{t('newProject')}</b>
        </button>
        <button
          type="button"
          aria-pressed={isBrowsing}
          title={t('myFolderHelp')}
          onClick={() => {
            setIsBrowsing(true);
            send({ type: 'browse', path: '' });
          }}
        >
          <b>{t('myFolder')}</b>
        </button>
      </fieldset>
      {isBrowsing ? (
        listing && (
          <Folders isMain listing={listing} send={send} onUse={() => dialog.current?.close()} />
        )
      ) : (
        <form className="manage" onSubmit={submit}>
          <label>
            {t('projectName')}
            <input
              autoFocus
              value={name}
              maxLength={60}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <p className="hint">
            {t('projectPlace')} {home}
          </p>
          <div className="actions">
            <button className="button primary" disabled={!name.trim()}>
              {t('createProject')}
            </button>
          </div>
        </form>
      )}
    </Window>
  );
}
