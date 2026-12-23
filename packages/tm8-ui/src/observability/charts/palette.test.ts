/**
 * THE CHART PALETTE CAN BE READ, in every built-in style (WCAG 1.4.3 and 1.4.11).
 *
 * The colours live in `styles/canvas-extra.css` and reach each built-in through
 * the style registry (`styles/builtins-parity.test.ts`). What parity cannot say is
 * whether a new colour is legible, so this measures it: a mark against the card it
 * is drawn on, and the text of a tile against the tile.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BUILTIN_STYLES } from '@tm8/contract';
import { HUES, type Hue } from './core';

function luminance(hex: string): number {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  const [r, g, b] = [0, 2, 4]
    .map((i) => parseInt(full.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** Which token `charts.css` writes on a chart colour with (`--ob-on`): the hue's own, else the theme's. */
const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'charts.css'), 'utf8');
function inkOn(hue: Hue, dark: boolean): string {
  const of = (selector: string) => [...css.matchAll(/^([^{\n]+)\{([^}]*)\}/gm)].filter(([, s]) => s!.trim() === selector).flatMap(([, , body]) => /--ob-on:\s*var\((--[\w-]+)\)/.exec(body!)?.[1] ?? []).at(-1);
  const token = (dark ? of(`.cv2-root[data-theme='dark'] .ob-h-${hue}`) : undefined) ?? of(`.ob-h-${hue}`) ?? (dark ? of(".cv2-root[data-theme='dark']") : undefined) ?? of('.cv2-root');
  expect(token, `no ink for ${hue}`).toBeDefined();
  return token!;
}

describe.each(Object.values(BUILTIN_STYLES))('$title', ({ tokens }) => {
  const colour = (key: string): string => {
    const value = (tokens as Record<string, string>)[key];
    expect(value, `${key} is not in the style`).toBeDefined();
    return value!;
  };

  it('draws every hue but amber at 3 to 1 or better on a card', () => {
    /* Amber is the one light hue a pale card cannot separate. Every mark also has
       its value in words, in the tooltip and in the table. */
    for (const hue of HUES.filter((h) => h !== 'amber')) {
      expect(contrast(colour(`--pn-x-chart-${hue}`), colour('--pn-card')), hue).toBeGreaterThanOrEqual(3);
    }
  });

  it('carries the text of every tile at 4.5 to 1 or better', () => {
    for (const hue of HUES) {
      const text = colour(hue === 'amber' ? '--pn-x-tile-ink-on-amber' : '--pn-x-tile-ink');
      expect(contrast(colour(`--pn-x-tile-${hue}`), text), hue).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('carries the text on every chart colour at 4.5 to 1 or better', () => {
    const dark = luminance(colour('--pn-paper')) < 0.5;
    for (const hue of HUES) expect(contrast(colour(`--pn-x-chart-${hue}`), colour(inkOn(hue, dark))), hue).toBeGreaterThanOrEqual(4.5);
  });
});
