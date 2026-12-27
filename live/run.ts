import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { UPDATE_CODE, type LiveMessage } from '../server/live.ts';
import { HOME, LATEST, PORT, VERSIONS } from './place.ts';

/** Runs the test version, and changes it for the newest one when nobody works. */
const CHECK_MS = 1000;
// The page keeps its access when the program changes under it.
const key = randomBytes(32).toString('base64url');

/** Starts with a copy of the projects and conversations. The accounts of tools are not copied. */
async function copyData(): Promise<void> {
  if (existsSync(path.join(HOME, 'conversations'))) return;
  await mkdir(HOME, { recursive: true });
  for (const name of ['config.yaml', 'projects.json', 'media', 'local', 'conversations']) {
    const from = path.join(os.homedir(), '.deskterity', name);
    if (existsSync(from)) await cp(from, path.join(HOME, name), { recursive: true });
  }
}

const readLatest = async (): Promise<string> => (await readFile(LATEST, 'utf8')).trim();

let current = '';
let child: ChildProcess | null = null;

async function start(isFirst: boolean): Promise<void> {
  current = await readLatest();
  const entry = path.join(VERSIONS, current, 'server', 'index.ts');
  child = spawn(process.execPath, [entry, '--live', ...process.argv.slice(2)], {
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    windowsHide: true,
    env: { ...process.env, DESKTERITY_HOME: HOME, DESKTERITY_PORT: String(PORT) },
  });
  const message: LiveMessage = {
    type: 'start',
    key,
    isFirst,
    starter: import.meta.filename,
  };
  child.send(message);
  child.on('exit', (code) => {
    if (code === UPDATE_CODE) void start(false);
    else process.exit(code ?? 1);
  });
}

await copyData();
await start(true);
setInterval(() => {
  void readLatest().then(
    (latest) => {
      if (latest === current || !child?.connected) return;
      // Asked once: the program ends when its agents have finished.
      current = latest;
      child.send({ type: 'update' } satisfies LiveMessage);
    },
    () => undefined,
  );
}, CHECK_MS);
