/**
 * The commands that make up ordinary work on a project. When the agents may work freely, they are
 * hardly worth a question. Every word must be known: anything else is for the person.
 */

const HERE = String.raw`(?:127\.0\.0\.1|localhost)`;
/** Never an address: a program from elsewhere is not the one of the project. */
const NAME = String.raw`\w[\w./-]*`;
const FILE = String.raw`[\w-][\w./\\-]*\.(?:[cm]?[jt]sx?|py|php|rb)`;

/** The options that open nothing to other computers, and bring nothing from elsewhere. */
const PLAIN = [
  'open|no-open|strict-?port|turbo|turbopack|reload|debug|if-present|enable-source-maps',
  'watch|run|coverage|no-coverage|silent|quiet|verbose|ci|fix|write|check|build|pretty|cache',
  'headed|headless|no-cache|no-color|passwithnotests|incremental|noemit|clearscreen',
  String.raw`allow-(?:net|read|write|env|run|sys)|server\.headless`,
].join('|');
const VALUED = String.raw`port|server\.port|mode|reporter|shard|project|config|tb|bail|workers|maxworkers|testnamepattern`;
const NEAR = `(?:--host|--hostname|--bind|-b)[= ]${HERE}`;
/** Before the file of a program: another word there would be the program. */
const STRICT = String.raw`(?: (?:${NEAR}|--(?:${PLAIN})(?:=${NAME})?|--(?:${VALUED})[= ]${NAME}|--env-file=\.env[\w.]*|-[a-ln-z]))*`;
/** What a program of the project receives. */
const FREE = String.raw`(?: (?:${NEAR}|--(?:${PLAIN}|${VALUED})(?:=${NAME})?|-[a-z]|\.|${NAME}))*`;
const anyOf = (list: string[]): RegExp => new RegExp(`^(?:${list.join('|')})$`, 'i');

const NPM = '(?:npm|pnpm|yarn|bun)';

/** What shows the project while it runs. */
const STARTS = anyOf([
  String.raw`${NPM} (?:run [\w:-]+|start|dev|serve|preview)${FREE}(?: --${FREE})?`,
  `npx (?:vite|(?:next|astro|nuxt|nuxi|remix) dev|ng serve|expo start)${FREE}`,
  `(?:node|bun|deno run|python3?|py|php|ruby|streamlit run)${STRICT} ${FILE}${FREE}`,
  // Without this address, everybody on the same Wi-Fi could read the project.
  String.raw`(?:python3?|py) -m http\.server(?: \d+)? (?:--bind|-b)[= ]${HERE}(?: \d+)?`,
  String.raw`php -S ${HERE}:\d+(?: ${FILE})?`,
  `flask run${STRICT}`,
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
  `${NPM} (?:test|t)${FREE}(?: --${FREE})?`,
  `${NPM} (?:ci|install|i)(?: --(?:no-audit|no-fund|prefer-offline|offline|frozen-lockfile|legacy-peer-deps|ignore-scripts|no-save|silent|force))*`,
  `npx (?:tsc|vitest|jest|eslint|prettier|vite build|playwright test)${FREE}`,
  `node --test${STRICT}(?: ${FILE})*`,
  `(?:python3?|py) -m (?:unittest|pytest|compileall)${FREE}`,
  `pytest${FREE}`,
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
function partsOf(command: string): string[] {
  if (command.length > 2000) return [];
  return (
    command
      // A message between quotes may hold any sign.
      .split(/(?:&&|;|\r?\n)(?=(?:[^"']|"[^"]*"|'[^']*')*$)/)
      .map((part) => part.trim())
      .filter(Boolean)
  );
}

/**
 * How far ordinary work goes. 'keeps' stays in the files and in Git. 'runs' starts the programs of
 * the project, which can do all that the person can: it is asked once in each conversation.
 */
export type Usual = 'keeps' | 'runs';

export function usualOf(command: string): Usual | null {
  const parts = partsOf(command);
  if (parts.length === 0 || !parts.every(isInside)) return null;
  // Several files that go away are worth a look.
  if (parts.filter((one) => ERASES.test(one)).length > 1) return null;
  const isKept = (one: string): boolean => KEEPS.test(one) || ERASES.test(one);
  if (parts.every(isKept)) return 'keeps';
  return parts.every((one) => isKept(one) || STARTS.test(one) || CHECKS.test(one)) ? 'runs' : null;
}

export const isUsualWork = (command: string): boolean => usualOf(command) !== null;
