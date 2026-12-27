import { execFileSync } from 'node:child_process';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Makes the program of the private access, and gathers the licenses of what is inside.
 * Needs Go: https://go.dev/dl. Run with `npm run anywhere`, and test it with
 * `npm run anywhere:test`.
 */

/** All that is kept of Tailscale. What is not in the program cannot be turned against the person. */
const PARTS = ['netstack', 'acme', 'bakedroots', 'tailnetlock', 'useproxy'];
const LICENSE = /^(licen[cs]e|copying|notice|patents)([.-].*)?$/i;
const cwd = import.meta.dirname;
const go = (...args: string[]): string =>
  execFileSync('go', args, { cwd, encoding: 'utf8', maxBuffer: 64_000_000 });

const isTest = process.argv.includes('--test');
// The tests need one more: what plays the servers of Tailscale does not build without it.
const parts = isTest ? [...PARTS, 'syspolicy'] : PARTS;
const tags = go('run', 'tailscale.com/cmd/featuretags', '--min', `--add=${parts.join(',')}`).trim();
process.env.GOFLAGS = `${process.env.GOFLAGS ?? ''} -tags=${tags}`.trim();
if (isTest) {
  execFileSync('go', ['vet', '.'], { cwd, stdio: 'inherit' });
  execFileSync('go', ['test', '-count=1', '.'], { cwd, stdio: 'inherit' });
  process.exit();
}

const version = go('list', '-m', '-f', '{{.Version}}', 'tailscale.com').trim().replace(/^v/, '');
const stamps = ['short', 'long'].map((one) => `-X tailscale.com/version.${one}Stamp=${version}`);
go('build', '-trimpath', '-ldflags', `-s -w ${stamps.join(' ')}`, '-o', 'deskterity-anywhere.exe');

const inside = go('list', '-deps', '-f', '{{with .Module}}{{.Path}}|{{.Version}}|{{.Dir}}{{end}}');
const modules = [...new Set(inside.split(/\r?\n/))].filter((line) => line.includes('|v')).sort();
const texts = await Promise.all(
  modules.map(async (line) => {
    const [name = '', at = '', folder = ''] = line.split('|');
    const files = (await readdir(folder)).filter((file) => LICENSE.test(file));
    if (files.length === 0) throw new Error(`No license found for ${name}`);
    const all = await Promise.all(files.map((file) => readFile(path.join(folder, file), 'utf8')));
    return `===== ${name} ${at}\n\n${all.join('\n\n')}\n`;
  }),
);
const root = go('env', 'GOROOT').trim();
const own = `===== Go ${go('env', 'GOVERSION').trim()}\n\n${await readFile(path.join(root, 'LICENSE'), 'utf8')}\n`;
await writeFile(
  path.join(cwd, 'LICENSES.txt'),
  [own, ...texts].join('\n').replaceAll('\r\n', '\n'),
);
console.log(`deskterity-anywhere.exe, Tailscale ${version}, ${modules.length} licenses`);
