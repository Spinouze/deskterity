import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readConfig, SettingsFile, writeConfig } from '../server/settings.ts';
import {
  driverOf,
  fromRef,
  selectModel,
  suggestConfig,
  suggestSeat,
  toolOf,
  toRef,
} from '../shared/config.ts';
import { guessTask } from '../shared/guess.ts';
import type { ProviderInfo } from '../shared/protocol.ts';

const provider = (
  id: ProviderInfo['id'],
  models: string[],
  used: number | null = null,
): ProviderInfo => ({
  id,
  isFound: true,
  models: models.map((name) => ({ id: name, name })),
  quota: used === null ? null : { fiveHour: { used, resetsAt: 1000 }, week: null },
});
const claude = provider('claude', ['opus', 'sonnet', 'haiku']);
const codex = provider('codex', ['gpt-6.3-astra', 'gpt-6-sol', 'gpt-6-luna']);
const gemini = provider('gemini', ['gemini-4-neon', 'gemini-4-hydrogen']);

describe('configuration', () => {
  it('writes itself from the AIs of this computer', () => {
    const config = suggestConfig([claude, codex, gemini]);
    expect(config.models).toMatchObject({
      default: 'claude/sonnet',
      review: 'codex/gpt-6.3-astra',
      quick: 'gemini/gemini-4-hydrogen',
    });
    expect(config.approvals).toBe('auto');
    expect(config.fallbacks).toEqual(['claude', 'codex', 'gemini']);
    expect(readConfig(writeConfig(config))).toEqual({ config });
  });

  it('only uses what is installed', () => {
    const config = suggestConfig([{ ...claude, isFound: false }, codex]);
    expect(Object.values(config.models).every((ref) => ref?.startsWith('codex/'))).toBe(true);
    expect(config.fallbacks).toEqual(['codex']);
  });

  it('explains what is wrong in a file', () => {
    const text = writeConfig(suggestConfig([claude]));
    const problemOf = (yaml: string): string => {
      const reading = readConfig(yaml);
      return 'problem' in reading ? reading.problem : '';
    };
    expect(problemOf(text.replace('\napprovals: auto', '\napprovals: yes'))).toContain('approvals');
    expect(problemOf(`${text}\naprovals: ask`)).toContain('aprovals');
    expect(problemOf(text.replace('claude/opus', 'opus'))).toContain('provider/model');
    expect(problemOf('a: [')).not.toBe('');
    expect(problemOf('')).not.toBe('');
  });

  it.each([
    ['Crée une page web avec un minuteur', 'code'],
    ['Relis mon code et vérifie la sécurité', 'review'],
    ['Génère une image de logo', 'image'],
    ['Crée une page web avec une image', 'code'],
    ['Modélise un vase en 3D', '3d'],
    ['Prépare un plan pour ce projet', 'plan'],
    ['Ajoute des plantes dans le jeu', 'code'],
    ['Design a logo for my shop', 'design'],
    ['Explique ce que fait ce dossier', 'search'],
    ['Fix the typo in the title', 'quick'],
  ])('recognizes the kind of work: %s', (text, task) => {
    expect(guessTask(text)).toBe(task);
  });

  it('chooses the AI for the work, or always the default one', () => {
    const config = suggestConfig([claude, codex, gemini]);
    const all = [claude, codex, gemini];
    expect(selectModel(config, all, 'Review this')).toMatchObject({
      provider: 'codex',
      task: 'review',
    });
    expect(selectModel({ ...config, choice: 'default' }, all, 'Review this')).toMatchObject({
      provider: 'claude',
      model: 'sonnet',
      task: null,
    });
  });

  it('calls another AI when the quota is used up, until it comes back', () => {
    const config = suggestConfig([claude, codex]);
    const tired = [provider('claude', ['sonnet'], 100), codex];
    expect(selectModel(config, tired, 'Code', 500)).toMatchObject({
      provider: 'codex',
      insteadOf: 'claude',
    });
    expect(selectModel(config, tired, 'Code', 1500)).toMatchObject({ provider: 'claude' });
    expect(selectModel(config, [], 'Code')).toBeNull();
  });

  it('gives pictures to the AI that can make them, even with older settings', () => {
    const all = [claude, codex, gemini];
    const { image: _, ...models } = suggestConfig(all).models;
    const config = { ...suggestConfig(all), models };
    expect(selectModel(config, all, 'Génère une image de chat')).toMatchObject({
      provider: 'codex',
      task: 'image',
    });
    expect(selectModel(config, [claude], 'Dessine-moi une image')).toMatchObject({
      provider: 'claude',
    });
  });

  it('knows who can take a role, and who uses a tool for the team', () => {
    const all = [claude, codex];
    const config = suggestConfig(all);
    expect(suggestSeat('image', config, all)).toMatch(/^codex\//);
    expect(suggestSeat('image', config, [claude])).toBeUndefined();
    expect(suggestSeat('image', config, [claude, gemini])).toMatch(/^gemini\//);
    expect(suggestSeat('video', config, all)).toBeUndefined();
    expect(suggestSeat('test', config, all)).toMatch(/^codex\//);
    expect(driverOf('claude/opus@max', all)).toEqual({ provider: 'claude', model: 'haiku' });
    expect(toolOf('tool/kling')).toBe('kling');
    expect(toolOf('claude/opus')).toBeUndefined();
  });

  it('reads a level of effort after the model', () => {
    const choice = { provider: 'local' as const, model: 'ollama/gpt-oss:20b' };
    expect(fromRef(toRef(choice))).toEqual(choice);
    expect(fromRef(toRef({ ...choice, effort: 'high' }))).toEqual({ ...choice, effort: 'high' });
  });

  it('accepts tools in a team, but not as the lead', () => {
    const config = suggestConfig([claude, codex]);
    const team = { lead: 'claude/opus', video: 'tool/kling', image: 'codex/default@low' };
    expect(readConfig(writeConfig({ ...config, team }))).toMatchObject({ config: { team } });
    const wrong = { ...config, team: { lead: 'tool/kling' } };
    expect(readConfig(writeConfig(wrong))).toHaveProperty('problem');
  });

  it('forgets a model that no longer exists', () => {
    const config = suggestConfig([codex]);
    const newer = provider('codex', ['gpt-7']);
    expect(selectModel(config, [newer], 'Code')).toMatchObject({ model: 'default' });
  });
});

describe('settings file', () => {
  let folder: string;
  beforeAll(async () => {
    folder = await mkdtemp(path.join(os.tmpdir(), 'deskterity-'));
  });
  afterAll(() => rm(folder, { recursive: true, force: true }));

  it('starts empty, keeps comments, and refuses a wrong text', async () => {
    const file = path.join(folder, 'config.yaml');
    const settings = new SettingsFile(file);
    expect(await settings.read()).toMatchObject({ config: null, problem: null });

    const yaml = `# mine\n${writeConfig(suggestConfig([claude]))}`;
    expect((await settings.import(yaml)).problem).toBeNull();
    const open = yaml.replace(/^approvals: .*/m, 'approvals: all');
    expect(open).not.toBe(yaml);
    // A file from someone else cannot remove the questions, but the person can.
    expect((await settings.import(open)).config?.approvals).toBe('ask');
    const chosen = await settings.configure({ ...suggestConfig([]), approvals: 'all' });
    expect(chosen.config?.approvals).toBe('all');
    expect((await settings.import(open)).config?.approvals).toBe('all');
    await settings.import(yaml);
    expect((await settings.import('version: 2')).problem).not.toBeNull();
    expect(await readFile(file, 'utf8')).toBe(yaml);

    await writeFile(file, 'version: 2');
    expect(await settings.read()).toMatchObject({ config: null, yaml: 'version: 2' });
  });
});
