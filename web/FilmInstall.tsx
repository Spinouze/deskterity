import { createContext, useContext, useEffect, useState } from 'react';
import type { ClientMessage, Disk, FilmsInstall, FilmsWork } from '../shared/protocol.ts';
import { formatSize, INSTALL_PROBLEM, OBSTACLE } from './i18n.ts';
import { usePreferences } from './preferences.tsx';
import { useSure } from './Sure.tsx';

type Send = (message: ClientMessage) => void;

/** The installation of the video AI, shown wherever a maker of videos is chosen. */
export const FilmsContext = createContext<FilmsInstall | null>(null);

const LICENSE = 'https://github.com/Lightricks/LTX-2/blob/main/LICENSE-2_x';
const DRIVERS = 'https://www.nvidia.com/drivers';

/** How far it is, in one line. */
export function useProgress(work: FilmsWork | null, isShort = false): string {
  const { t } = usePreferences();
  if (!work) return '';
  const { step, percent, minutes, isPaused, isCut } = work;
  if (isPaused) return `${t('filmsPaused')} ${percent} %`;
  if (step !== 'download') return t(step === 'unpack' ? 'filmsUnpack' : 'filmsTry');
  if (isCut && !isShort) return t('filmsCut');
  const left =
    minutes === null || isShort
      ? ''
      : minutes < 90
        ? `, ${t('filmsLeft')} ${minutes} min`
        : `, ${t('filmsLeft')} ${Math.round(minutes / 60)} h`;
  return `${t('filmsDownload')} ${percent} %${left}`;
}

function Working({ work, send }: { work: FilmsWork; send: Send }) {
  const { expert, language, t } = usePreferences();
  const { step, percent, isPaused, problem, detail, folder } = work;
  const line = useProgress(work);
  const { ask, sure } = useSure();
  const isStopped = isPaused || problem !== null;
  const install = (): void => send({ type: 'install-films', disk: folder.slice(0, 1) });
  const remove = (): void =>
    ask({
      text: t('filmsForgetSure'),
      yes: t('filmsForget'),
      onYes: () => send({ type: 'films', action: 'remove' }),
    });
  if (step === 'remove' && problem === null) return <p className="hint">{t('filmsRemoving')}</p>;
  return (
    <div className="install">
      {sure}
      {problem === null ? (
        <span role="status">{line}</span>
      ) : (
        <p className="problem" role="alert">
          {INSTALL_PROBLEM[problem][language]}
          {(expert || problem === 'engine') && detail && <small>{detail}</small>}
        </p>
      )}
      {/* Without a value, it only shows that something happens. */}
      <progress
        max={100}
        {...(step === 'download' || isStopped ? { value: percent } : {})}
        aria-label={line}
      />
      <div className="choices">
        {isStopped ? (
          <>
            <button type="button" className="button" onClick={install}>
              {t(problem === null ? 'filmsResume' : 'retry')}
            </button>
            <button type="button" className="button" onClick={remove}>
              {t('filmsForget')}
            </button>
          </>
        ) : (
          step === 'download' && (
            <button
              type="button"
              className="button"
              onClick={() => send({ type: 'films', action: 'pause' })}
            >
              {t('filmsPause')}
            </button>
          )
        )}
      </div>
    </div>
  );
}

function OwnFolder({ send }: { send: Send }) {
  const { t } = usePreferences();
  const [folder, setFolder] = useState('');
  const save = (): void => {
    if (folder.trim()) send({ type: 'set-films', folder: folder.trim() });
  };
  return (
    <details>
      <summary>{t('filmsOwn')}</summary>
      <div className="line">
        <input
          type="text"
          aria-label={t('cardFolder')}
          placeholder={t('cardFolder')}
          value={folder}
          onChange={(event) => setFolder(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            // It may stand inside a larger form.
            event.preventDefault();
            save();
          }}
        />
        <button type="button" className="button" disabled={!folder.trim()} onClick={save}>
          {t('cardUse')}
        </button>
      </div>
    </details>
  );
}

/** Videos on the graphics card of the person: ready, on its way, or to install. */
export function OwnCard({ isReady, send }: { isReady: boolean; send: Send }) {
  const { language, t } = usePreferences();
  const films = useContext(FilmsContext);
  const [chosen, setChosen] = useState<string | null>(null);
  const { ask, sure } = useSure();
  const mustLook = films !== null && films.machine === null && !isReady;
  useEffect(() => {
    if (mustLook) send({ type: 'films', action: 'look' });
  }, [mustLook, send]);

  if (films?.work) return <Working work={films.work} send={send} />;
  if (isReady) {
    const remove = (): void =>
      ask({
        text: `${t('filmsRemoveSure')} ${films?.folder ?? ''}`,
        yes: t('filmsRemove'),
        onYes: () => send({ type: 'films', action: 'remove' }),
      });
    return (
      <div className="install with-remove">
        {sure}
        <p className="hint">{t('cardReady')}</p>
        {films?.folder && (
          <button type="button" className="button" onClick={remove}>
            {t('filmsRemove')}
          </button>
        )}
      </div>
    );
  }
  const machine = films?.machine;
  if (!machine) return <p className="hint">{t('filmsLooking')}</p>;
  const { disks, obstacle, isTested, graphics, memory, room, download } = machine;
  const disk = disks.find(({ letter }) => letter === chosen) ?? disks[0];
  if (obstacle !== null || !disk) {
    return (
      <div className="install">
        <p className="hint">
          {OBSTACLE[obstacle ?? 'room'][language]}
          {obstacle === 'room' && ` ${formatSize(room, language)}.`}{' '}
          {obstacle === 'driver' && (
            <a href={DRIVERS} target="_blank" rel="noreferrer">
              {t('filmsDriver')}
            </a>
          )}
        </p>
        <OwnFolder send={send} />
      </div>
    );
  }
  const nameOf = ({ letter, free, isFast }: Disk): string => {
    const size = `${formatSize(free, language)} ${t('filmsFree')}`;
    const speed = isFast === null ? '' : `, ${t(isFast ? 'filmsFast' : 'filmsSlow')}`;
    return `${letter}: (${size}${speed})`;
  };
  return (
    <div className="install">
      {!isTested && (
        <p className="hint">
          {t('filmsUntested')}{' '}
          {new Intl.ListFormat(language).format(
            [graphics, memory].map((one) => formatSize(one, language)),
          )}
          .
        </p>
      )}
      <label>
        <span>{t('filmsDisk')}</span>
        <select value={disk.letter} onChange={(event) => setChosen(event.target.value)}>
          {disks.map((one) => (
            <option key={one.letter} value={one.letter}>
              {nameOf(one)}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="button"
        onClick={() => send({ type: 'install-films', disk: disk.letter })}
      >
        {t('filmsInstall')} ({formatSize(download, language)})
      </button>
      <p className="hint">
        {t('filmsAccept')}{' '}
        <a href={LICENSE} target="_blank" rel="noreferrer" title={t('filmsLicenseHelp')}>
          {t('filmsLicense')}
        </a>
        .
      </p>
      <OwnFolder send={send} />
    </div>
  );
}
