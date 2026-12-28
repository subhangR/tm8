import { describe, expect, it } from 'vitest';

import { buildDocument, embeddingText, parseSource, type SearchSource } from '../../src/search/document.js';

const source = (overrides: Partial<SearchSource> = {}): SearchSource => ({
  kind: 'doc',
  spaceId: '01a2b3c4-0000-7000-8000-000000000001',
  version: 3,
  title: 'Matchmaking design',
  header: '',
  body: '# Bands\n\nPlayers are matched within a rating band. See parseRatingBand in match/bands.ts.',
  format: 'markdown',
  anchorId: null,
  anchorTitle: null,
  ...overrides,
});

describe('buildDocument', () => {
  it('builds passages with hashes, identifiers and the embed flag', () => {
    const doc = buildDocument(source());
    expect(doc.version).toBe(3);
    expect(doc.title).toBe('Matchmaking design');
    expect(doc.chunks).toHaveLength(1);
    expect(doc.chunks[0]?.heading).toBe('Bands');
    expect(doc.chunks[0]?.embed).toBe(true);
    expect(doc.chunks[0]?.ids).toEqual(expect.arrayContaining(['parseratingband', 'match/bands.ts', 'bands.ts']));
    expect(doc.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(doc.chunks[0]?.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is stable for the same source and changes when anything searchable changes', () => {
    const base = buildDocument(source());
    expect(buildDocument(source())).toEqual(base);
    expect(buildDocument(source({ version: 9 })).hash).toBe(base.hash);
    expect(buildDocument(source({ title: 'Matchmaking plan' })).hash).not.toBe(base.hash);
    expect(buildDocument(source({ header: 'priority high' })).hash).not.toBe(base.hash);
    expect(buildDocument(source({ body: 'Different.' })).hash).not.toBe(base.hash);
    expect(buildDocument(source({ anchorId: '01a2b3c4-0000-7000-8000-000000000009' })).hash).not.toBe(base.hash);
  });

  it('keeps the hash of an untouched passage when another passage is edited', () => {
    const section = (name: string, word: string): string => `## ${name}\n\n${Array.from({ length: 150 }, (_, i) => `${word}${i}`).join(' ')}.`;
    const before = buildDocument(source({ body: `${section('One', 'a')}\n\n${section('Two', 'b')}\n\n${section('Three', 'c')}` }));
    const after = buildDocument(source({ body: `${section('One', 'a')}\n\n${section('Two', 'changed')}\n\n${section('Three', 'c')}` }));
    expect(before.chunks).toHaveLength(3);
    expect(after.chunks[0]?.hash).toBe(before.chunks[0]?.hash);
    expect(after.chunks[1]?.hash).not.toBe(before.chunks[1]?.hash);
    expect(after.chunks[2]?.hash).toBe(before.chunks[2]?.hash);
    expect(after.hash).not.toBe(before.hash);
  });

  it('gives a title-only entity one passage, and does not embed a name', () => {
    const doc = buildDocument(source({ kind: 'task', body: '' }));
    expect(doc.chunks).toEqual([expect.objectContaining({ ord: 0, body: '', embed: false })]);
    const long = buildDocument(source({ kind: 'task', title: 'Rotate the ingest signing key before the audit', body: '' }));
    expect(long.chunks[0]?.embed).toBe(true);
    const member = buildDocument(source({ kind: 'member', title: 'Alexandria Montgomery-Fitzgerald', body: '' }));
    expect(member.chunks[0]?.embed).toBe(false);
  });

  it('indexes the entity id and its tail as title identifiers', () => {
    const doc = buildDocument(source(), { entityId: '01A2B3C4-5d6e-7f80-9a1b-2c3d4e5f6071' });
    expect(doc.titleIds.slice(0, 2)).toEqual(['01a2b3c4-5d6e-7f80-9a1b-2c3d4e5f6071', '2c3d4e5f6071']);
    expect(doc.hash).toBe(buildDocument(source()).hash);
  });

  it('gives repeated passages distinct hashes', () => {
    const block = Array.from({ length: 150 }, (_, i) => `same${i}`).join(' ') + '.';
    const doc = buildDocument(source({ body: `## A\n\n${block}\n\n## A\n\n${block}`, format: 'markdown' }));
    expect(doc.chunks).toHaveLength(2);
    expect(new Set(doc.chunks.map((chunk) => chunk.hash)).size).toBe(2);
  });

  it('clips a runaway title and collapses its whitespace', () => {
    const doc = buildDocument(source({ title: `  A\n\ttitle   ${'x'.repeat(1000)}` }));
    expect(doc.title.startsWith('A title x')).toBe(true);
    expect(doc.title.length).toBeLessThanOrEqual(300);
  });
});

describe('parseSource', () => {
  it('narrows a claim payload and rejects what is not one', () => {
    expect(parseSource(null)).toBeNull();
    expect(parseSource({ kind: 'doc' })).toBeNull();
    expect(parseSource({ kind: 'doc', spaceId: 's', version: '4', title: 't', format: 'weird' })).toEqual({
      kind: 'doc', spaceId: 's', version: 4, title: 't', header: '', body: '', format: 'text', anchorId: null, anchorTitle: null,
    });
  });
});

/**
 * A text is cut inside the server's own process, which answers nobody
 * meanwhile. So whatever a member writes, one document has to be done in a
 * moment. Each of these took between one and ten seconds, and the first three
 * would have taken hours at full length: they are short so that this test fails
 * in seconds.
 */
describe('no text holds the server up', () => {
  const LONGEST = 1_000_000; // as much as is read of one entity
  const fill = (part: string, length = LONGEST): string => part.repeat(Math.ceil(length / part.length)).slice(0, length);
  it.each([
    ['a heading with spaces in the middle', `# a${fill(' ', 3_000)}x`],
    ['a heading with marks in the middle', `# a ${fill('#', 60_000)}x`],
    ['spaces inside a line', `x${fill(' ', 60_000)}x`],
    ['a ruler of dashes', fill('-')],
    ['a ruler of dots', fill('.')],
    ['a-a-a', fill('a-')],
    ['a.1.1', `a${fill('.1')}`],
    ['./././', fill('./')],
    ['a code block that never ends', `\`\`\`\n${fill('a-')}`],
  ])('%s', (_name, body) => {
    const started = performance.now();
    buildDocument(source({ body }));
    expect(performance.now() - started).toBeLessThan(1_500);
  });
});

describe('embeddingText', () => {
  it('puts the kind, title and heading in front of the passage', () => {
    expect(embeddingText({ kind: 'doc', title: 'Design', heading: 'Bands', body: 'It widens.' })).toBe('doc: Design › Bands\nIt widens.');
    expect(embeddingText({ kind: 'task', title: 'Fix login', heading: '', body: '' })).toBe('task: Fix login');
    expect(embeddingText({ kind: 'message', title: '', heading: '', body: 'deploy is paused', anchorTitle: 'Ops' })).toBe('message in Ops\ndeploy is paused');
  });
});
