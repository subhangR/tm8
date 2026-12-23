// @vitest-environment jsdom
/** WORDS IN LINES: an agent may write a hint of any length, and the tab must not stop to measure what no box can hold. */
import { expect, it, vi } from 'vitest';

it('measures only what can stand on the lines, however long the text is', async () => {
  let measured = 0;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ measureText: (text: string) => { measured += text.length; return { width: text.length * 6 }; } } as never);
  const { linesOf } = await import('./wrap');
  const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i % 10}`).join(' ');
  for (const max of [1, 2, 3, 5]) {
    const short = linesOf(words(60), 130, '400 12px a', max);
    measured = 0;
    /* 20,000 characters give the same lines as a few hundred. */
    expect(linesOf(words(3400), 130, '400 12px b', max)).toEqual(short);
    expect([max, measured < 100_000]).toEqual([max, true]);
    expect(short).toHaveLength(max);
    expect(short.at(-1)).toMatch(/…$/);
  }
});
