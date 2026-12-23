// @vitest-environment jsdom
/** WORDS IN LINES: an agent may write a hint of any length, and the tab must not stop to measure what no box can hold. */
import { beforeAll, expect, it, vi } from 'vitest';

/** 6 px a letter, and nothing for a letter without width. `measured` counts the letters somebody asked about. */
let measured = 0;
let linesOf: typeof import('./wrap').linesOf;
beforeAll(async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ measureText: (text: string) => { measured += text.length; return { width: text.replace(/​/g, '').length * 6 }; } } as never);
  ({ linesOf } = await import('./wrap'));
});
const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i % 10}`).join(' ');

it('measures only what can stand on the lines, however long the text is', () => {
  for (const max of [1, 2, 3, 5]) {
    const short = linesOf(words(80), 130, '400 12px a', max);
    expect(short).toHaveLength(max);
    expect(short.at(-1)).toMatch(/…$/);
    /* 20,000 characters give the same lines as a few hundred, and so does one word as long as that. */
    measured = 0;
    expect(linesOf(words(3400), 130, '400 12px b', max)).toEqual(short);
    expect(linesOf('x'.repeat(20_000), 130, '400 12px b', max)).toEqual([`${'x'.repeat(20)}…`]);
    expect([max, measured < 200_000]).toEqual([max, true]);
  }
});

it('says with an ellipsis that there is more, also where the first part of a long text has no width', () => {
  for (const max of [1, 2, 3]) expect(linesOf(`Safe${'​'.repeat(2000)} and open to everybody`, 130, '400 12px a', max).at(-1)).toMatch(/…$/);
});
