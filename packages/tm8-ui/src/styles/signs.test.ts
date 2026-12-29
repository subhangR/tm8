/**
 * THE DRAWN SIGNS (public/fonts/Signs.woff2): the characters the app types and its fonts lack. They reach a label only
 * while they stand under every weight of the font it is set in, and for every sign that is drawn.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const faces = [...read('./fonts.css').matchAll(/@font-face\s*\{([^}]*)\}/g)].map(([, rule]) => ({
  family: /font-family:\s*'([^']+)'/.exec(rule!)![1]!,
  weight: /font-weight:\s*(\d+)/.exec(rule!)![1]!,
  signs: rule!.includes('/fonts/Signs.woff2'),
  has: (code: number) => [...rule!.matchAll(/U\+([0-9A-F]+)(?:-([0-9A-F]+))?/g)]
    .some(([, from, to]) => code >= parseInt(from!, 16) && code <= parseInt(to ?? from!, 16)),
}));
/** What the script draws: the keys of its table. */
const drawn = [...read('../../scripts/signs-font.py').matchAll(/^ {4}'(.)':/gmu)].map(([, sign]) => sign!);

describe('the drawn signs', () => {
  it('has the plus of “＋ Attach”', () => {
    expect(drawn).toContain('＋');
  });

  it.each(['Hanken Grotesk', 'JetBrains Mono'])('stand under every weight of %s, each of them', (family) => {
    const own = faces.filter((face) => face.family === family);
    const weights = [...new Set(own.filter((face) => !face.signs).map((face) => face.weight))];
    expect(weights.length).toBeGreaterThan(0);
    for (const weight of weights) {
      const face = own.find((one) => one.signs && one.weight === weight);
      expect(drawn.filter((sign) => !face?.has(sign.codePointAt(0)!)), `${family} ${weight}`).toEqual([]);
    }
  });
});
