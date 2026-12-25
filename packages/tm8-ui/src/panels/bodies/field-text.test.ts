/**
 * A FIELD'S TEXT KEEPS ITS PARAGRAPHS. A post read as one block, because the
 * value cell folded its line breaks. jsdom loads no stylesheets, so the rule is
 * read from the sheet.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sheet = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** The declarations of every rule for the value cell, in one sheet. */
const valueRules = (css: string) => [...css.matchAll(/([^{}]*\.pn-fields__value[^{}]*)\{([^}]*)\}/g)].map((m) => m[2]!);

describe('the value of a field', () => {
  const panel = valueRules(sheet('../panels.css'));

  it('keeps line breaks, and breaks a long web address instead of widening the page', () => {
    expect(panel).toHaveLength(1);
    expect(panel[0]).toMatch(/white-space:\s*pre-wrap/);
    expect(panel[0]).toMatch(/overflow-wrap:\s*anywhere/);
  });

  it('is not folded again by the phone page', () => {
    const phone = valueRules(sheet('../../mobile-pages/phone-page.css'));
    expect(phone.length).toBeGreaterThan(0);
    for (const rule of phone) expect(rule).not.toMatch(/white-space|overflow-wrap|line-clamp/);
  });
});
