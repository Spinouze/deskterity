/**
 * The commands that make up ordinary work on a project. When the agents may work freely, they are
 * not worth a question. Every word must be known: anything else is for the person.
 */

const FLAGS = String.raw`(?: --?\w[\w-]*(?:[= ][\w.:/][\w.:/-]*)?| --)*`;
const FILE = String.raw`[\w-][\w./\\-]*\.(?:[cm]?[jt]sx?|py|php|rb)`;
const anyOf = (list: string[]): RegExp => new RegExp(`^(?:${list.join('|')})${FLAGS}$`);

/** What shows the project while it runs. */
const STARTS = anyOf([
  String.raw`(?:npm|pnpm|yarn|bun) (?:run [\w:-]+|start|dev|serve|preview)`,
  'npx (?:vite|(?:next|astro|nuxt|nuxi|remix) dev|ng serve|expo start)',
  String.raw`(?:node|bun|deno run|python3?|py|php|ruby|streamlit run)${FLAGS} ${FILE}(?: [\w.:-]+)?`,
  String.raw`(?:python3?|py) -m http\.server(?: \d+)?`,
  'flask run',
]);

const isInside = (command: string): boolean =>
  !/\.\.|(?:^|[\s="'])(?:\/|~|[a-z]:)/i.test(
    // The message of a commit is not a path.
    command.replace(/ (-a?m|--message)[= ](?:"[^"]*"|'[^']*')/g, ' $1'),
  );

/** Starts the program of the project itself, and nothing else of the computer. */
export const isUsualStart = (command: string): boolean => STARTS.test(command) && isInside(command);

/** What the project needs, as its own files say. A new package is somebody else's program. */
const CHECKS = anyOf([
  '(?:npm|pnpm|yarn|bun) (?:test|t|ci|install|i)',
  'npx (?:tsc|vitest|jest|eslint|prettier|vite build|playwright test)(?: [\\w][\\w./-]*)*',
  `node --test(?: ${FILE})*`,
  '(?:python3?|py) -m (?:unittest|pytest|compileall)(?: [\\w][\\w./-]*)*',
  'pytest(?: [\\w][\\w./-]*)*',
]);

const WORDS = String.raw`(?:"[^"$\`\\]*"|'[^']*'|[\w@.,:/+][\w@.,:/+-]*)`;
const WHO = String.raw`user\.(?:name|email)`;
/** Keeps the work in Git, on this computer. What sends, erases or rewrites is asked. */
const KEEPS = new RegExp(
  `^git(?: -c ${WHO}=${WORDS})* (?:${[
    `init(?: -q| --quiet| -b [\\w-]+| --initial-branch=[\\w-]+| \\.)*`,
    `add(?: -A| --all| -u| --| ${WORDS})+`,
    `commit(?: -a| -q| --quiet| -am ${WORDS}| -m ${WORDS}| --message[= ]${WORDS}| --allow-empty)+`,
    `config(?: --local)? ${WHO} ${WORDS}`,
    `(?:switch -c|checkout -b|branch) [\\w.][\\w./-]*`,
  ].join('|')})$`,
);

/** One file of the project, by its name: Deskterity can bring it back. Never a folder, or a "*". */
const ONE = String.raw`(?:[\w-]+[\\/])*[\w-]+(?:\.[\w-]+)+`;
const ERASES = new RegExp(
  `^(?:rm(?: -f)?|del|erase|Remove-Item(?: -Force)?(?: -(?:Literal)?Path)?) (?:"${ONE}"|'${ONE}'|${ONE})(?: -Force)?$`,
  'i',
);

/** Several of them may follow each other. */
function areAll(command: string, isUsual: (part: string) => boolean): boolean {
  if (command.length > 2000) return false;
  const parts = command
    // A message between quotes may hold any sign.
    .split(/(?:&&|;|\r?\n)(?=(?:[^"']|"[^"]*"|'[^']*')*$)/)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length > 0 && parts.every((part) => isInside(part) && isUsual(part));
}

export const isUsualWork = (command: string): boolean =>
  areAll(command, (one) => [STARTS, CHECKS, KEEPS, ERASES].some((known) => known.test(one)));
