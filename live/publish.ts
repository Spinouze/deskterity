import { cp, mkdir, readdir, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { build } from 'vite';
import { LATEST, VERSIONS } from './place.ts';

/**
 * Gives a finished step to the test version, which shows it by itself. It works on a copy,
 * so that files being written never break it. Run with `npm run live`.
 */
const KEPT = 3;
const root = path.join(import.meta.dirname, '..');
const now = new Date();
const name = now.toISOString().replace(/\D/g, '').slice(0, 17);
const folder = path.join(VERSIONS, name);

await mkdir(folder, { recursive: true });
await build({
  root: path.join(root, 'web'),
  configFile: path.join(root, 'vite.config.ts'),
  logLevel: 'warn',
  build: { outDir: path.join(folder, 'dist'), emptyOutDir: true },
});
for (const one of ['server', 'shared', 'package.json']) {
  await cp(path.join(root, one), path.join(folder, one), { recursive: true });
}
const PRIVATE_ACCESS = path.join('anywhere', 'deskterity-anywhere.exe');
if (existsSync(path.join(root, PRIVATE_ACCESS))) {
  await cp(path.join(root, PRIVATE_ACCESS), path.join(folder, PRIVATE_ACCESS));
}
await symlink(path.join(root, 'node_modules'), path.join(folder, 'node_modules'), 'junction');
await writeFile(path.join(folder, 'build.json'), JSON.stringify({ madeAt: now.getTime() }));

await writeFile(`${LATEST}.tmp`, name);
await rename(`${LATEST}.tmp`, LATEST);

const all = (await readdir(VERSIONS)).filter((one) => /^\d{17}$/.test(one)).sort();
for (const old of all.slice(0, -KEPT)) {
  // The link goes first: what it leads to must stay.
  await unlink(path.join(VERSIONS, old, 'node_modules')).catch(() => undefined);
  await rm(path.join(VERSIONS, old), { recursive: true, force: true }).catch(() => undefined);
}
console.log(`Version test ${name}`);
