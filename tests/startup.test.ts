import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Link } from '../server/links.ts';
import { isReachable } from '../server/network.ts';
import { Startup } from '../server/startup.ts';

let folder: string;
let made: Link[];
const make = async (link: Link): Promise<void> => {
  made.push(link);
  if (link.file) await writeFile(link.file, '');
};
beforeEach(async () => {
  folder = path.join(await mkdtemp(path.join(os.tmpdir(), 'deskterity-start-')), 'Startup');
  await mkdir(folder);
  made = [];
});
afterEach(() => rm(path.dirname(folder), { recursive: true, force: true }));

describe('starting with the computer', () => {
  it('is on or off as the folder of Windows says', async () => {
    const startup = new Startup({ folder, make });
    expect(startup.isOn).toBe(false);
    await startup.set(true);
    expect(startup.isOn).toBe(true);
    expect(made[0]?.args).toMatch(/index\.ts" --window --background$/);
    // The person removed it from the settings of Windows.
    await rm(path.join(folder, 'Deskterity.lnk'));
    expect(startup.isOn).toBe(false);
    await startup.set(true);
    await startup.set(false);
    expect(existsSync(path.join(folder, 'Deskterity.lnk'))).toBe(false);
  });

  it('keeps the test version apart', async () => {
    const starter = path.join('D:', 'app', 'live', 'run.ts');
    const test = new Startup({ folder, make, starter });
    await test.set(true);
    expect(new Startup({ folder, make }).isOn).toBe(false);
    expect(made[0]).toMatchObject({
      file: path.join(folder, 'Deskterity test.lnk'),
      folder: path.join('D:', 'app'),
      args: expect.stringContaining(`"${starter}" --window --background`),
    });
  });

  it('is not offered where it cannot be done', async () => {
    const nowhere = new Startup({ folder: path.join(folder, 'missing'), make });
    expect(nowhere.isOn).toBeNull();
    await expect(nowhere.set(true)).rejects.toThrow();
  });
});

it('needs no network for the AI of this computer', async () => {
  expect(await isReachable('local')).toBe(true);
});
