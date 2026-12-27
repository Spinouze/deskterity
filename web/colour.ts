export type Ink = 'comment' | 'text' | 'number' | 'word' | 'name' | null;

const WORDS = new Set(
  (
    'abstract and as async await bool boolean break case catch char class const continue def ' +
    'default del delete do double elif else end enum except export extends extern false False ' +
    'final finally float fn for foreach from func function global if impl implements import in ' +
    'include int interface is lambda let long match mod mut namespace new nil none None not null ' +
    'or package pass private protected pub public raise readonly return select self short static ' +
    'string struct super switch then this throw throws true True try type typeof undefined union ' +
    'unsigned use using var void when where while with yield onready signal'
  ).split(' '),
);

/** Languages whose comments start with this sign. Elsewhere it is a colour or a selector. */
const HASH =
  /^(?:py|python|sh|bash|zsh|shell|ps1|powershell|yaml|yml|toml|rb|ruby|r|gd|gdscript|dockerfile|make|makefile|conf|ini|env)$/i;
const DASHES = /^(?:sql|lua|haskell|hs|ada)$/i;
const NONE = /^(?:text|txt|plain|log|md|markdown|csv|)$/i;

const TEXT = '"(?:[^"\\\\\\n]|\\\\.)*"|\'(?:[^\'\\\\\\n]|\\\\.)*\'|`(?:[^`\\\\]|\\\\.)*`';

/** The language that is written after the three marks. */
export const languageOf = (fence: string): string =>
  /^\s*```\s*([\w+#-]*)/.exec(fence)?.[1]?.toLowerCase() ?? '';

/**
 * Tells comments, texts, numbers and usual words apart. It knows no language well: a glance is
 * easier, and an error only gives another colour.
 */
export function colour(code: string, language: string): [string, Ink][] {
  if (NONE.test(language) || code.length > 60_000) return [[code, null]];
  const comments = [
    ...(HASH.test(language)
      ? ['#[^\\n]*']
      : ['\\/\\*[\\s\\S]*?\\*\\/', '(?<![:\\w])\\/\\/[^\\n]*']),
    ...(DASHES.test(language) ? ['--[^\\n]*'] : []),
    ...(/^(?:html|xml|svg|vue)$/i.test(language) ? ['<!--[\\s\\S]*?-->'] : []),
  ].join('|');
  const pieces = new RegExp(
    `(${comments})|(${TEXT})|(?<![\\w#.])(\\d[\\d_]*(?:\\.\\d+)?\\w{0,3})\\b|([A-Za-z_$][\\w$]*)(\\s*\\()?`,
    'g',
  );
  const inks: [string, Ink][] = [];
  let from = 0;
  for (const found of code.matchAll(pieces)) {
    const [all, comment, text, number, word = '', call] = found;
    const ink: Ink = comment
      ? 'comment'
      : text
        ? 'text'
        : number
          ? 'number'
          : WORDS.has(word)
            ? 'word'
            : call
              ? 'name'
              : null;
    if (ink === null) continue;
    const length = call ? word.length : all.length;
    if (found.index > from) inks.push([code.slice(from, found.index), null]);
    inks.push([code.slice(found.index, found.index + length), ink]);
    from = found.index + length;
  }
  if (from < code.length) inks.push([code.slice(from), null]);
  return inks;
}
