import { describe, expect, it } from 'vitest';

import { extractIdentifiers, identifierLexemes, isEntityId } from '../../src/search/identifiers.js';

const lexemes = (text: string): string[] => identifierLexemes(text);

describe('identifiers', () => {
  it('recognises a full entity id and nothing else as one', () => {
    expect(isEntityId('01a2b3c4-5d6e-7f80-9a1b-2c3d4e5f6071')).toBe(true);
    expect(isEntityId(' 01A2B3C4-5D6E-7F80-9A1B-2C3D4E5F6071 ')).toBe(true);
    expect(isEntityId('01a2b3c4')).toBe(false);
    expect(isEntityId('find 01a2b3c4-5d6e-7f80-9a1b-2c3d4e5f6071')).toBe(false);
  });

  it('indexes a uuid whole and by its 8-character prefix', () => {
    expect(lexemes('see 01a2b3c4-5d6e-7f80-9a1b-2c3d4e5f6071 for more')).toEqual(
      expect.arrayContaining(['01a2b3c4-5d6e-7f80-9a1b-2c3d4e5f6071', '01a2b3c4']),
    );
  });

  it('finds commit hashes, and does not take a plain word or number for one', () => {
    expect(lexemes('fixed in 3f9a2b7c1d and 9fceb02')).toEqual(expect.arrayContaining(['3f9a2b7c1d', '9fceb02']));
    expect(lexemes('the facade was defaced in 1234567')).not.toContain('facade');
    expect(lexemes('the facade was defaced')).toEqual([]);
  });

  it('finds issue and PR numbers', () => {
    expect(lexemes('merged #1618 after #7')).toEqual(expect.arrayContaining(['#1618', '1618', '#7', '7']));
  });

  it('finds paths and file names, with their parts', () => {
    const found = lexemes('edit packages/server/src/facade/handlers/collections.ts then run');
    expect(found).toEqual(expect.arrayContaining([
      'packages/server/src/facade/handlers/collections.ts',
      'collections.ts',
      'collections',
      'handlers',
    ]));
    expect(lexemes('see DESIGN.md')).toEqual(expect.arrayContaining(['design.md', 'design']));
  });

  it('finds dotted, snake_case and camelCase names, with their parts', () => {
    expect(lexemes('call search.query now')).toEqual(expect.arrayContaining(['search.query', 'search', 'query']));
    expect(lexemes('set restart_ingest_worker')).toEqual(expect.arrayContaining(['restart_ingest_worker', 'restart', 'ingest', 'worker']));
    expect(lexemes('in parseSessionToken')).toEqual(expect.arrayContaining(['parsesessiontoken', 'parse', 'session', 'token']));
    expect(lexemes('the TM8_SEARCH_BUDGET_MS knob')).toEqual(expect.arrayContaining(['tm8_search_budget_ms', 'budget']));
  });

  it('keeps a tracker key whole, with its two halves', () => {
    expect(lexemes('reported as SUP-2291 by support')).toEqual(expect.arrayContaining(['sup-2291', 'sup', '2291']));
    expect(extractIdentifiers('see E2E-14')[0]?.kind).toBe('key');
    // Lowercase hyphenated words are prose.
    expect(lexemes('a follow-up on covid-19')).toEqual([]);
  });

  it('leaves prose alone', () => {
    expect(lexemes('The quick brown fox jumps over the lazy dog. It was e.g. tired, i.e. asleep.')).toEqual([]);
    expect(lexemes('Sentence one.Sentence two')).not.toContain('one.sentence');
  });

  it('lowercases, deduplicates and honours the limit', () => {
    expect(lexemes('ParseConfig parseConfig PARSE_CONFIG')).toEqual(expect.arrayContaining(['parseconfig', 'parse_config', 'parse', 'config']));
    expect(new Set(lexemes('a.b.c a.b.c a.b.c')).size).toBe(lexemes('a.b.c a.b.c a.b.c').length);
    expect(identifierLexemes(Array.from({ length: 500 }, (_, i) => `name_${i}`).join(' '), 50).length).toBeLessThanOrEqual(50);
  });

  it('reports where each identifier was and what kind it is', () => {
    const found = extractIdentifiers('fix #42 in search.query');
    expect(found.map((id) => id.kind)).toEqual(['number', 'dotted']);
    expect(found[0]?.raw).toBe('#42');
    expect('fix #42 in search.query'.slice(found[1]!.index, found[1]!.index + found[1]!.raw.length)).toBe('search.query');
  });

  it('looks past an unbroken run that is too long to be a handle, and keeps counting where it is', () => {
    const text = `${'a-'.repeat(400)} see src/search/query.ts`;
    const path = extractIdentifiers(text).find((id) => id.kind === 'path');
    expect(path?.raw).toBe('src/search/query.ts');
    expect(path?.index).toBe(text.indexOf('src/'));
    expect(lexemes('-'.repeat(2_000))).toEqual([]);
  });
});
