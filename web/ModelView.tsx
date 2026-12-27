import { useEffect, useRef, useState } from 'react';
import { usePreferences } from './preferences.tsx';

// The 3D library is large: it only comes with the first object.
const library = () => import('./model3d.ts');

function Live({ src, onProblem }: { src: string; onProblem: () => void }) {
  const { isCalm, t } = usePreferences();
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const stop = new AbortController();
    library()
      .then(({ show }) =>
        canvas.current && !stop.signal.aborted
          ? show(canvas.current, src, isCalm, stop.signal)
          : undefined,
      )
      .catch((error: unknown) => {
        console.error('Deskterity:', error);
        if (!stop.signal.aborted) onProblem();
      });
    return () => stop.abort();
  }, [src]);
  return (
    <>
      <canvas ref={canvas} role="img" aria-label={t('madeModel')} />
      <span className="hint">{t('turnHelp')}</span>
    </>
  );
}

interface Props {
  src: string;
  isSmall: boolean;
  /** Can be turned at once, without a click. */
  isMain: boolean;
}

/** A 3D object: a picture at first, because a browser cannot turn many at once. */
export function ModelView({ src, isSmall, isMain }: Props) {
  const { t } = usePreferences();
  const [isLive, setIsLive] = useState(isMain && !isSmall);
  const [picture, setPicture] = useState<string | null>(null);
  const [hasProblem, setHasProblem] = useState(false);
  useEffect(() => {
    if (isLive) return undefined;
    let isHere = true;
    library()
      .then(({ pictureOf }) => pictureOf(src))
      .then((one) => isHere && setPicture(one))
      .catch((error: unknown) => {
        console.error('Deskterity:', error);
        if (isHere) setHasProblem(true);
      });
    return () => {
      isHere = false;
    };
  }, [src, isLive]);

  if (hasProblem) return <p className="hint">{t('modelProblem')}</p>;
  if (isLive) return <Live src={src} onProblem={() => setHasProblem(true)} />;
  if (picture === null) return <p className="hint">{t('modelLoading')}</p>;
  if (isSmall) return <img src={picture} alt={t('madeModel')} />;
  return (
    <button type="button" className="turn" onClick={() => setIsLive(true)}>
      <img src={picture} alt={t('madeModel')} />
      <span>{t('turnModel')}</span>
    </button>
  );
}
