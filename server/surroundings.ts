import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { findGit } from './git-program.ts';

/** The repository that holds the project, that may start in a folder above. */
function repositoryOf(folder: string): string | null {
  let place = path.resolve(folder);
  while (!existsSync(path.join(place, '.git'))) {
    const above = path.dirname(place);
    if (above === place) return null;
    place = above;
  }
  return place;
}

/** Git keeps no work without a name. One that the person chose always comes first. */
const NOBODY = [
  ['user.name', 'Deskterity'],
  ['user.email', 'deskterity@localhost'],
] as const;

function hasName(folder: string, env: NodeJS.ProcessEnv): boolean {
  const git = findGit();
  if (git === null) return true;
  const { status, stdout, error } = spawnSync(git, ['config', '--get', 'user.email'], {
    cwd: folder,
    env,
    encoding: 'utf8',
    timeout: 2000,
    windowsHide: true,
  });
  // Without an answer, nothing is changed.
  return error !== undefined || status !== 1 || stdout.trim() !== '';
}

/** `npm` and the like are scripts. Those that come from elsewhere must still be signed. */
export const LOCAL_SCRIPTS = { PSExecutionPolicyPreference: 'RemoteSigned' };

/**
 * What the program of an AI finds around it, so that ordinary work does not fail.
 * On Windows:
 * - `npm` and the like are scripts, that PowerShell refuses by itself. The rule is only changed
 *   for the consoles of this program, and scripts from elsewhere must still be signed.
 * - The closed space of Codex is another user, and Git refuses the folders of somebody else.
 *   Only this project is accepted.
 */
export function surroundings(
  folder: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  isNamed = hasName(folder, env),
): NodeJS.ProcessEnv {
  const isWindows = platform === 'win32';
  const root = path.resolve(folder);
  const places = isWindows ? [...new Set([root, repositoryOf(root) ?? root])] : [];
  const settings = [
    ...places.map((one) => ['safe.directory', one.replaceAll('\\', '/')] as const),
    ...(isNamed ? [] : NOBODY),
  ];
  if (settings.length === 0) return env;
  return withSettings({ ...(isWindows ? LOCAL_SCRIPTS : {}), ...env }, settings);
}

/** Settings of Git for one program only. They come before those of the project. */
export function withSettings(
  env: NodeJS.ProcessEnv,
  settings: (readonly [string, string])[],
): NodeJS.ProcessEnv {
  const before = Number(env.GIT_CONFIG_COUNT) || 0;
  return {
    ...env,
    GIT_CONFIG_COUNT: String(before + settings.length),
    ...Object.fromEntries(
      settings.flatMap(([key, value], index) => [
        [`GIT_CONFIG_KEY_${before + index}`, key],
        [`GIT_CONFIG_VALUE_${before + index}`, value],
      ]),
    ),
  };
}
