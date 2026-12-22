/**
 * A LAYOUT FOR JSDOM, so a chart can be drawn in a test. jsdom gives every box a width of 0 and cannot measure text, and
 * a chart draws nothing until it knows both. This gives each chart box one width and each character one size.
 */
import { afterEach, beforeEach } from 'vitest';

const CHAR = 7;
let width = 600;

/** Text width under this layout, for a test that asks whether a word fits. */
export const textWidth = (text: string | null): number => (text ?? '').length * CHAR;

/** Install the layout for every test in the file. `chartWidth` changes the width before a render. */
export function useChartLayout(): void {
  const proto = window.HTMLElement.prototype;
  const svg = window.SVGElement.prototype as SVGElement & { getComputedTextLength?: () => number };
  const before = Object.getOwnPropertyDescriptor(proto, 'clientWidth');
  beforeEach(() => {
    width = 600;
    Object.defineProperty(proto, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) { return this.classList.contains('ob-plot') ? width : 0; },
    });
    svg.getComputedTextLength = function getComputedTextLength(this: SVGElement) { return textWidth(this.textContent); };
  });
  afterEach(() => {
    if (before) Object.defineProperty(proto, 'clientWidth', before);
    else delete (proto as { clientWidth?: number }).clientWidth;
    delete svg.getComputedTextLength;
  });
}
export const chartWidth = (w: number): void => { width = w; };

/** The drawn words that start left of the chart's box or end right of it, by more than a pixel. */
export function wordsOutside(container: HTMLElement, box: number): string[] {
  return [...container.querySelectorAll<SVGTextElement>('.ob-svg:not(.ob-ruler) text')].flatMap((t) => {
    const x = Number(t.getAttribute('x') ?? 0);
    const w = textWidth(t.textContent) + (t.querySelectorAll('tspan').length > 1 ? 6 : 0);
    const anchor = t.getAttribute('text-anchor');
    const from = anchor === 'end' ? x - w : anchor === 'middle' ? x - w / 2 : x;
    return from < -1 || from + w > box + 1 ? [`"${t.textContent}" ${Math.round(from)}..${Math.round(from + w)}`] : [];
  });
}
