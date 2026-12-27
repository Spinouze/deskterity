import { appendFileSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { format } from 'node:util';
import { Accounts } from './accounts.ts';
import { Anywhere } from './anywhere.ts';
import { App } from './app.ts';
import { Awake } from './awake.ts';
import { loadClaudeSdk } from './claude-sdk.ts';
import { openInBrowser, projectsHome, userFolder } from './computer.ts';
import { History } from './history.ts';
import { FilmInstaller } from './film-install.ts';
import { Films } from './films.ts';
import { Guard } from './guard.ts';
import { OldConversations } from './imports.ts';
import { quitForUpdate, readBuild, readStart, UPDATE_CODE } from './live.ts';
import { Attachments } from './attachments.ts';
import { Makers } from './makers.ts';
import { MediaStore } from './media.ts';
import { isReachable } from './network.ts';
import { Phones } from './phones.ts';
import { Previews } from './preview.ts';
import { Projects } from './projects.ts';
import { PriceList } from './prices.ts';
import { findProviders } from './providers.ts';
import { Schedule } from './schedule.ts';
import { SettingsFile } from './settings.ts';
import { Spending } from './spending.ts';
import { BACKGROUND, Startup } from './startup.ts';
import { Store } from './store.ts';
import { Copies } from './copies.ts';
import { Git } from './git.ts';
import { Terminals } from './terminals.ts';
import { ToolHub } from './tools.ts';
import { Vault } from './vault.ts';
import { OfflineVoices } from './voices.ts';
import { createPhoneServer, createWebServer } from './web.ts';
import { openWindow, quitWhenAlone, showFailure } from './window.ts';

const wantedPort = Number(process.env.DESKTERITY_PORT ?? 4317);
const home = process.env.DESKTERITY_HOME ?? path.join(os.homedir(), '.deskterity');
const budget = Number(process.env.DESKTERITY_MAX_BUDGET);
const addressFile = path.join(home, 'address.txt');
const live = process.argv.includes('--live') ? await readStart() : null;
const hasWindow = process.argv.includes('--window');
/** Started with the computer: there is nothing to show. */
const isHidden = process.argv.includes(BACKGROUND);
const show =
  isHidden || live?.isFirst === false
    ? () => undefined
    : hasWindow
      ? openWindow
      : process.argv.includes('--open')
        ? openInBrowser
        : () => undefined;

await mkdir(home, { recursive: true });

const isTaken = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1');
    socket.once('connect', () => resolve(true)).once('error', () => resolve(false));
    socket.once('connect', () => socket.destroy());
  });

/** Only Deskterity knows its key: another program may hold the same port. */
async function isDeskterity(address: string): Promise<boolean> {
  try {
    const answer = await fetch(address, { redirect: 'manual', signal: AbortSignal.timeout(3000) });
    return (answer.headers.get('set-cookie') ?? '').startsWith('deskterity-');
  } catch {
    return false;
  }
}

// Already running: show the window that exists instead of starting twice.
const known = await readFile(addressFile, 'utf8').catch(() => null);
if (known !== null && (await isDeskterity(known))) {
  console.log('Deskterity est déjà lancé. / Deskterity is already running.');
  show(known);
  process.exit(0);
}
// Without an address, the other one is closing: wait for it to save its work.
for (let tries = 0; tries < 30 && known === null && (await isTaken(wantedPort)); tries += 1) {
  await new Promise((resolve) => setTimeout(resolve, 300));
}
/** When another program keeps the usual port, the next free one does as well. */
let port = wantedPort;
while (port < wantedPort + 20 && (await isTaken(port))) port += 1;

let isReady = false;
if (hasWindow) {
  // Nobody sees the messages of a hidden program: they are kept in a file.
  const log = path.join(home, 'deskterity.log');
  await writeFile(log, '');
  const keep = (text: unknown): void => appendFileSync(log, String(text));
  console.log = console.error = (...parts: unknown[]) => keep(`${format(...parts)}\n`);
  process.on('uncaughtException', (error) => {
    console.error(error);
    if (isReady) process.exit(1);
    if (isHidden) process.exit(1);
    void showFailure(home, log).finally(() => process.exit(1));
  });
}

