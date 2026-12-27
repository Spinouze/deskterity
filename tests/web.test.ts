import { describe, expect, it } from 'vitest';
import { describeTool, resultText, shortPath, toLines } from '../server/describe.ts';
import { drawCharacter, type Pose } from '../web/character.ts';
import { formatCost, formatDuration, formatWhen } from '../web/i18n.ts';
import { firstOf, modelName, seedOf } from '../web/model.ts';
import { christmasOf, readPreferences } from '../web/preferences.tsx';
import type { Role } from '../shared/protocol.ts';

describe('long lists', () => {
  const list = (length: number): number[] => Array.from({ length }, (_, index) => index);

  it('shows the first ones, and those that must stay in view', () => {
    expect(firstOf(list(20))).toEqual(list(8));
    expect(firstOf(list(20), (one) => one === 15)).toEqual([...list(8), 15]);
  });

  it('hides nothing when a single one more is left', () => {
    expect(firstOf(list(9))).toEqual(list(9));
  });
});

describe('texts', () => {
  it('writes numbers the way each language does', () => {
    expect(formatDuration(3_600_000 + 5 * 60_000, 'fr')).toBe('1 h 05');
    expect(formatDuration(3_600_000 + 5 * 60_000, 'en')).toBe('1h 05m');
    expect(formatCost(1.5, 'en')).toBe('$1.50');
    expect(formatCost(1.5, 'fr')).toMatch(/^1,50\s\$$/);
  });

  it('says when a conversation was last used', () => {
    const now = new Date(2026, 11, 24, 13, 30).getTime();
    const at = (...parts: [number, number, number, number]): string =>
      formatWhen(new Date(...parts).getTime(), now, 'fr');
    expect(at(2026, 11, 24, 9)).toBe('09:00');
    expect(at(2026, 11, 23, 23)).toBe('hier');
    expect(at(2026, 10, 2, 8)).toBe('2 nov.');
    expect(at(2025, 11, 24, 8)).toBe('24 déc. 2025');
  });

  it('makes model names readable', () => {
    expect(modelName('claude', 'claude-opus-5-6[1m]')).toBe('Opus 5.6');
    expect(modelName('claude', 'claude-haiku-5-5-20260901')).toBe('Haiku 5.5');
    expect(modelName('claude', 'claude-sonnet-4-20250514')).toBe('Sonnet 4');
    expect(modelName('codex', 'gpt-6.3-astra')).toBe('GPT-6.3 Astra');
    expect(modelName('gemini', 'gemini-4-neon-high')).toBe('Gemini Neon');
    expect(modelName('codex', 'local-model')).toBe('local-model');
    expect(modelName('claude', null)).toBe('Claude Code');
  });
});

describe('preferences', () => {
  it('ignores damaged values', () => {
    const start = {
      language: 'fr',
      theme: 'graphite',
      cast: 'office',
      christmas: 0,
      expert: false,
      chosenBy: 'auto',
      readsAloud: false,
      sendKey: 'enter',
      textSize: 'normal',
      isCalm: false,
      chimes: false,
      onlineVoice: false,
      onlineSpeech: null,
      voices: { fr: '', en: '' },
      notifies: false,
      sizes: {},
      places: { side: 'left', chat: 'bottom' },
      folded: [],
    };
    for (const raw of [
      null,
      '{',
      'null',
      '[]',
      '{"language":"toString","theme":3,"expert":"yes"}',
    ]) {
      expect(readPreferences(raw, 'fr-FR')).toEqual(start);
    }
    expect(readPreferences(null, 'de').language).toBe('en');
  });

  it('keeps the sizes that were chosen, within their limits', () => {
    const sizesOf = (sizes: unknown) => readPreferences(JSON.stringify({ sizes }), 'fr').sizes;
    expect(sizesOf({ chat: 60, side: 99, portrait: 1 })).toEqual({
      chat: 60,
      side: 45,
      portrait: 12,
    });
    expect(sizesOf({ chat: 'big', other: 20, side: null })).toEqual({});
    expect(sizesOf('no')).toEqual({});
  });
});

describe('the answers of the tools', () => {
  it('show the report of Deskterity, and the others as they are', () => {
    const answer = JSON.stringify({ status: 'done', report: 'The app runs.\nReady' });
    expect(resultText([{ type: 'text', text: answer }])).toBe('The app runs.\nReady');
    expect(resultText(answer)).toBe('The app runs.\nReady');
    for (const other of ['{"status":"ok"}', '{"status":', 'text']) {
      expect(resultText(other)).toBe(other);
    }
  });

  it('name what an agent starts', () => {
    const { kind, title } = describeTool(
      'mcp__deskterity__start_app',
      { command: 'npm run dev' },
      'C:/project',
    );
    expect([kind, title]).toEqual(['run', 'npm run dev']);
  });
});

describe('places of the zones', () => {
  it('keeps the chosen sides, and the usual ones when they are damaged', () => {
    const placesOf = (places: unknown) => readPreferences(JSON.stringify({ places }), 'fr').places;
    expect(placesOf({ side: 'right', chat: 'top' })).toEqual({ side: 'right', chat: 'top' });
    expect(placesOf({ side: 'middle' })).toEqual({ side: 'left', chat: 'bottom' });
    expect(placesOf('no')).toEqual({ side: 'left', chat: 'bottom' });
  });
});

describe('characters', () => {
  it('can be drawn in every role and pose', () => {
    const roles: Role[] = ['plan', 'code', 'design', 'search', 'test', 'review', 'tool'];
    const poses: Pose[] = [...roles, 'ask', 'mug', 'idle', 'sleep', 'done'];
    for (const role of roles) {
      for (const pose of poses) {
        for (const seed of [0, 1, 2, 3, 4, 5]) {
          for (const cast of ['office', 'elves'] as const) {
            const crop = seed % 2 === 0;
            const svg = drawCharacter({ seed, role, pose, tired: false, crop, cast });
            expect(svg).toMatch(/^<svg.*<\/svg>$/s);
            expect(svg).not.toMatch(/undefined|NaN|\[object/);
            // The colour of the AI stays on the clothes.
            expect(svg).toContain('var(--c)');
          }
        }
      }
    }
  });

  it('are offered as elves around Christmas only', () => {
    expect(christmasOf(new Date(2026, 11, 1))).toBe(2026);
    expect(christmasOf(new Date(2027, 0, 6))).toBe(2026);
    expect(christmasOf(new Date(2027, 0, 7))).toBeNull();
    expect(christmasOf(new Date(2026, 10, 30))).toBeNull();
  });

  it('keep the same face', () => expect(seedOf('abc')).toBe(seedOf('abc')));
});

describe('tools', () => {
  it('shows paths from the project folder, and full paths outside it', () => {
    const folder = process.cwd();
    expect(shortPath('src/a.ts', folder)).toBe('src/a.ts');
    expect(shortPath('../other/a.ts', folder)).toBe('../other/a.ts');
  });

  it('survives unexpected inputs and cuts long texts', () => {
    for (const name of ['Write', 'Edit', 'Bash', 'TodoWrite', 'Agent', 'mcp__files__read']) {
      expect(() => describeTool(name, { todos: [null, 3], command: 5 }, '/')).not.toThrow();
    }
    expect(toLines('a\n'.repeat(5000))).toHaveLength(121);
    expect(toLines('a\n'.repeat(5000)).at(-1)?.text).toBe('… +4880');
    expect(toLines('a'.repeat(5000))[0]?.text).toHaveLength(301);
  });
});
