/**
 * THE CHAT BOX KEEPS ITS 840 on a screen of 1440 with the list open, and on Home down to a window of 1024. Whoever makes
 * the bar, the list, the strip or a margin wider finds out here and not from a person. jsdom lays nothing out, so this does
 * the sums from the stylesheets; in a browser the box is 840 by 110 there and 366 by 120 on a phone.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LEGACY_BROWSER_BOUNDS } from './navigatorFlag';

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const px = (css: string, rule: RegExp): number => {
  const found = rule.exec(css);
  if (!found) throw new Error(`no such rule any more: ${rule}`);
  return Number(found[1]);
};
const frame = read('./frame.css');

describe('the chat box on a screen of 1440', () => {
  const chat = read('../../chat-home/chat-home.css');
  const bar = px(frame, /\.fr-root \{[^}]*--fr-bar-w: (\d+)px/);
  const strip = px(frame, /\.fr-root \.tws-astrip\[data-chat\] \{ width: (\d+)px/);
  const box = /\.tch-composer-wrap \{[^}]*width: min\((\d+)px, calc\(100% - (\d+)px\)\)/.exec(chat);

  it('is 840 wide with the list open', () => {
    expect(box?.[1]).toBe('840');
    const page = 1440 - bar - LEGACY_BROWSER_BOUNDS.initial - strip;
    expect(Math.min(Number(box![1]), page - Number(box![2]))).toBe(840);
  });
});

describe('the same box on Home', () => {
  const home = read('../../home/home.css');
  const kit = read('../../kit/parts.css');
  const tokens = read('../../styles/tokens.css');
  /** What a stylesheet says a length is at a width of the window: the last block that holds there. */
  const at = (css: string, name: string, width: number): number => {
    let said = new RegExp(`${name}: ([^;]+);`).exec(css)?.[1];
    for (const [, most, rules] of css.matchAll(/@media \(max-width: (\d+)px\) \{([\s\S]*?)\n\}/g)) {
      if (width <= Number(most)) said = new RegExp(`${name}: ([^;]+);`).exec(rules!)?.[1] ?? said;
    }
    const token = /^var\((--[\w-]+)\)$/.exec(said ?? '')?.[1];
    return px(token ? `${name}: ${new RegExp(`${token}: ([^;]+);`).exec(tokens)?.[1]}` : `${name}: ${said}`, /: (\d+)px/);
  };

  it.each([1440, 1366, 1328, 1327, 1280, 1278, 1277, 1180, 1179, 1024])('is 840 wide in a window of %i', (width) => {
    const page = width - at(frame, '--fr-bar-w', width) - 2 * at(kit, '--kit-page-side', width) - at(home, '--hm-names', width);
    expect(home).toContain('max-width: calc(840px + var(--hm-names) + 2 * var(--kit-page-side))');
    expect(Math.min(840, page)).toBe(840);
  });
});
