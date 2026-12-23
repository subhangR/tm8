import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('nothing on a page can make its column wider than the page', () => {
  // jsdom lays nothing out, so this holds the rule itself: a grid without a column width grows to its widest child.
  const css = readFileSync(new URL('./panels.css', import.meta.url), 'utf8');
  for (const stack of ['.ob-stack', '.ob-grid12']) {
    expect(css.split('\n').find((line) => line.startsWith(`${stack} {`))).toMatch(/grid-template-columns: [^;]*minmax\(0, 1fr\)/);
  }
});
