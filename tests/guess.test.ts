import { describe, expect, it } from 'vitest';
import { guessTasks } from '../shared/guess.ts';
import { EXAMPLES } from '../web/i18n.ts';

describe('the work that a request needs', () => {
  it('is known for each example, in both languages', () => {
    const wanted = {
      site: ['code', 'image', 'review'],
      image: ['image'],
      video: ['image', 'video'],
      text: ['write', 'review'],
      object: ['3d', 'review'],
      folder: ['search'],
    };
    for (const [kind, { text }] of Object.entries(EXAMPLES))
      for (const words of [text.fr, text.en])
        expect(guessTasks(words), words).toEqual(wanted[kind as keyof typeof wanted]);
  });

  it.each([
    ['Corrige le bug de mon site', ['code']],
    ['Ajoute une photo sur mon site', ['code', 'image']],
    ['Relis mon code et vérifie la sécurité', ['review']],
    ['Teste mon application', ['test']],
    ['Écris un script python', ['code', 'review']],
    ['Écris une histoire avec des illustrations', ['write', 'image', 'review']],
    ['Traduis cette page en anglais', ['quick']],
    ['Prépare un plan pour mon site', ['plan']],
    ['Explain how to build an app', ['search']],
  ])('follows what must be done: %s', (text, tasks) => {
    expect(guessTasks(text)).toEqual(tasks);
  });

  it('leaves out what the person does not want', () => {
    expect(guessTasks('Un site sans image ni vidéo mais avec de la musique')).toEqual([
      'code',
      'sound',
      'review',
    ]);
    expect(guessTasks('I want no pictures, just a website')).toEqual(['code', 'review']);
  });

  it('is not misled by words that look alike', () => {
    expect(guessTasks('Un site pour mon école de musique')).not.toContain('sound');
    expect(guessTasks('En fonction de la météo, que porter demain ?')).toEqual([]);
    expect(guessTasks('Aide-moi à préparer mon anniversaire')).toEqual([]);
  });
});
