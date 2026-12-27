import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { Project } from '../shared/protocol.ts';
import { createFolder } from './computer.ts';
import { readSaved, replaceFile } from './saved.ts';

const saved = z.array(
  z.object({ folder: z.string(), name: z.string(), wishes: z.string().optional() }),
);
const MAX_NAME = 60;

/** Windows does not tell capital letters apart in its folders. */
const keyOf = (folder: string): string => {
  const full = path.resolve(folder);
  return process.platform === 'win32' ? full.toLowerCase() : full;
};
export const isSameFolder = (a: string, b: string): boolean => keyOf(a) === keyOf(b);

const ORDER =
  /^(?:crée|créer|fais|faire|construis|create|make|build)(?:[- ]moi| me)?\s+(?:(?:une?|le|la|les|des|an?|the)\s+)?/i;

/** The first words of a request, when the person gave no name. */
export function nameFrom(text: string): string {
  const line = text.trim().split('\n', 1)[0] ?? '';
  const words = (line.replace(ORDER, '') || line).split(/\s+/);
  let name = '';
  for (const word of words) {
    if (`${name} ${word}`.length > 36) {
      // A cut name must not end on a small word, like "in" or "dans".
      name = name.replace(/(?:\s+\S{1,4})+$/, '');
      break;
    }
    name = `${name} ${word}`.trim();
  }
  const kept = (name || text.trim().slice(0, 36))
    .replace(/[\s.,;:!?]+$/, '')
    // A folder that has the name of a file misleads the agents, which then copy it.
    .replace(/(?<=\w)\.[a-z]\w{1,4}(?!\w)/gi, '');
  return kept.charAt(0).toUpperCase() + kept.slice(1);
}

/** The projects of the person: a name, and the folder where the agents work. */
export class Projects {
  /** Where the folders of the new projects go. */
  readonly home: string;
  private readonly file: string;
  private projects: Project[] = [];
  private writes: Promise<void> = Promise.resolve();

  constructor(file: string, home: string) {
    this.file = file;
    this.home = home;
  }

  get list(): Project[] {
    return this.projects;
  }

  async load(): Promise<void> {
    this.projects = (await readSaved(this.file, saved)) ?? [];
  }

  find(folder: string): Project | undefined {
    return this.projects.find((project) => isSameFolder(project.folder, folder));
  }

  /** Makes a folder for a new project. The files of another one are never mixed in. */
  async create(name: string): Promise<Project> {
    await mkdir(this.home, { recursive: true });
    const folder = await createFolder(this.home, name);
    const project = { name: this.freeName(name.trim().slice(0, MAX_NAME)), folder };
    this.projects.push(project);
    await this.save();
    return project;
  }

  /** Two projects with one name could not be told apart. */
  private freeName(wanted: string): string {
    const taken = new Set(this.projects.map(({ name }) => name.toLowerCase()));
    let name = wanted;
    for (let number = 2; taken.has(name.toLowerCase()); number += 1) name = `${wanted} ${number}`;
    return name;
  }

  /** Adds a folder that exists already. */
  async add(folder: string): Promise<Project> {
    const known = this.find(folder);
    if (known) return known;
    const full = path.resolve(folder);
    const project = { name: path.basename(full) || full, folder: full };
    this.projects.push(project);
    await this.save();
    return project;
  }

  /** Only the name shown changes: moving the folder would break what uses it. */
  async rename(project: Project, name: string): Promise<void> {
    project.name = name.slice(0, MAX_NAME);
    await this.save();
  }

  async instruct(project: Project, wishes: string): Promise<void> {
    if (wishes.trim() === '') delete project.wishes;
    else project.wishes = wishes.trim();
    await this.save();
  }

  /** The folder and its files stay on the computer. */
  async remove(project: Project): Promise<void> {
    this.projects = this.projects.filter((one) => one !== project);
    await this.save();
  }

  private save(): Promise<void> {
    const content = JSON.stringify(this.projects, null, 2);
    this.writes = this.writes
      .then(async () => {
        await writeFile(`${this.file}.tmp`, content, 'utf8');
        await replaceFile(`${this.file}.tmp`, this.file);
      })
      .catch((error: unknown) => console.error('Deskterity:', error));
    return this.writes;
  }
}
