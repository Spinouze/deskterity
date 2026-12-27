import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeWav, OfflineVoices } from '../server/voices.ts';

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'deskterity-voices-'));
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await rm(folder, { recursive: true, force: true });
});

describe('voices without the internet', () => {
  it('offers both languages, and nothing where the program does not exist', async () => {
    const voices = new OfflineVoices(folder, 'win32-x64');
    await voices.load();
    expect(voices.infos).toMatchObject([
      { language: 'fr', voices: ['Estelle'], isReady: false, percent: null },
      { language: 'en', isReady: false },
    ]);
    const other = new OfflineVoices(folder, 'plan9-mips');
    await other.load();
    expect(other.infos).toEqual([]);
  });

  it('refuses a file that is not the expected one, and leaves nothing of it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('something else'))),
    );
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const program = process.platform === 'win32' ? 'pocket-tts.exe' : 'pocket-tts';
    await mkdir(path.join(folder, 'engine', 'one'), { recursive: true });
    await writeFile(path.join(folder, 'engine', 'one', program), '');
    const voices = new OfflineVoices(folder, 'win32-x64');
    await voices.load();
    await voices.download('fr');
    expect(voices.infos[0]).toMatchObject({ isReady: false, percent: null, hasFailed: true });
    expect(voices.isDownloading).toBe(false);
    expect(log).toHaveBeenCalled();
    expect(await readdir(path.join(folder, 'fr'))).toEqual([]);
  });

  it('does not read with a voice that is missing', async () => {
    const voices = new OfflineVoices(folder, 'win32-x64');
    await voices.load();
    await expect(voices.say('fr', 'Estelle', 'Bonjour')).rejects.toThrow('not here');
    await expect(voices.say('fr', '../../x', 'Bonjour')).rejects.toThrow('not here');
  });

  it('gives a sound its real length', () => {
    const sound = Buffer.alloc(144);
    sound.write('RIFF');
    closeWav(sound);
    expect([sound.readUInt32LE(4), sound.readUInt32LE(40)]).toEqual([136, 100]);
    expect(() => closeWav(Buffer.from('<html>'))).toThrow();
  });
});