await loadClaudeSdk();
const vault = new Vault(path.join(home, 'accounts.json'));
const media = new MediaStore(path.join(home, 'media'), [
  path.join(process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex'), 'generated_images'),
  path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain'),
]);
const attachments = new Attachments(path.join(home, 'attachments'));
const tools = new ToolHub(vault, media, port);
const previews = await Previews.load(path.join(home, 'preview.key'));
const voices = new OfflineVoices(path.join(home, 'voices'));
const accounts = new Accounts(home);
await accounts.load();
const providers = findProviders(home, budget > 0 ? budget : undefined, undefined, accounts);
const films = new Films({ makeRoom: () => providers.local.ai.rest() });
const projects = new Projects(
  path.join(home, 'projects.json'),
  process.env.DESKTERITY_PROJECTS ?? projectsHome(),
);
/** Always the same port, so that a phone finds the way back. */
const phones = new Phones({
  file: path.join(home, 'phones.json'),
  port: wantedPort + 1000,
  anywhere: new Anywhere({ folder: path.join(home, 'anywhere') }),
});
const terminals = new Terminals();
const git = new Git();
const copies = new Copies({
  git,
  file: path.join(home, 'copies.json'),
  home: path.join(home, 'copies'),
});
await terminals.load();
const app = new App({
  terminals,
  git,
  copies,
  attachments,
  old: new OldConversations({ projects, attachments }),
  schedule: new Schedule(path.join(home, 'scheduled.json')),
  startup: new Startup({ starter: live?.starter }),
  phones,
  spending: new Spending({
    file: path.join(home, 'spent.jsonl'),
    prices: new PriceList(path.join(home, 'prices.json')),
    accounts,
  }),
  isReachable,
  history: new History(path.join(home, 'history')),
  voices,
  films,
  installer: new FilmInstaller({ films }),
  build: readBuild(path.join(import.meta.dirname, '..')),
  awake: new Awake(),
  previews,
  vault,
  tools,
  media,
  makers: new Makers({
    films,
    downloads: () => process.env.DESKTERITY_DOWNLOADS ?? userFolder('downloads'),
  }),
  projects,
  store: new Store(path.join(home, 'conversations')),
  settings: new SettingsFile(path.join(home, 'config.yaml')),
  providers,
  accounts,
});
const page = path.join(import.meta.dirname, '..', 'dist');
phones.createServer = () =>
  createPhoneServer(app, phones, { media, folder: page, voices, attachments });
const guard = new Guard(port, live?.key);
const server = createWebServer(app, guard, tools, media, page, previews, voices, attachments);

await app.load();

server.on('error', (error) => {
  console.error('Deskterity:', error);
  if (!isReady) throw error;
});

// Never listen on the network here: only this computer can connect. The phones have their own door.
server.listen(port, '127.0.0.1', async () => {
  const address = `http://127.0.0.1:${port}/?key=${guard.key}`;
  await writeFile(addressFile, address, { encoding: 'utf8', mode: 0o600 });
  console.log(`Deskterity : http://127.0.0.1:${port}/`);
  isReady = true;
  show(address);
  if (hasWindow) {
    const isBusy = (): boolean => app.isBusy() || app.isExpecting();
    quitWhenAlone({ hasPages: () => app.hasPages(), isBusy }, quit);
  }
  if (live) {
    quitForUpdate(
      () => app.isBusy() || app.isWaiting() || app.hasRunning(),
      () => quit(UPDATE_CODE),
    );
  }
  await phones.load();
  await app.discover();
  app.takeUp();
});

let closing = false;
function quit(code = 0): void {
  if (closing) return;
  closing = true;
  void rm(addressFile, { force: true })
    .then(() => app.close())
    .finally(() => process.exit(code));
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, () => quit());
}
