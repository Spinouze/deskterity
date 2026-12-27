import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/** The test version is started by `live/run.ts`, which changes it without closing its window. */
export type LiveMessage = ({ type: 'start' } & Start) | { type: 'update' };
interface Start {
  key: string;
  isFirst: boolean;
  /** The file that starts the test version. */
  starter: string;
}

/** Tells `live/run.ts` to start the newest version. */
export const UPDATE_CODE = 75;
const CHECK_MS = 500;

/** The key does not go through the environment, that the agents can read. */
export async function readStart(): Promise<Start> {
  const [message] = (await once(process, 'message')) as [LiveMessage];
  if (message.type !== 'start') throw new Error('The test version was not started correctly.');
  return message;
}

/** Calls `quit` after a newer version came, once the agents have finished. */
export function quitForUpdate(isBusy: () => boolean, quit: () => void): void {
  process.on('message', ({ type }: LiveMessage) => {
    if (type !== 'update') return;
    const timer = setInterval(() => {
      if (isBusy()) return;
      clearInterval(timer);
      quit();
    }, CHECK_MS);
  });
}

/** When this test version was made. Null for the usual application. */
export function readBuild(root: string): number | null {
  try {
    const { madeAt } = JSON.parse(readFileSync(path.join(root, 'build.json'), 'utf8')) as {
      madeAt?: unknown;
    };
    return typeof madeAt === 'number' ? madeAt : null;
  } catch {
    return null;
  }
}
