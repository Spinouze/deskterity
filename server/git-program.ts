import { spawn } from 'node:child_process';
import path from 'node:path';
import { findProgram } from './computer.ts';

/**
 * The whole path of Git, or null. Never by its name alone: Windows first looks for a program in
 * the folder where it starts, and a project could hold one with that name.
 */
export const findGit = (): string | null =>
  findProgram(
    'git',
    path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'cmd', 'git.exe'),
  );

export interface Ran {
  code: number;
  out: Buffer;
  /** What it says when something goes wrong. */
  said: string;
}

const MAX_OUT = 64_000_000;
const MAX_SAID = 20_000;

/** Runs a program without a console, and gives what it wrote. It never throws. */
export function runQuietly(
  file: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; timeout: number; input?: string },
): Promise<Ran> {
  const { cwd, env, timeout, input } = options;
  return new Promise((resolve) => {
    const child = spawn(file, args, { cwd, env, timeout, windowsHide: true });
    const parts: Buffer[] = [];
    let size = 0;
    let said = '';
    child.stdout.on('data', (part: Buffer) => {
      size += part.length;
      if (size > MAX_OUT) child.kill();
      else parts.push(part);
    });
    child.stderr.on('data', (part: Buffer) => {
      said = (said + part.toString()).slice(-MAX_SAID);
    });
    // It may end before it has read everything.
    child.stdin.on('error', () => undefined);
    child.stdin.end(input ?? '');
    child.on('error', (error) => resolve({ code: -1, out: Buffer.alloc(0), said: error.message }));
    child.on('close', (code) => resolve({ code: code ?? -1, out: Buffer.concat(parts), said }));
  });
}
