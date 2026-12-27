import type { Task } from './protocol.ts';

/** Only whole words: "photos" is found in "des photos", not in "photosynthèse". */
const words = (list: string): RegExp =>
  new RegExp(`(?<![\\p{L}\\d])(?:${list})(?![\\p{L}\\d])`, 'iu');
const wordsStart = (list: string): RegExp => new RegExp(`(?<![\\p{L}])(?:${list})`, 'iu');

/** The first match wins, so the most telling words come first. */
const CLUES: [Task, RegExp][] = [
  [
    'review',
    wordsStart('review|audit|relis|relire|vérifie|verifie|check (?:my|the|this)|critique'),
  ],
  [
    'plan',
    wordsStart('plan(?:s|ne|ning|ifie|ifier)?(?![\\p{L}])|architect|organise|roadmap|étapes'),
  ],
  [
    'search',
    wordsStart(
      'cherche|recherche|trouve|explique|résume|resume le|search|find|explain|summar|where is|où est',
    ),
  ],
  // Before "design": a picture of a logo is a picture.
  [
    'image',
    wordsStart(
      '(?:génère|crée|dessine|fais|imagine|generate|create|draw|make)(?:-moi| me)?\\s+(?:\\S+\\s+){0,2}(?:image|photo|illustration|picture|dessin|drawing)',
    ),
  ],
  ['3d', wordsStart('3d(?![\\p{L}])|modélise|modelise')],
  ['write', wordsStart('rédige|redige|draft|write (?:an?|the) (?:article|letter|email|text|post)')],
  [
    'design',
    wordsStart(
      'design|style|couleur|colou?r|logo|maquette|mockup|landing|joli|beautiful|css|animation|icône|icon',
    ),
  ],
  ['quick', wordsStart('renomme|rename|typo|faute|traduis|translate|corrige l’orthographe|commit')],
];

/** Guesses the kind of work from its words, on this computer, without any AI. */
export const guessTask = (text: string): Task =>
  CLUES.find(([, clue]) => clue.test(text))?.[0] ?? 'code';

/** They need nobody else, unless something must be made too. */
const WHOLE: Task[] = ['review', 'plan', 'search', 'quick'];

const TRYING = /^\s*teste?(?!\p{L})/iu;

/** An order to make something, not "how to make" nor "my code". */
const MAKING = new RegExp(
  '(?<!(?:comment|to|mon|le|du|ce|my|the|this|de)\\s)' +
    words(
      "crée|cree|fais|fabrique|construis|conçois|génère|genere|dessine|modélise|modelise|écris|ecris|rédige|redige|ajoute|développe|developpe|programme|code|make|create|build|generate|draw|write|draft|add|design|develop|je veux|je voudrais|j[’']aimerais|il me faut|i want|i need|i[’']d like",
    ).source,
  'iu',
);

/** A change in something that exists needs nobody more than what it names. */
const CHANGING = words(
  'corrige|répare|repare|modifie|change|remplace|ajoute|améliore|ameliore|fix|repair|update|replace|improve|add',
);

const SITE = words(
  'sites?|websites?|landing pages?|boutiques? en ligne|online (?:shop|store)s?|portfolios?',
);

/** What the request names, the main work first. */
const PARTS: [Task, RegExp][] = [
  [
    'code',
    words(
      `pages? web|web ?pages?|(?:un|mon|notre|a|my|our) blog|jeux?|games?|applis?|applications?|apps?|logiciels?|software|scripts?|bugs?|functions?|fonctionnalités?|features?|plugins?|api|bots?|algorithmes?|algorithms?|calculatrices?|calculators?|minuteurs?|timers?|tableaux? de bord|dashboards?|formulaires?|html|css|python|javascript|typescript|react`,
    ),
  ],
  ['3d', words('3d|modélise|modelise|stl|blender')],
  [
    'design',
    words('design|redesign|maquettes?|mockups?|interfaces?|charte graphique|mise en page|layouts?'),
  ],
  [
    'write',
    words(
      'rédige|redige|articles?|lettres?|letters?|discours|speech|poèmes?|poems?|newsletters?|textes?',
    ),
  ],
  [
    'search',
    words(
      'cherche|trouve|compare|renseigne-toi|fais (?:une|des) recherches?|look up|find|research',
    ),
  ],
  [
    'image',
    words(
      "images?|photos?|pictures?|illustrations?|affiches?|posters?|logos?|bannières?|banners?|dessins?|dessine|draw|drawings?|fonds? d[’']écran|wallpapers?|avatars?|flyers?|stickers?|icônes?|icons?|portraits?",
    ),
  ],
  ['video', words('vidéos?|videos?|clips?|gifs?|bandes?-annonces?|trailers?|teasers?')],
  [
    'sound',
    words(
      '(?:une|la|ma|avec|a|some|the|with) (?:musique|music|chanson|song|mélodie|melody|voix|voice)|(?:un|du|des) sons?|sounds?|voix off|voice-?overs?|effets? sonores?|bruitages?|jingles?|podcasts?',
    ),
  ],
  ['test', words('teste|tests?')],
  ['review', words('relis|vérifie|verifie|relecture|review|audit|check')],
];

/** Words for a text, but only when nothing else is made: people also write code. */
const TEXT = words(
  'écris|ecris|write|draft|e-?mails?|mails?|histoires?|story|stories|romans?|novels?|livres?|books?|cv|scénarios?|essays?|posts?',
);

/** "sans image ni vidéo": up to the next idea. */
const REFUSED =
  /(?<!\p{L})(?:sans|pas d(?:e|’|')|without|no)(?!\p{L}{3})(?:(?!\s(?:avec|with|mais|but|pour|for)\s)[^.,;!?\n]){0,40}/giu;

/** What must be made and checked by several is worth a second look. */
const CHECKED: Task[] = ['code', '3d', 'write'];

/**
 * Every kind of work that a request needs, the main one first, without any AI.
 * Empty when its words tell nothing: then a single AI takes care of it.
 */
export function guessTasks(text: string): Task[] {
  const kind = guessTask(text);
  if (!MAKING.test(text)) {
    if (WHOLE.includes(kind)) return [kind];
    if (TRYING.test(text)) return ['test'];
  }
  const refused = text.match(REFUSED)?.join(' ') ?? '';
  const asked = text.replace(REFUSED, ' ');
  const found = new Set(PARTS.filter(([, clue]) => clue.test(asked)).map(([task]) => task));
  const isSite = SITE.test(asked);
  if (isSite) found.add('code');
  if (!found.has('code') && !found.has('3d') && TEXT.test(asked)) found.add('write');
  if (!CHANGING.test(asked)) {
    // A new site without any picture looks unfinished, and a video starts from one.
    if (isSite || found.has('video')) found.add('image');
    if (CHECKED.some((task) => found.has(task))) found.add('review');
  }
  for (const [task, clue] of PARTS)
    if (['image', 'video', 'sound'].includes(task) && clue.test(refused)) found.delete(task);
  if (found.size === 0 && kind !== 'code') return [kind];
  return PARTS.map(([task]) => task).filter((task) => found.has(task));
}
