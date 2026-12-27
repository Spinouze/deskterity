import { usePreferences } from './preferences.tsx';
import type { Place } from './search.ts';

/** On a desk, fewer files in larger letters. */
const LARGE = { width: 600, row: 46, away: 125, box: 160, files: 12, name: 19, words: 18 };
const SMALL = { width: 430, row: 52, away: 85, box: 116, files: 4, name: 10, words: 8 };

const clip = (text: string, length: number): string =>
  text.length > length ? `${text.slice(0, length - 1)}…` : text;

/** What was looked for, in the middle, tied to the files where it was found. */
export function SearchMap({
  words,
  places,
  isSmall,
}: {
  words: string;
  places: Place[];
  isSmall: boolean;
}) {
  const { t } = usePreferences();
  const {
    width,
    row: space,
    away,
    box,
    files,
    name: longest,
    words: wordsLength,
  } = isSmall ? SMALL : LARGE;
  const shown = places.slice(0, files);
  const rows = Math.max(Math.ceil(shown.length / 2), 2);
  const height = rows * space + 30;
  const most = Math.max(...shown.map(({ count }) => count));
  const label = `${words}: ${shown.map(({ file, count }) => `${file} (${count})`).join(', ')}`;
  return (
    <div className={isSmall ? 'search-map small' : 'search-map'}>
      <svg
        viewBox={
          shown.length === 1 ? `0 0 ${width / 2 + box / 2 + 8} ${height}` : `0 0 ${width} ${height}`
        }
        role="img"
        aria-label={label}
      >
        {shown.map(({ file, count }, index) => {
          const side = index % 2 === 0 ? -1 : 1;
          const inColumn = side === -1 ? Math.ceil(shown.length / 2) : Math.floor(shown.length / 2);
          const row = Math.floor(index / 2);
          const y = height / 2 + (row - (inColumn - 1) / 2) * space;
          const x = width / 2 + side * away;
          const name = file.slice(file.lastIndexOf('/') + 1);
          const parent = file.slice(0, Math.max(file.lastIndexOf('/'), 0));
          const anchor = side === 1 ? 'start' : 'end';
          return (
            <g key={file}>
              <path
                d={`M${width / 2} ${height / 2} C${width / 2 + side * away * 0.56} ${height / 2} ${x - side * away * 0.4} ${y} ${x} ${y}`}
                strokeWidth={1.5 + (3 * count) / most}
              />
              <circle cx={x} cy={y} r={5 + (4 * count) / most} />
              <text x={x + side * 15} y={parent && !isSmall ? y - 1 : y + 5} textAnchor={anchor}>
                {clip(name, longest)}
                {count > 1 && !isSmall && <tspan className="count"> ×{count}</tspan>}
              </text>
              {parent && !isSmall && (
                <text className="parent" x={x + side * 15} y={y + 14} textAnchor={anchor}>
                  {clip(parent, 24)}
                </text>
              )}
            </g>
          );
        })}
        <rect x={width / 2 - box / 2} y={height / 2 - 17} width={box} height="34" rx="6" />
        <text className="words" x={width / 2} y={height / 2 + 5} textAnchor="middle">
          {clip(words, wordsLength)}
        </text>
      </svg>
      {!isSmall && places.length > shown.length && (
        <p className="hint">
          {t('otherFiles')} {places.length - shown.length}
        </p>
      )}
    </div>
  );
}
