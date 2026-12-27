import { mkdtemp, readFile, rm, utimes } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Attachments, listFiles, safeName } from '../server/attachments.ts';
import { keep, type Draft } from '../web/drafts.ts';

let folder: string;
let attachments: Attachments;
beforeAll(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'deskterity-'));
  attachments = new Attachments(folder);
});
afterAll(() => rm(folder, { recursive: true, force: true }));

describe('the name of a file that the person gives', () => {
  it('cannot lead elsewhere, nor be refused by the system', () => {
    expect(safeName('photo de moi.png')).toBe('photo de moi.png');
    expect(safeName('..\\..\\evil.exe')).toBe('evil.exe');
    expect(safeName('/etc/passwd')).toBe('passwd');
    expect(safeName('..')).toBe('file');
    expect(safeName('')).toBe('file');
    expect(safeName('a<b>:c?.txt')).toBe('a_b__c_.txt');
    expect(safeName('con.txt')).toBe('_con.txt');
    expect(safeName(`${'x'.repeat(300)}.png`)).toHaveLength(104);
  });
});

describe('the files that go with a message', () => {
  it('are kept, then given with their place', async () => {
    const note = await attachments.add('notes.txt', Readable.from([Buffer.from('hello')]));
    const image = await attachments.add('a.png', Readable.from([Buffer.from([1, 2, 3])]));
    expect(note).toMatchObject({ name: 'notes.txt', size: 5 });
    expect(await attachments.find(note.id)).toEqual(note);
    expect(await readFile(attachments.pathOf(note), 'utf8')).toBe('hello');
    const [text, picture] = await attachments.open([note, image]);
    expect(text).toEqual({ path: attachments.pathOf(note) });
    expect(picture?.picture).toMatchObject({ type: 'image/png', data: 'AQID' });
    expect(listFiles([text, picture].flatMap((one) => one ?? []))).toContain(
      attachments.pathOf(note),
    );
    expect(listFiles([])).toBe('');
  });

  it('cannot be asked with something else than their number', async () => {
    expect(await attachments.find('../..')).toBeNull();
    expect(await attachments.find('3f0c5c0e-8f0f-4a53-9a43-0a6b1b2c3d4e')).toBeNull();
  });

  it('leave once no message has them, but not the ones that were just added', async () => {
    const [used, old, recent] = await Promise.all(
      ['used', 'old', 'recent'].map((name) => attachments.add(name, Readable.from(['x']))),
    );
    if (!used || !old || !recent) throw new Error('Nothing was added');
    const before = new Date(Date.now() - 3 * 24 * 60 * 60_000);
    for (const { id } of [used, old]) await utimes(path.join(folder, id), before, before);
    await attachments.tidy(new Set([used.id]));
    expect(await attachments.find(used.id)).not.toBeNull();
    expect(await attachments.find(recent.id)).not.toBeNull();
    // Windows gives the time of the last change of a folder, which was just set.
    expect(await attachments.find(old.id)).toBeNull();
  });
});

describe('what the person began to write', () => {
  const draft = (text: string): Draft => ({ text, files: [] });

  it('is kept for each conversation, and goes once it is empty', () => {
    const drafts = keep(keep({}, 'a', draft('one')), 'b', draft('two'));
    expect(drafts).toEqual({ a: draft('one'), b: draft('two') });
    expect(keep(drafts, 'a', draft(''))).toEqual({ b: draft('two') });
  });

  it('does not grow for ever: the oldest go first', () => {
    let drafts = {};
    for (let number = 0; number < 40; number += 1) {
      drafts = keep(drafts, `c${number}`, draft('x'));
    }
    expect(Object.keys(drafts)).toHaveLength(30);
    expect(Object.keys(drafts)[0]).toBe('c10');
  });
});
