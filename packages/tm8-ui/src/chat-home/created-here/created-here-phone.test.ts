import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * THE LINE AND ITS LIST FIT THE PHONE (task 01a14e1d). jsdom
 * has no layout, so this pins the rules that made it true; the measured half is
 * `bun run audit:mobile`, whose clip gate fails a phone row when any element's right
 * edge is past the viewport.
 */
const css = readFileSync(new URL('./created-here.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const audit = readFileSync(new URL('../../../e2e/mobile-audit.mjs', import.meta.url), 'utf8');

const P = ".cv2-root[data-shell='mobile']";

function rule(selector: string): string {
  const out: string[] = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    // A comma inside `:is(…)` does not part two selectors.
    const selectors = (m[1] ?? '').split(/,(?![^(]*\))/).map((s) => s.trim().replace(/\s+/g, ' '));
    if (selectors.includes(selector)) out.push(m[2] ?? '');
  }
  return out.join('\n');
}

describe('what a chat made, on the phone', () => {
  it('is one line at the 44px floor whose words give way, never its number of agents', () => {
    expect(rule(`${P} .tch-made__line`)).toMatch(/min-height:\s*var\(--mobile-touch-min, 44px\)/);
    expect(rule('.tch-made__words')).toMatch(/text-overflow:\s*ellipsis/);
    expect(rule('.tch-made__words')).toMatch(/min-width:\s*0/);
    expect(rule('.tch-made__live')).toMatch(/flex:\s*none/);
  });

  it('gives every control of the list a 44px target, and its field 16px text', () => {
    expect(rule(`${P} .tch-made__row .kit-btn`)).toMatch(/min-height:\s*var\(--mobile-touch-min, 44px\)/);
    expect(rule(`${P} .tch-made__row > .tch-iconbtn`)).toMatch(/height:\s*var\(--mobile-touch-min, 44px\)/);
    expect(rule(`${P} .tch-made__tools .tch-pick__trigger`)).toMatch(/min-height:\s*var\(--mobile-touch-min, 44px\)/);
    const field = rule(`${P} .tch-made .tch-find__field`);
    expect(field).toMatch(/height:\s*var\(--mobile-touch-min, 44px\)/);
    expect(field).toMatch(/font-size:\s*max\(16px/);
  });

  it('puts a row on two lines and scrolls down, never sideways', () => {
    expect(rule(`${P} .tch-made__row`)).toMatch(/grid-template-columns:\s*auto minmax\(0, 1fr\) auto/);
    expect(rule('.tch-made__body')).toMatch(/overflow-y:\s*auto/);
    expect(css).not.toMatch(/overflow-x:\s*(auto|scroll)/);
  });
});

describe('audit:mobile gates clipped content, not only scrollers', () => {
  it('fails a phone row with any element right of the viewport', () => {
    expect(audit).toMatch(/expectShell === 'mobile' && shellOk && m\.overflowCount > 0\) \{\s*[^}]*noscrollFailures\.push/);
  });
});
