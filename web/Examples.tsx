import { ExamplePicture } from './ExamplePicture.tsx';
import { EXAMPLES, type Example } from './i18n.ts';
import { christmasOf, usePreferences } from './preferences.tsx';

/** Nobody changed the words of the example yet. */
export const isExample = (text: string): boolean =>
  Object.values(EXAMPLES).some(({ text: { fr, en } }) => text === fr || text === en);

interface ExamplesProps {
  text: string;
  onPick: (kind: Example) => void;
}

/** What can be asked, for those who do not know yet. */
export function Examples({ text, onPick }: ExamplesProps) {
  const { language, t } = usePreferences();
  return (
    <section className="examples" aria-labelledby="examples">
      <h2 id="examples">{t('examples')}</h2>
      <div>
        {(Object.keys(EXAMPLES) as Example[]).map((kind) => (
          <button
            key={kind}
            type="button"
            aria-pressed={text === EXAMPLES[kind].text[language]}
            onClick={() => onPick(kind)}
          >
            <ExamplePicture kind={kind} />
            <b>{EXAMPLES[kind].name[language]}</b>
          </button>
        ))}
      </div>
    </section>
  );
}

/** Asked once a year. Nothing changes without a yes, and the settings can undo it. */
export function SeasonOffer() {
  const { cast, theme, christmas, change, t } = usePreferences();
  const year = christmasOf(new Date());
  if (year === null || christmas === year || cast === 'elves' || theme === 'christmas') return null;
  return (
    <div className="season">
      <span>{t('seasonOffer')}</span>
      <button
        type="button"
        className="button"
        onClick={() => change({ cast: 'elves', theme: 'christmas', christmas: year })}
      >
        {t('seasonYes')}
      </button>
      <button type="button" className="button" onClick={() => change({ christmas: year })}>
        {t('seasonNo')}
      </button>
    </div>
  );
}
