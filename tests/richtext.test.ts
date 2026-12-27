import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { colour, languageOf } from '../web/colour.ts';
import { RichText } from '../web/RichText.tsx';

// It needs the language of the person.
vi.mock('../web/Copy.tsx', () => ({ CopyButton: () => null }));

const html = (text: string): string =>
  renderToStaticMarkup(createElement(RichText, { text }))
    .replace(/^<div class="rich">/, '')
    .replace(/<\/div>$/, '');
const item = (mark: string, text: string, depth = 0): string =>
  `<li data-depth="${depth}" data-mark="${mark}">${text}</li>`;

describe('RichText', () => {
  it('shows bold, code, lists and headings', () => {
    expect(html('**a** and `b`')).toBe('<p><strong>a</strong> and <code>b</code></p>');
    expect(html('# Title\n- one')).toBe(`<h3>Title</h3><ul>${item('•', 'one')}</ul>`);
    expect(html('Before\n```ts\nconst a = 1;\n```\nAfter')).toBe(
      '<p>Before</p><div class="code"><pre><span data-ink="word">const</span> a = ' +
        '<span data-ink="number">1</span>;</pre></div><p>After</p>',
    );
  });

  it('shows italics, but leaves lists and sums alone', () => {
    expect(html('*For ten, « good ».*')).toBe('<p><em>For ten, « good ».</em></p>');
    expect(html('* one\n* two')).toBe(`<ul>${item('•', 'one')}${item('•', 'two')}</ul>`);
    expect(html('2*3*4 and a * b * c')).toBe('<p>2*3*4 and a * b * c</p>');
  });

  it('keeps the numbers, the depth and the lines of a list', () => {
    expect(html('1. one\n   more\n\n2. two\n   - inside')).toBe(
      `<ul>${item('1.', 'one\nmore')}${item('2.', 'two')}${item('•', 'inside', 1)}</ul>`,
    );
  });

  it('shows tables, even when a cell is missing', () => {
    expect(html('| A | B |\n|---|:-:|\n| **1** |')).toContain(
      '<th>A</th><th>B</th></tr></thead><tbody><tr><td><strong>1</strong></td><td></td>',
    );
    expect(html('a | b')).toBe('<p>a | b</p>');
  });

  it('shows quotes and lines, and separates paragraphs', () => {
    expect(html('> said\n\n---\none\n\ntwo')).toBe(
      '<blockquote>said</blockquote><hr/><p>one</p><p>two</p>',
    );
  });

  it('shows a code block that is still being written', () => {
    expect(html('```\nhalf')).toBe('<div class="code"><pre>half</pre></div>');
  });

  it('only follows links to the web', () => {
    expect(html('[a.txt](file:///C:/a.txt)')).toBe('<p><code>a.txt</code></p>');
    expect(html('[x](javascript:alert)')).not.toContain('href');
    expect(html('[Docs](https://example.com/a)')).toContain('href="https://example.com/a"');
  });

  it('never lets an answer add HTML', () => {
    expect(html('<img src=x onerror=alert(1)>')).not.toContain('<img');
    expect(html('```\n<script>x</script>\n```')).not.toContain('<script');
  });
});

describe('the colours of the code', () => {
  const shown = (code: string, language: string): string[] =>
    colour(code, language).flatMap(([text, ink]) => (ink ? [`${ink}: ${text}`] : []));
  it('tell the parts of a program apart', () => {
    expect(shown('const a = "x // y"; // end\nrun(12)', 'js')).toEqual([
      'word: const',
      'text: "x // y"',
      'comment: // end',
      'name: run',
      'number: 12',
    ]);
    expect(shown('def f(): # say\n  return None', 'python')).toEqual([
      'word: def',
      'name: f',
      'comment: # say',
      'word: return',
      'word: None',
    ]);
  });
  it('do not take a colour for a comment, nor an address', () => {
    expect(shown('a { color: #fff; }', 'css')).toEqual([]);
    expect(shown('see https://a.b/c', 'js')).toEqual([]);
    expect(languageOf('```ts title="a"')).toBe('ts');
  });
  it('change nothing in the text', () => {
    const code = "for (const x of [1, 2]) {\n  /* a\n b */ say(`${x}`, 'it\\'s');\n}";
    for (const language of ['js', 'py', 'html', 'sql', '', 'txt'])
      expect(
        colour(code, language)
          .map(([text]) => text)
          .join(''),
      ).toBe(code);
  });
});
