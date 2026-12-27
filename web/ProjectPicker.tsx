import { useEffect, useRef, useState } from 'react';
import type { ClientMessage, FolderListing, Project } from '../shared/protocol.ts';
import { PLACE, quote } from './i18n.ts';
import { useOnPhone } from './phone.ts';
import { usePreferences } from './preferences.tsx';
import { Window } from './Window.tsx';

/** A project that exists, or a new one that only needs a name. */
export type ProjectChoice = { folder: string } | { name: string };

interface FoldersProps {
  listing: FolderListing;
  send: (message: ClientMessage) => void;
  /** Nothing else is to be done on this screen. */
  isMain?: boolean;
  onUse: (folder: string) => void;
}

export function Folders({ listing, send, isMain = false, onUse }: FoldersProps) {
  const { language, t } = usePreferences();
  const [name, setName] = useState('');
  const { path, parent, folders, places, isTooWide } = listing;
  const separator = path.includes('\\') ? '\\' : '/';
  const base = path.endsWith(separator) ? path : path + separator;
  const label = path.split(separator).filter(Boolean).at(-1) ?? path;
  const open = (next: string): void => send({ type: 'browse', path: next });
  return (
    <div className="picker">
      <div className="places">
        {places.map((place) => (
          <button
            key={place.path}
            type="button"
            className="button"
            aria-pressed={place.path === path}
            onClick={() => open(place.path)}
          >
            {place.kind === 'drive'
              ? `${PLACE.drive[language]} ${place.path}`
              : PLACE[place.kind][language]}
          </button>
        ))}
      </div>
      <header>
        <button
          type="button"
          className="button"
          disabled={parent === null}
          onClick={() => open(parent ?? path)}
        >
          {t('parentFolder')}
        </button>
        <b title={path}>{label}</b>
      </header>
      <ul>
        {folders.length === 0 && <li className="hint">{t('noFolders')}</li>}
        {folders.map((folder) => (
          <li key={folder}>
            <button type="button" onClick={() => open(base + folder)}>
              {folder}
            </button>
          </li>
        ))}
      </ul>
      <div className="line">
        <input
          value={name}
          maxLength={60}
          onChange={(event) => setName(event.target.value)}
          aria-label={t('newFolder')}
          placeholder={t('newFolder')}
        />
        <button
          type="button"
          className="button"
          disabled={!name.trim()}
          onClick={() => {
            send({ type: 'create-folder', path, name });
            setName('');
          }}
        >
          {t('createFolder')}
        </button>
      </div>
      {isTooWide && <p className="hint">{t('tooWide')}</p>}
      <button
        type="button"
        className={isMain ? 'button primary' : 'button'}
        disabled={isTooWide}
        onClick={() => {
          send({ type: 'add-project', folder: path });
          onUse(path);
        }}
      >
        {t('useFolder')} {quote(label, language)}
      </button>
    </div>
  );
}

export type Picking = 'name' | 'folder';

interface SelectProps {
  value: ProjectChoice;
  projects: Project[];
  onChange: (choice: ProjectChoice) => void;
  /** A name or a folder is chosen in its own window. */
  onPick: (picking: Picking) => void;
}

/** Where the work goes, on one line. */
export function ProjectSelect({ value, projects, onChange, onPick }: SelectProps) {
  const { t } = usePreferences();
  const isOnPhone = useOnPhone();
  const folder = 'folder' in value ? value.folder : null;
  const name = 'name' in value ? value.name.trim() : '';
  const isListed = folder === null || projects.some((one) => one.folder === folder);
  return (
    <select
      value={folder ?? ''}
      onChange={({ target }) => {
        if (target.value === ':name' || target.value === ':folder') {
          onPick(target.value === ':name' ? 'name' : 'folder');
        } else onChange(target.value === '' ? { name: '' } : { folder: target.value });
      }}
    >
      <option value="">{name || t('newProject')}</option>
      <option value=":name">{t('projectNamed')}</option>
      {!isOnPhone && <option value=":folder">{t('projectMine')}</option>}
      <optgroup label={t('projects')}>
        {projects.map((project) => (
          <option key={project.folder} value={project.folder}>
            {project.name}
          </option>
        ))}
        {!isListed && <option value={folder}>{folder.split(/[\\/]/).at(-1)}</option>}
      </optgroup>
    </select>
  );
}

interface DialogProps {
  picking: Picking;
  /** Where the new projects are created. */
  home: string;
  listing: FolderListing | null;
  send: (message: ClientMessage) => void;
  onChange: (choice: ProjectChoice) => void;
  onClose: () => void;
}

/** Asks for the name of a new project, or for a folder that exists. */
export function ProjectDialog({ picking, home, listing, send, onChange, onClose }: DialogProps) {
  const { t } = usePreferences();
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState('');
  const isFolder = picking === 'folder';
  useEffect(() => {
    if (isFolder) send({ type: 'browse', path: '' });
  }, [isFolder, send]);
  const use = (choice: ProjectChoice): void => {
    onChange(choice);
    dialog.current?.close();
  };
  return (
    <Window ref={dialog} title={t(isFolder ? 'whichFolder' : 'newProject')} onClose={onClose}>
      {isFolder ? (
        listing && (
          <Folders isMain listing={listing} send={send} onUse={(folder) => use({ folder })} />
        )
      ) : (
        <form
          className="manage"
          onSubmit={(event) => {
            event.preventDefault();
            use({ name: name.trim() });
          }}
        >
          <label>
            {t('projectName')}
            <input
              autoFocus
              value={name}
              maxLength={60}
              onChange={(event) => setName(event.target.value)}
            />
            {home !== '' && (
              <span className="hint">
                {t('projectPlace')} {home}
              </span>
            )}
          </label>
          <div className="actions">
            <button type="button" className="button" onClick={() => dialog.current?.close()}>
              {t('cancel')}
            </button>
            <button className="button primary" disabled={!name.trim()}>
              {t('nameUse')}
            </button>
          </div>
        </form>
      )}
    </Window>
  );
}
