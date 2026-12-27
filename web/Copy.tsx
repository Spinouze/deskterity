import { useEffect, useState } from 'react';
import { copyText } from './clipboard.ts';
import { Icon } from './Icon.tsx';
import { usePreferences } from './preferences.tsx';

const SHOWN_MS = 1600;

/** Copies a text, and says that it is done. */
export function CopyButton({ text, isBare = false }: { text: string; isBare?: boolean }) {
  const { t } = usePreferences();
  const [isDone, setIsDone] = useState(false);
  useEffect(() => {
    if (!isDone) return undefined;
    const timer = setTimeout(() => setIsDone(false), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [isDone]);
  const label = t(isDone ? 'copied' : 'copy');
  return (
    <button
      type="button"
      className="listen"
      title={isBare ? label : undefined}
      aria-label={label}
      onClick={() => {
        void copyText(text).then(setIsDone);
      }}
    >
      <Icon name={isDone ? 'check' : 'copy'} />
      {!isBare && <span>{label}</span>}
    </button>
  );
}
