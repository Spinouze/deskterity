import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { programBehind } from '../server/computer.ts';
import { damaged, readSaved } from '../server/saved.ts';
import { SettingsFile, toolsIn } from '../server/settings.ts';
import { Vault } from '../server/vault.ts';
import { suggestConfig } from '../shared/config.ts';

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'deskterity-'));
  damaged.length = 0;
});
afterEach(() => rm(folder, { recursive: true, force: true }));

describe('a file of Deskterity', () => {
  it('is kept under another name when it is damaged', async () => {
    const file = path.join(folder, 'accounts.json');
    expect(await readSaved(file, z.object({}))).toBeNull();
    expect(damaged).toEqual([]);
    await writeFile(file, '{"secrets":{"KEY":"abc"');
    const vault = new Vault(file);
    await vault.load();
    vault.setKey('google', 'new');
    await vault.saved();
    // The new file does not take the place of the old keys.
    expect(damaged).toHaveLength(1);
    expect(await readFile(damaged[0] ?? '', 'utf8')).toContain('"KEY":"abc"');
    expect(await readdir(folder)).toHaveLength(2);
  });

  it('keeps the tools of a configuration with a mistake', async () => {
    const file = path.join(folder, 'config.yaml');
    const yaml =
      'version: 1\nchoise: auto\ntools:\n  shop:\n    url: https://shop.example/mcp\n  odd: 12\n';
    await writeFile(file, yaml);
    expect(toolsIn(yaml)).toEqual({ shop: { url: 'https://shop.example/mcp' } });
    expect(toolsIn('tools: [')).toEqual({});
    const { config } = await new SettingsFile(file).configure(suggestConfig([]));
    expect(config?.tools).toEqual({ shop: { url: 'https://shop.example/mcp' } });
    expect(await readFile(damaged[0] ?? '', 'utf8')).toBe(yaml);
  });

  it('forgets the keys of a tool with the tool', async () => {
    const vault = new Vault(path.join(folder, 'accounts.json'));
    const one = vault.hide('one', { command: 'x', env: { A_KEY: 'aaaaaa', SHARED: 'ssssss' } });
    const two = vault.hide('two', { command: 'y', env: { SHARED: 'ssssss' } });
    vault.forget(one, [two]);
    expect(() => vault.reveal(one.env)).toThrow();
    expect(vault.reveal(two.env)).toEqual({ SHARED: 'ssssss' });
    await vault.saved();
  });
});

describe('a program that npm installed on Windows', () => {
  const script = (inside: string): string =>
    `@ECHO off\r\nGOTO start\r\n:start\r\n"%_prog%"  "%dp0%\\${inside}" %*\r\n`;

  it('is found behind its small script', async () => {
    const file = path.join(folder, 'codex.cmd');
    await writeFile(file, script('node_modules\\@openai\\codex\\bin\\codex.js'));
    const place = path.join(folder, 'node_modules', '@openai', 'codex', 'vendor');
    for (const kind of ['aarch64-pc-windows-msvc', 'x86_64-pc-windows-msvc']) {
      await mkdir(path.join(place, kind), { recursive: true });
      await writeFile(path.join(place, kind, 'codex.exe'), '');
    }
    const wanted = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
    if (process.platform === 'win32') expect(programBehind(file, 'codex')).toContain(wanted);
  });

  it('is not invented', async () => {
    const file = path.join(folder, 'claude.cmd');
    await writeFile(file, 'echo hello');
    expect(programBehind(file, 'claude')).toBeNull();
    await writeFile(file, script('node_modules\\gone\\claude.exe'));
    expect(programBehind(file, 'claude')).toBeNull();
  });
});
