import { describe, expect, it } from 'vitest';

import { isStopWord, needlesOf, parseQuery, strictText } from '../../src/search/parse.js';

describe('parseQuery', () => {
  it('splits words, phrases and exclusions', () => {
    const parsed = parseQuery('  Rating   bands "new players" -legacy -"old queue"  ');
    expect(parsed.normalized).toBe('Rating bands "new players" -legacy -"old queue"');
    expect(parsed.terms).toEqual(['rating', 'bands']);
    expect(parsed.phrases).toEqual(['new players']);
    expect(parsed.excluded).toEqual(['legacy', 'old queue']);
    expect(parsed.plain).toBe('Rating bands new players');
    expect(parsed.identifierOnly).toBe(false);
    expect(parsed.empty).toBe(false);
    expect(strictText(parsed.terms, parsed.phrases)).toBe('rating bands "new players"');
  });

  it('short-circuits a full entity id', () => {
    const parsed = parseQuery('01A2B3C4-5d6e-7f80-9a1b-2c3d4e5f6071');
    expect(parsed.entityId).toBe('01a2b3c4-5d6e-7f80-9a1b-2c3d4e5f6071');
    expect(parsed.identifierOnly).toBe(true);
  });

  it('takes identifiers out of the words and keeps them exact', () => {
    const parsed = parseQuery('where is restart_ingest_worker called in collections.ts, #1618 3f9a2b7');
    expect(parsed.terms).toEqual(['where', 'is', 'called', 'in']);
    expect(parsed.identifiers.map((id) => [id.lexeme, id.kind, id.prefix])).toEqual([
      ['restart_ingest_worker', 'snake', false],
      ['collections.ts', 'dotted', false],
      ['#1618', 'number', false],
      ['3f9a2b7', 'hex', true],
    ]);
    expect(parsed.identifiers[0]?.parts).toEqual(['restart', 'ingest', 'worker']);
    expect(parsed.entityId).toBeNull();
  });

  it('classifies identifier-only queries, and does not take one CamelCase word for one', () => {
    expect(parseQuery('01a2b3c4').identifierOnly).toBe(true);
    expect(parseQuery('search.query packages/server/src').identifierOnly).toBe(true);
    expect(parseQuery('GitHub').identifierOnly).toBe(false);
    expect(parseQuery('GitHub').identifiers.map((id) => id.lexeme)).toEqual(['github']);
    expect(parseQuery('search.query handler').identifierOnly).toBe(false);
  });

  it('neutralises query syntax', () => {
    const parsed = parseQuery(`it's a & b | !c (( :* <-> '; drop table x; --`);
    for (const term of parsed.terms) expect(term).toMatch(/^[\p{L}\p{N}']+$/u);
    expect(parsed.terms).toContain("it's");
    expect(parsed.terms).not.toContain('or');
    expect(parseQuery('redis OR postgres and kafka').terms).toEqual(['redis', 'postgres', 'kafka']);
  });

  it('treats an unbalanced quote as punctuation and a lone dash as nothing', () => {
    expect(parseQuery('rating "band').terms).toEqual(['rating', 'band']);
    expect(parseQuery('rating - band').terms).toEqual(['rating', 'band']);
    expect(parseQuery('rating - band').excluded).toEqual([]);
    expect(parseQuery('well-known issue').terms).toEqual(['well', 'known', 'issue']);
  });

  it('reports a query with nothing positive in it', () => {
    expect(parseQuery('-only -negatives').empty).toBe(true);
    expect(parseQuery('"" ...').empty).toBe(true);
    expect(parseQuery('a').empty).toBe(false);
  });

  it('caps the number of words and drops repeats', () => {
    const parsed = parseQuery(Array.from({ length: 60 }, (_, i) => `w${i}x`).join(' ') + ' w0x');
    expect(parsed.terms).toHaveLength(24);
  });

  it('folds a one-word phrase into a word and keeps non-Latin words', () => {
    expect(parseQuery('"rating"').terms).toEqual(['rating']);
    expect(parseQuery('Zürich café 東京').terms).toEqual(['zürich', 'café', '東京']);
  });

  it('knows the words that carry no meaning in a question', () => {
    expect(['how', 'Do', 'we', 'the'].every(isStopWord)).toBe(true);
    expect(['runners', 'many', 'ci'].some(isStopWord)).toBe(false);
  });

  it('reads a tracker key as an exact handle', () => {
    const parsed = parseQuery('SUP-2291');
    expect(parsed.identifiers.map((id) => id.lexeme)).toEqual(['sup-2291']);
    expect(parsed.identifierOnly).toBe(true);
  });

  it('lists snippet needles', () => {
    const needles = needlesOf(parseQuery('rating "new players" restart_ingest_worker'), ['Matchmaking']);
    expect(needles).toEqual(expect.arrayContaining(['rating', 'new', 'players', 'restart_ingest_worker', 'restart', 'ingest', 'worker', 'matchmaking']));
  });
});
