import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { COMPONENT_FILE, fetchComponent } from '../server/claude-sdk.ts';

const URL = 'https://registry.npmjs.org/@anthropic-ai/claude-agent-sdk/-/x.tgz';
let root: string;
let archive: Buffer;
const answer =
  (body: Buffer): typeof fetch =>
  () =>
    Promise.resolve(new Response(new Uint8Array(body)));
const expect512 = (body: Buffer): string =>
  `sha512-${createHash('sha512').update(body).digest('base64')}`;
const describeIt = (integrity: string, url = URL): Promise<void> =>
  writeFile(path.join(root, COMPONENT_FILE), JSON.stringify({ url, integrity }));

beforeAll(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'deskterity-'));
  await mkdir(path.join(root, 'package'));
  await writeFile(path.join(root, 'package', 'sdk.mjs'), 'export const query = 1;');
  const { SystemRoot } = process.env;
  const tar = SystemRoot ? path.join(SystemRoot, 'System32', 'tar.exe') : 'tar';
  execFileSync(tar, ['-czf', 'x.tgz', 'package'], { cwd: root });
  archive = await readFile(path.join(root, 'x.tgz'));
});
afterAll(() => rm(root, { recursive: true, force: true }));

it('only installs the exact library, from npm', async () => {
  const folder = path.join(root, 'node_modules', '@anthropic-ai');
  await describeIt(expect512(archive));
  await expect(fetchComponent(root, answer(Buffer.from('other')))).rejects.toThrow('expected');
  expect(existsSync(folder)).toBe(false);

  await describeIt(expect512(archive), 'https://example.com/x.tgz');
  await expect(fetchComponent(root, answer(archive))).rejects.toThrow();

  await describeIt(expect512(archive));
  await fetchComponent(root, answer(archive));
  expect(await readdir(folder)).toEqual(['claude-agent-sdk']);
  expect(await readdir(path.join(folder, 'claude-agent-sdk'))).toEqual(['sdk.mjs']);
});
