/**
 * THE CHAT BOX KEEPS ITS 840 on a screen of 1440 with the list open. Whoever makes the bar, the list or the strip wider
 * finds out here and not from a person. jsdom lays nothing out, so this does the sum from the stylesheets; in a browser
 * the box is 840 by 110 there and 366 by 120 on a phone.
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

describe('the chat box on a screen of 1440', () => {
  const frame = read('./frame.css');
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
