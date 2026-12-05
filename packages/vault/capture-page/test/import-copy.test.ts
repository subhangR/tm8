/**
 * G-C6-6 (follow-up 01a2015c-9a9c): every row warning and skip reason the
 * import parser can emit has plain-language copy on the import page. This
 * reads the parser SOURCE, so a new code added there fails here until the
 * page can explain it.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { IMPORT_ROW_COPY, warningCopy } from '../src/page.js';

const parser = readFileSync(fileURLToPath(new URL('../../src/import/index.ts', import.meta.url)), 'utf8');

function emittedCodes(): Set<string> {
  const codes = new Set<string>();
  for (const m of parser.matchAll(/warnings\.push\('([a-z_]+)'\)/g)) codes.add(m[1]!);
  for (const m of parser.matchAll(/skipped\.push\(\{[^}]*\}\)/g)) {
    for (const literal of m[0].matchAll(/'([a-z_]+)'/g)) {
      // the `row.type === 'identity'` comparison in a ternary is not a code
      if (!['identity', 'login', 'note', 'card'].includes(literal[1]!)) codes.add(literal[1]!);
    }
  }
  return codes;
}

describe('import page copy', () => {
  it('finds the parser codes (guards the extraction itself)', () => {
    const codes = emittedCodes();
    for (const known of ['ragged_row', 'invalid_row', 'long_field_truncated', 'totp_present', 'missing_url',
      'invalid_payload', 'secret_in_metadata', 'unsupported_identity', 'unsupported_type', 'http_origin',
      'notes_present', 'cvv_column_dropped', 'missing_password', 'unsafe_username', 'unsafe_characters_replaced']) {
      expect(codes, known).toContain(known);
    }
  });

  it('explains every code the parser emits, never the generic fallback', () => {
    const unexplained = [...emittedCodes()].filter(code => !Object.hasOwn(IMPORT_ROW_COPY, code));
    expect(unexplained).toEqual([]);
    for (const code of emittedCodes()) expect(warningCopy(code)).not.toBe('Review this item.');
  });

  it('falls back for an unknown code and does not read the prototype', () => {
    expect(warningCopy('no_such_code')).toBe('Review this item.');
    expect(warningCopy('constructor')).toBe('Review this item.');
    expect(warningCopy('__proto__')).toBe('Review this item.');
  });
});
