import { describe, expect, it } from 'vitest';

import { chunkText } from '../../src/search/chunk.js';

const para = (words: number, seed: string): string =>
  Array.from({ length: words }, (_, i) => `${seed}${i}`).join(' ') + '.';

describe('chunkText', () => {
  it('returns nothing for empty text and one passage for short text', () => {
    expect(chunkText('')).toEqual([]);
    expect(chunkText('  \n \r\n')).toEqual([]);
    expect(chunkText('One short line.')).toEqual([{ ord: 0, heading: '', body: 'One short line.' }]);
  });

  it('is deterministic', () => {
    const text = `# A\n\n${para(300, 'a')}\n\n## B\n\n${para(300, 'b')}`;
    expect(chunkText(text, 'markdown')).toEqual(chunkText(text, 'markdown'));
  });

  it('splits on headings and carries the heading path', () => {
    const text = [
      '# Design',
      para(60, 'intro'),
      '## Matchmaking',
      para(60, 'match'),
      '### Rating bands',
      para(60, 'band'),
      '## Lobbies',
      para(60, 'lobby'),
    ].join('\n\n');
    const chunks = chunkText(text, 'markdown');
    expect(chunks.map((chunk) => chunk.heading)).toEqual([
      'Design',
      'Design › Matchmaking',
      'Design › Matchmaking › Rating bands',
      'Design › Lobbies',
    ]);
    expect(chunks[2]?.body).toContain('band0');
    expect(chunks.map((chunk) => chunk.ord)).toEqual([0, 1, 2, 3]);
  });

  it('does not read headings in plain text', () => {
    const chunks = chunkText('# not a heading\n\nbody', 'text');
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.heading).toBe('');
    expect(chunks[0]?.body).toContain('# not a heading');
  });

  it('keeps a short section with what follows rather than making a sliver', () => {
    const chunks = chunkText(`# Top\n\nTiny.\n\n## Next\n\n${para(40, 'n')}`, 'markdown');
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.heading).toBe('Top');
    expect(chunks[0]?.body).toContain('Next');
    expect(chunks[0]?.body).toContain('n39');
  });

  it('packs paragraphs up to the target and never exceeds the maximum', () => {
    const text = Array.from({ length: 30 }, (_, i) => para(40, `p${i}w`)).join('\n\n');
    const chunks = chunkText(text, 'text', { target: 1200, max: 2000 });
    expect(chunks.length).toBeGreaterThan(3);
    for (const chunk of chunks) expect(chunk.body.length).toBeLessThanOrEqual(2000);
    // Nothing lost: every paragraph's first word is somewhere.
    for (let i = 0; i < 30; i += 1) expect(chunks.some((chunk) => chunk.body.includes(`p${i}w0 `))).toBe(true);
  });

  it('cuts a long paragraph at sentence ends and overlaps the cut', () => {
    const sentences = Array.from({ length: 80 }, (_, i) => `Sentence number ${i} talks about topic${i} at some length.`);
    const chunks = chunkText(sentences.join(' '), 'text', { target: 600, max: 900, overlap: 80 });
    expect(chunks.length).toBeGreaterThan(4);
    for (const chunk of chunks) {
      expect(chunk.body.length).toBeLessThanOrEqual(900);
      expect(chunk.body.trimEnd().endsWith('.')).toBe(true);
    }
    // The second passage starts with words from the end of the first.
    const firstTail = chunks[0]!.body.slice(-30);
    expect(chunks[1]!.body.includes(firstTail.slice(firstTail.indexOf(' ') + 1))).toBe(true);
  });

  it('splits a long list by item without overlap', () => {
    const items = Array.from({ length: 120 }, (_, i) => `- item ${i} does a specific thing number ${i}`);
    const chunks = chunkText(items.join('\n'), 'markdown', { target: 800, max: 1200 });
    expect(chunks.length).toBeGreaterThan(3);
    const all = chunks.map((chunk) => chunk.body).join('\n').split('\n');
    expect(all).toEqual(items);
  });

  it('keeps a fenced code block whole when it fits, and does not read headings inside it', () => {
    const code = ['```sh', '# install', 'npm install', '## not a heading', 'npm test', '```'].join('\n');
    const chunks = chunkText(`# Setup\n\n${para(30, 's')}\n\n${code}\n\n${para(30, 't')}`, 'markdown');
    const holder = chunks.find((chunk) => chunk.body.includes('npm install'));
    expect(holder?.body).toContain(code);
    expect(chunks.every((chunk) => !chunk.heading.includes('install'))).toBe(true);
  });

  it('hard-cuts text with no natural break and caps the passage count', () => {
    const blob = 'x'.repeat(10_000);
    const chunks = chunkText(blob, 'text', { target: 1000, max: 1500 });
    expect(chunks.length).toBeGreaterThanOrEqual(7);
    for (const chunk of chunks) expect(chunk.body.length).toBeLessThanOrEqual(1500);

    const many = chunkText(Array.from({ length: 50 }, (_, i) => para(200, `m${i}x`)).join('\n\n'), 'text', { maxChunks: 5 });
    expect(many).toHaveLength(5);
  });

  it('normalises line endings', () => {
    expect(chunkText('a\r\nb\rc')[0]?.body).toBe('a\nb\nc');
  });

  it('reads a heading with its marks, spaces and closing marks, and nothing else', () => {
    const headingOf = (line: string): string | undefined =>
      chunkText(`${para(60, 'v')}\n\n${line}\n\n${para(60, 'w')}`, 'markdown').find((chunk) => chunk.body.includes('w0 '))?.heading;
    for (const [line, title] of [
      ['# Design', 'Design'], ['   ### Three spaces', 'Three spaces'], ['#\tTab', 'Tab'],
      ['## Closed ##', 'Closed'], ['## Closed ##  ', 'Closed'], ['# a # b #', 'a # b'], ['#   wide   ', 'wide'],
      ['#none', ''], ['####### seven', ''], ['    # code', ''],
    ] as const) expect(headingOf(line), line).toBe(title);
    // A paragraph somebody began with `#` is text, and stays findable as text.
    const long = `# ${para(80, 'word')}`;
    const [first] = chunkText(long, 'markdown');
    expect(first?.heading).toBe('');
    expect(first?.body).toContain('word79');
  });

  it('keeps the words of a heading with nothing under it', () => {
    expect(chunkText('# Deploy is done', 'markdown')).toEqual([{ ord: 0, heading: '', body: 'Deploy is done' }]);
    // An outline: every line of it can be found.
    expect(chunkText('# Plan\n## Build\n## Measure\n### Load', 'markdown')).toEqual([{ ord: 0, heading: 'Plan', body: 'Build\n\nMeasure\n\nLoad' }]);
    const last = chunkText(`# Top\n\n${para(60, 'w')}\n\n## Open questions`, 'markdown');
    expect(last.map((chunk) => chunk.body).join('\n')).toContain('Open questions');
  });
});
