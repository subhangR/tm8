// The ring of the last output: it gives back what went in, byte for byte, however large or small the pieces were.
import { describe, expect, it } from 'vitest';

import { OutputBuffer } from '../src/output-buffer.js';

const chunksOf = (ring: OutputBuffer) => (ring as unknown as { chunks: Buffer[] }).chunks.length;

describe('the ring of the last output', () => {
  it.each([[1], [7], [4_095], [4_096], [5_000], [1, 9_000, 2, 3, 4_096, 700]])('gives back what went in, in pieces of %j', (...sizes) => {
    const cap = 64 * 1024, ring = new OutputBuffer(cap);
    // A pattern whose length fits none of the sizes, so that a byte in the wrong place is seen.
    const all = Buffer.from(Array.from({ length: 200_000 }, (_, i) => i % 251));
    for (let at = 0, i = 0; at < all.length; i += 1) {
      const end = Math.min(at + sizes[i % sizes.length]!, all.length);
      ring.append(Buffer.from(all.subarray(at, end)));
      at = end;
    }
    expect([ring.totalBytes, all.length - ring.startOffset >= cap - 9_000, all.length - ring.startOffset <= cap]).toEqual([all.length, true, true]);
    for (const from of [ring.startOffset, ring.startOffset + 1, all.length - 5_000, all.length - 1, all.length]) {
      expect(ring.replayFrom(from).data.equals(all.subarray(from))).toBe(true);
    }
  });

  it('costs as much for small pieces as for large ones', () => {
    const ring = new OutputBuffer(1024 * 1024);
    for (let i = 0; i < 2_000_000; i += 1) ring.append(Buffer.from('.'));
    expect(chunksOf(ring)).toBeLessThanOrEqual(257);
  });

  it('leaves alone what it has given out', () => {
    const ring = new OutputBuffer(1024);
    ring.append(Buffer.from('one '));
    const { data } = ring.replayFrom(0);
    ring.append(Buffer.from('two '));
    expect([data.toString(), ring.replayFrom(0).data.toString(), ring.replayFrom(4).data.toString()]).toEqual(['one ', 'one two ', 'two ']);
  });

  it('goes on after everything was let go', () => {
    const ring = new OutputBuffer(1024);
    ring.append(Buffer.from('one '));
    ring.discardBefore(4);
    ring.append(Buffer.from('two '));
    expect([ring.startOffset, ring.replayFrom(4).data.toString()]).toEqual([4, 'two ']);
    // Also when a part of the output never came.
    ring.skip(100);
    ring.append(Buffer.from('three '));
    expect([ring.startOffset, ring.totalBytes, ring.replayFrom(0)]).toMatchObject([108, 114, { base: 108, gap: 108, data: Buffer.from('three ') }]);
  });
});
