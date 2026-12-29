/**
 * NO WORD OF THE PHONE'S BAR IS CUT, and no place leaves the screen, down to a phone of 320. jsdom lays nothing out, so this
 * does the sum from the stylesheet, with the widths a browser draws the words in.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./mobile-tabbar.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const narrow = /@media \(max-width: 359px\) \{([\s\S]*?)\n\}/.exec(css)![1]!;
const px = (text: string, rule: RegExp): number => Number(rule.exec(text)![1]);

const THUMB = px(css, /\.mobile-bar__place \{[^}]*min-width: (\d+)px/);
const GAP = px(css, /\.mobile-bar \{[^}]*gap: (\d+)px/);
/** In bold, as the place a person is in stands there. */
const AT = {
  wide: { edge: px(css, /\.mobile-bar \{[^}]*padding: \d+px (\d+)px/), most: px(css, /\.mobile-bar__word \{[^}]*max-width: (\d+)px/), needsYou: 60, teammates: 67, pullRequests: 73, projectCopies: 81 },
  narrow: { edge: px(narrow, /padding-inline: (\d+)px/), most: px(narrow, /\.mobile-bar__word \{[^}]*max-width: (\d+)px/), needsYou: 52, teammates: 54, pullRequests: 62, projectCopies: 69 },
};

describe('the phone’s bar', () => {
  it('gives a word the room it needs, and the others what is left', () => {
    expect(css).toMatch(/grid-template-columns: repeat\(5, minmax\(max-content, 1fr\)\)/);
    expect([THUMB, GAP]).toEqual([44, 8]);
  });

  it.each([[320, AT.narrow], [360, AT.wide], [390, AT.wide]] as const)('has every word whole at %i, and all five places on the screen with the two longest types on it', (width, words) => {
    for (const word of [words.needsYou, words.teammates, words.pullRequests, words.projectCopies]) expect(word).toBeLessThanOrEqual(words.most);
    expect(2 * words.edge + 4 * GAP + 2 * THUMB + words.needsYou + 2 * words.most).toBeLessThanOrEqual(width);
  });
});

describe('the phone’s header', () => {
  it('keeps More whole beside a name that needs two lines', () => {
    expect(css).toMatch(/\.mobile-header__more \{[^}]*flex: none;[^}]*white-space: nowrap;/);
  });
});
