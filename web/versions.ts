import type { ChatMessage, GitFile, GitProblem, GitState } from '../shared/protocol.ts';
import type { Language } from './i18n.ts';

export type Ready = Extract<GitState, { kind: 'ready' }>;

/** A longer title is cut in every list of versions, on GitHub too. */
const MAX_TITLE = 72;

/** The words of the last request that changed files: a good start for the name of a version. */
export function titleFrom(messages: ChatMessage[]): string {
  const request = messages.findLast(
    ({ from, changes, undoneBy }) => from === 'user' && changes && undoneBy === undefined,
  );
  const [line = ''] = (request?.text ?? '').trim().split(/\r?\n/);
  // The first sentence says what was wanted, and the next ones how.
  const [sentence = ''] = /^.{12,}?[.!?…](?=\s)/.exec(line) ?? [line];
  const text = sentence.replace(/[\s.:;,…]+$/, '');
  if (text.length <= MAX_TITLE) return text;
  const cut = text.slice(0, MAX_TITLE - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 40))}…`;
}

/** Git names in its own words the versions that join two others: nobody else would write that. */
export function readTitle(title: string, language: Language): string {
  if (/^Merge (remote-tracking branch |branch '[^']+' of )/.test(title))
    return language === 'fr' ? 'Versions récupérées' : 'Versions received';
  const branch = /^Merge branch '([^']+)'/.exec(title)?.[1];
  if (branch === undefined) return title;
  return language === 'fr' ? `Branche « ${branch} » réunie` : `Branch “${branch}” joined`;
}

/** What the person chose for each file wins. A file that may hold a key is not taken by itself. */
export const isTaken = (file: GitFile, chosen: ReadonlyMap<string, boolean>): boolean =>
  !file.isClash && (chosen.get(file.path) ?? !file.isSecret);

/** The page of GitHub that creates an empty place, with the name of the project. */
export function newPlace(name: string): string {
  const plain = name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\w.-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `https://github.com/new?${new URLSearchParams({ name: plain, visibility: 'private' })}`;
}

export const PROBLEM: Record<GitProblem, Record<Language, string>> = {
  'at-work': {
    fr: 'Un agent travaille dans ce projet. Attends qu’il ait fini, ou arrête-le.',
    en: 'An agent is working in this project. Wait for the end, or stop it.',
  },
  locked: {
    fr: 'Un autre programme utilise Git dans ce projet. Réessaie dans un instant.',
    en: 'Another program is using Git in this project. Try again in a moment.',
  },
  unsaved: {
    fr: 'Enregistre d’abord une version de tes changements.',
    en: 'First save a version of your changes.',
  },
  clash: {
    fr: 'Les deux côtés ont changé les mêmes lignes. Rien n’a été modifié.',
    en: 'Both sides changed the same lines. Nothing was modified.',
  },
  behind: {
    fr: 'D’autres versions sont arrivées en ligne. Récupère-les, puis envoie les tiennes.',
    en: 'Other versions arrived online. Get them, then send yours.',
  },
  login: {
    fr: 'Le site a refusé la connexion. Réessaie, et connecte-toi dans la fenêtre qui s’ouvre.',
    en: 'The site refused the sign-in. Try again, and sign in with the window that opens.',
  },
  offline: {
    fr: 'Le site ne répond pas. Vérifie ta connexion à internet.',
    en: 'The site does not answer. Check your internet connection.',
  },
  'no-place': {
    fr: 'Rien n’a été trouvé à cette adresse, ou ton compte n’y a pas accès.',
    en: 'Nothing was found at this address, or your account may not see it.',
  },
  refused: {
    fr: 'Une vérification du projet ou du site a dit non.',
    en: 'A check of the project or of the site said no.',
  },
  'bad-name': { fr: 'Git n’accepte pas ce nom.', en: 'Git does not accept this name.' },
  'name-taken': { fr: 'Ce nom est déjà pris.', en: 'This name is already taken.' },
  'bad-address': {
    fr: 'L’adresse doit ressembler à https://github.com/nom/projet.git',
    en: 'The address must look like https://github.com/name/project.git',
  },
  'in-the-way': {
    fr: 'Ces fichiers seraient écrasés. Rien n’a été modifié.',
    en: 'These files would be overwritten. Nothing was modified.',
  },
  'in-use': {
    fr: 'Cette branche est déjà ouverte dans une copie à part.',
    en: 'This branch is already open in a separate copy.',
  },
  'no-branch': {
    fr: 'Le projet n’est sur aucune branche. Choisis-en une dans ses versions.',
    en: 'The project is on no branch. Choose one in its versions.',
  },
  'no-room': {
    fr: 'Le disque n’a plus assez de place.',
    en: 'The disk has no room left.',
  },
  nothing: { fr: 'Il n’y a rien à faire.', en: 'There is nothing to do.' },
  failed: { fr: 'Git n’a pas pu le faire.', en: 'Git could not do it.' },
};
