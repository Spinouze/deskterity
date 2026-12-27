import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { COMPONENT_FILE } from '../server/claude-sdk.ts';

/** Makes the Windows installer, in `release`. Run with `npm run installer`. */
const root = path.join(import.meta.dirname, '..');
const files = path.join(import.meta.dirname, 'files');
const app = path.join(files, 'app');
const { npm_execpath: npm, SystemRoot = 'C:\\Windows', LOCALAPPDATA = '' } = process.env;
const programs = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles];

const compiler = [path.join(LOCALAPPDATA, 'Programs'), ...programs]
  .map((folder) => path.join(folder ?? '', 'Inno Setup 6', 'ISCC.exe'))
  .find((file) => existsSync(file));
if (process.platform !== 'win32') throw new Error('The installer is made on Windows.');
if (!npm) throw new Error('Start this with: npm run installer');
if (!compiler) throw new Error('Install Inno Setup 6 first: https://jrsoftware.org/isinfo.php');

const run = (program: string, args: string[], cwd = root): void =>
  void execFileSync(program, args, { cwd, stdio: 'inherit' });

interface Lock {
  packages: Record<string, { resolved?: string; integrity?: string }>;
}
const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')) as {
  version: string;
};
const lock = JSON.parse(await readFile(path.join(root, 'package-lock.json'), 'utf8')) as Lock;

run(process.execPath, [npm, 'run', 'build']);
await rm(files, { recursive: true, force: true });
await mkdir(path.join(files, 'runtime'), { recursive: true });
for (const name of ['server', 'shared', 'dist', 'package.json', 'package-lock.json', 'LICENSE']) {
  await cp(path.join(root, name), path.join(app, name), { recursive: true });
}
/** The access from anywhere, with the licenses of what is inside. */
const anywhere = path.join('anywhere', 'deskterity-anywhere.exe');
if (!existsSync(path.join(root, anywhere))) throw new Error('Start first: npm run anywhere');
await cp(path.join(root, anywhere), path.join(app, anywhere));
run(
  process.execPath,
  [
    npm,
    'ci',
    '--omit=dev',
    '--omit=optional',
    '--omit=peer',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
  ],
  app,
);

// The library of Claude is not ours to give: the application gets it from npm.
const claude = 'node_modules/@anthropic-ai/claude-agent-sdk';
const { resolved: url, integrity } = lock.packages[claude] ?? {};
if (!url || !integrity) throw new Error('The Claude library is not in package-lock.json.');
await rm(path.join(app, claude), { recursive: true, force: true });
await writeFile(path.join(app, COMPONENT_FILE), JSON.stringify({ url, integrity }));

/** The consoles come for every kind of computer, with what serves to search for their faults. */
const consoles = path.join(app, 'node_modules', 'node-pty');
for (const name of ['src', 'deps', 'third_party', 'scripts', 'binding.gyp']) {
  await rm(path.join(consoles, name), { recursive: true, force: true });
}
for (const file of await readdir(path.join(consoles, 'prebuilds'), { recursive: true })) {
  if (!file.startsWith('win32-x64') || file.endsWith('.pdb')) {
    await rm(path.join(consoles, 'prebuilds', file), { recursive: true, force: true });
  }
}

/** The licenses of what is given: the packages, and those already inside the pages. */
const INSIDE_PAGES = [
  'react',
  'react-dom',
  'scheduler',
  'three',
  '@fontsource-variable/instrument-sans',
  '@xterm/xterm',
  '@xterm/addon-fit',
  '@xterm/addon-web-links',
];
async function readLicense(folder: string, name: string): Promise<string> {
  const place = path.join(folder, 'node_modules', name);
  const { version: its, license } = JSON.parse(
    await readFile(path.join(place, 'package.json'), 'utf8'),
  ) as { version: string; license?: string };
  const file = (await readdir(place)).find((one) => /^licen[cs]e/i.test(one));
  const text = file ? await readFile(path.join(place, file), 'utf8') : '';
  return `===== ${name} ${its} (${license ?? 'see below'})\n\n${text.trim()}\n`;
}
const given = JSON.parse(
  await readFile(path.join(app, 'node_modules', '.package-lock.json'), 'utf8'),
) as Lock;
const names = Object.keys(given.packages)
  .filter((place) => place !== claude)
  .map((place) => place.replace(/^node_modules\//, ''));
await writeFile(
  path.join(files, 'LICENSES.txt'),
  [
    await readFile(path.join(root, 'LICENSE'), 'utf8'),
    `===== Node.js ${process.version}\n\nhttps://github.com/nodejs/node/blob/${process.version}/LICENSE\n`,
    ...(await Promise.all(names.map((name) => readLicense(app, name)))),
    ...(await Promise.all(INSIDE_PAGES.map((name) => readLicense(root, name)))),
    `===== winpty, inside node-pty\n\n${await readFile(path.join(root, 'node_modules/node-pty/deps/winpty/LICENSE'), 'utf8')}`,
    await readFile(path.join(root, 'anywhere', 'LICENSES.txt'), 'utf8'),
  ].join('\n'),
);

await copyFile(process.execPath, path.join(files, 'runtime', 'node.exe'));
run(path.join(SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), [
  '/nologo',
  '/target:winexe',
  '/platform:x64',
  '/codepage:65001',
  '/reference:System.Windows.Forms.dll',
  `/win32icon:${path.join(root, 'server', 'deskterity.ico')}`,
  `/out:${path.join(files, 'Deskterity.exe')}`,
  path.join(import.meta.dirname, 'Launcher.cs'),
]);
run(compiler, [
  '/Qp',
  `/DVersion=${version}`,
  `/DFiles=${files}`,
  path.join(import.meta.dirname, 'deskterity.iss'),
]);
await rm(files, { recursive: true, force: true });
