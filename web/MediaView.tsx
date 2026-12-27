import type { Media } from '../shared/protocol.ts';
import { useEnlarged } from './Enlarged.tsx';
import { ModelView } from './ModelView.tsx';
import { usePreferences } from './preferences.tsx';

const addressOf = ({ file }: Media): string => `/media/${file}`;

interface PlayerProps {
  media: Media;
  isSmall: boolean;
  isMain: boolean;
  onEnlarge: (src: string) => void;
}

function Player({ media, isSmall, isMain, onEnlarge }: PlayerProps) {
  const { isCalm: prefersCalm, t } = usePreferences();
  const src = addressOf(media);
  switch (media.kind) {
    case 'image':
      return isSmall ? (
        <img src={src} alt={t('madeImage')} />
      ) : (
        <button
          type="button"
          className="enlarge"
          title={t('enlarge')}
          onClick={() => onEnlarge(src)}
        >
          <img src={src} alt={t('madeImage')} />
        </button>
      );
    case 'video':
      return <video src={src} controls={!isSmall} autoPlay={!prefersCalm} muted loop playsInline />;
    case 'audio':
      return isSmall ? <span className="sound">♪</span> : <audio src={src} controls />;
    case 'model':
      return <ModelView src={src} isSmall={isSmall} isMain={isMain} />;
  }
}

/** On a desk, only the last one is shown, and nothing can be clicked inside. */
export function MediaView({
  media,
  isSmall = false,
  isMain = false,
}: {
  media: Media[];
  isSmall?: boolean;
  isMain?: boolean;
}) {
  const { t } = usePreferences();
  const pictures = media
    .filter(({ kind }) => kind === 'image')
    .map((one) => ({ src: addressOf(one), name: t('madeImage') }));
  const [enlarge, enlarged] = useEnlarged(pictures);
  return (
    <div className="media" data-count={isSmall ? 1 : media.length}>
      {(isSmall ? media.slice(-1) : media).map((one) => (
        <figure key={one.file} data-kind={one.kind}>
          <Player
            media={one}
            isSmall={isSmall}
            isMain={isMain && media.length === 1}
            onEnlarge={enlarge}
          />
          {!isSmall && (
            <a className="button" href={addressOf(one)} download={`deskterity-${one.file}`}>
              {t('save')}
            </a>
          )}
        </figure>
      ))}
      {enlarged}
    </div>
  );
}
