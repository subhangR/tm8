import { describe, expect, it } from 'vitest';

import { clip, cutSnippet } from '../../src/search/snippet.js';

const filler = (n: number, word: string): string => Array.from({ length: n }, (_, i) => `${word}${i}`).join(' ');

describe('cutSnippet', () => {
  it('returns nothing when snippets are off or the passage is empty', () => {
    expect(cutSnippet('some text', ['text'], 0)).toBe('');
    expect(cutSnippet('  \n ', ['text'], 200)).toBe('');
  });

  it('returns a short passage whole, with whitespace collapsed', () => {
    expect(cutSnippet('  one\n\ntwo\tthree  ', ['two'], 200)).toBe('one two three');
  });

  it('centres on the query words and marks both cut ends', () => {
    const body = `${filler(80, 'before')} the rating band widens every ten seconds ${filler(80, 'after')}`;
    const snippet = cutSnippet(body, ['rating', 'band'], 120);
    expect(snippet).toContain('rating band widens');
    expect(snippet.startsWith('…')).toBe(true);
    expect(snippet.endsWith('…')).toBe(true);
    expect(snippet.length).toBeLessThanOrEqual(122);
    // Cut on word boundaries: no half words at either end.
    expect(snippet).toMatch(/^…\S+ /);
    expect(snippet).toMatch(/ \S+…$/);
  });

  it('prefers the window with the most distinct query words', () => {
    const body = `rating alone here ${filler(60, 'gap')} the rating band for new players is wide ${filler(60, 'tail')}`;
    const snippet = cutSnippet(body, ['rating', 'band', 'players'], 100);
    expect(snippet).toContain('band for new players');
  });

  it('finds simple inflections', () => {
    const body = `${filler(60, 'x')} players were matched within bands ${filler(60, 'y')}`;
    expect(cutSnippet(body, ['matching', 'band'], 80)).toContain('matched within bands');
  });

  it('starts at the beginning when no query word is in the text', () => {
    const body = `Opening sentence of the passage. ${filler(100, 'w')}`;
    const snippet = cutSnippet(body, ['absent'], 60);
    expect(snippet.startsWith('Opening sentence')).toBe(true);
    expect(snippet.endsWith('…')).toBe(true);
  });

  it('treats needles as text, not patterns', () => {
    expect(() => cutSnippet(`${filler(100, 'w')} a.b(c)[d] ${filler(100, 'z')}`, ['a.b(c)[d]', '(((', '\\'], 60)).not.toThrow();
  });
});

describe('clip', () => {
  it('clips on a word boundary', () => {
    expect(clip('short', 80)).toBe('short');
    const clipped = clip('The quick brown fox jumps over the lazy dog again and again', 30);
    expect(clipped.length).toBeLessThanOrEqual(30);
    expect(clipped.endsWith('…')).toBe(true);
    expect(clipped).toBe('The quick brown fox jumps…');
  });

  it('is done in a moment, also for a passage and words made to match everywhere', () => {
    const passage = `${'a'.repeat(24)} `.repeat(80);
    const needles = Array.from({ length: 23 }, (_, i) => 'a'.repeat(i + 2));
    const started = performance.now();
    for (let hit = 0; hit < 50; hit += 1) cutSnippet(passage, needles, 600);
    // It takes about 0.05 s. Comparing each place with every other took 2 s and more.
    expect(performance.now() - started).toBeLessThan(1_500);
  });
});
