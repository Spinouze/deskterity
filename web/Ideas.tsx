import type { Bilingual } from './i18n.ts';
import { usePreferences } from './preferences.tsx';

/** For those who do not know what to ask. A click writes the idea, and sends nothing. */
export function Ideas({ ideas, onPick }: { ideas: Bilingual[]; onPick: (text: string) => void }) {
  const { language, t } = usePreferences();
  return (
    <div className="ideas" role="group" aria-label={t('ideas')}>
      {ideas.map((idea) => (
        <button
          key={idea.en}
          type="button"
          className="button"
          onClick={() => onPick(idea[language])}
        >
          {idea[language]}
        </button>
      ))}
    </div>
  );
}
