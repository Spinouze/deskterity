import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';

/** Written once for every AI that works in the project. The first one that is there counts. */
const NOTES = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md'] as const;
/** Each AI reads them at every start: a very long file would fill its memory. */
const MAX_NOTES = 24_000;

/** The file of a project that says how to work in it. Only a real file of this very folder. */
export function readNotes(folder: string): { name: string; text: string } | null {
  for (const name of NOTES) {
    try {
      const file = path.join(folder, name);
      if (!lstatSync(file).isFile()) continue;
      const text = readFileSync(file, 'utf8').trim();
      if (text !== '') return { name, text: text.slice(0, MAX_NOTES) };
    } catch {
      // It is not there.
    }
  }
  return null;
}

/** What an AI must know of the copy where it works. */
export const apartGuide = ({ project, branch }: { project: string; branch: string }): string =>
  `<separate_copy>
You work in a separate copy of the project (a Git worktree, on the branch "${branch}"), so that nobody is disturbed. Other agents may work in the project itself, at ${project}: read it if you need to, but change nothing there and do not switch the branch here. The user adds your work to the project from Deskterity: do not merge it yourself. What Git ignores was not copied: if the project needs its packages, install them here.
</separate_copy>`;

export interface Wishes {
  /** For every project. */
  everywhere: string;
  /** For this one. */
  here: string;
  notes: ReturnType<typeof readNotes>;
}

/** What the person wants from every AI, whatever its brand. Empty when they said nothing. */
export function wishesGuide({ everywhere, here, notes }: Wishes): string {
  const own = [everywhere, here].map((text) => text.trim()).filter(Boolean);
  return [
    own.length > 0 &&
      `<user_wishes>\nWhat the user always wants, unless they ask otherwise in a message. Do not mention it.\n\n${own.join('\n\n')}\n</user_wishes>`,
    notes &&
      `<project_notes file="${notes.name}">\nThe file of this project about how to work in it.\n\n${notes.text}\n</project_notes>`,
  ]
    .filter(Boolean)
    .join('\n\n');
}
