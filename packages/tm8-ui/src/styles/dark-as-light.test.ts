/**
 * WHAT IS SEEN IN THE LIGHT IS SEEN IN THE DARK. In both looks of tm8 a card has the colour of its page, so a field or a box
 * is told from its ground by a line or by one of the greys. An older dark had cards lighter than the page, and rules for the
 * dark alone leaned on that: the sign-in page showed no fields, and the box of a channel had no edge. A rule for the dark
 * may therefore neither fill a thing with the colour of a card or a page nor take its line away.
 *
 * `e2e/fields-are-seen.spec.ts` looks at the same thing in the picture.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
const sheets = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name);
  return entry.isDirectory() ? sheets(path) : path.endsWith('.css') ? [path] : [];
});

const FILL = /^(?:background(?:-color)?|--[\w-]*(?:fill|ground|track)[\w-]*)\s*:\s*var\(--pn-(?:card|paper)\)$/;
const NO_LINE = /^(?:border(?:-(?:top|right|bottom|left|color|width|style))?)\s*:\s*(?:0|none|transparent)$/;

describe('a rule for the dark alone', () => {
  it('fills nothing with the colour of a card or a page, and takes no line away', () => {
    const leaning = sheets(SRC).flatMap((path) => {
      const css = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(([, selector]) => /\[data-theme=['"]?dark/.test(selector!))
        .flatMap(([, selector, body]) => body!.split(';').map((line) => line.trim().replace(/\s*!important$/, ''))
          .filter((line) => FILL.test(line) || NO_LINE.test(line))
          .map((line) => `${relative(SRC, path)}: ${selector!.trim().split('\n').at(-1)} { ${line} }`));
    });
    expect(leaning).toEqual([]);
  });
});
