import { copyFile, readFile, rename } from 'node:fs/promises';
import path from 'node:path';
import type { ZodType } from 'zod';

/** The files that could not be read since the start, as the person finds them now. */
export const damaged: string[] = [];

const TRIES = 5;
const PAUSE_MS = 200;

/** Another program, like an antivirus, may hold a file for a moment. */
async function readText(file: string): Promise<string | null> {
  for (let tries = 1; ; tries += 1) {
    try {
      return await readFile(file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      if (tries === TRIES) throw error;
      await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    }
  }
}

/** Puts a file in the place of another one. Windows refuses while somebody reads the former. */
export async function replaceFile(draft: string, target: string): Promise<void> {
  for (let tries = 1; ; tries += 1) {
    try {
      return await rename(draft, target);
    } catch (error) {
      if (tries === TRIES) throw error;
      await new Promise((resolve) => setTimeout(resolve, tries * 40));
    }
  }
}

const nameAside = (file: string): string => {
  const { dir, name, ext } = path.parse(file);
  return path.join(dir, `${name}.broken-${Date.now()}${ext}.txt`);
};

/** Keeps a copy of a file that is about to be replaced by something else. */
export async function setAside(file: string): Promise<void> {
  const copy = nameAside(file);
  await copyFile(file, copy);
  damaged.push(copy);
}

/**
 * Reads a file of Deskterity. A damaged one is kept under another name: starting again from
 * nothing would write over it. Null when there is nothing to read.
 */
export async function readSaved<Value>(
  file: string,
  schema: ZodType<Value>,
): Promise<Value | null> {
  const text = await readText(file);
  if (text === null) return null;
  try {
    return schema.parse(JSON.parse(text));
  } catch {
    const kept = nameAside(file);
    await rename(file, kept);
    damaged.push(kept);
    console.error(`Deskterity: ${path.basename(file)} is damaged. It is kept as ${kept}.`);
    return null;
  }
}
