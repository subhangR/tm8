/** WHAT THE STYLES OF THE MAP HAVE TO HOLD, where no picture would tell: lines a person can see, and room for a long number. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const [tokens, map] = [css('../../styles/tokens.css'), css('./map.css')];
type Vars = Record<string, string>;
/** The custom properties a rule sets. */
function block(text: string, selector: string): Vars {
  const at = text.indexOf(`${selector} {`);
  expect([selector, at >= 0]).toEqual([selector, true]);
  return Object.fromEntries([...text.slice(at, text.indexOf('}', at)).matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name!, value!.trim()]));
}
const rule = (selector: string) => { const at = map.indexOf(`${selector} {`); return at < 0 ? '' : map.slice(at, map.indexOf('}', at)); };

type Rgb = readonly number[];
function colour(value: string, vars: Vars): Rgb {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1]!.slice(i, i + 2), 16));
  const name = /^var\((--[\w-]+)\)$/.exec(value);
  if (name) return colour(vars[name[1]!]!, vars);
  const mix = /^color-mix\(in srgb, (.+?) ([\d.]+)%, (.+)\)$/.exec(value)!;
  const [a, b, share] = [colour(mix[1]!, vars), colour(mix[3]!, vars), Number(mix[2]) / 100];
  return a.map((one, i) => one * share + b[i]! * (1 - share));
}
const light = (rgb: Rgb): number => {
  const [r, g, b] = rgb.map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: Rgb, b: Rgb): number => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };

describe('the styles of the map', () => {
  it('draw each line at 3 to 1 or more against everything it runs over, in every palette', () => {
    const [warm, warmDark, plain, plainDark] = [".cv2-root", '[data-theme="dark"] .cv2-root', ".cv2-root[data-style='chatgpt']", "[data-theme='dark'] .cv2-root[data-style='chatgpt']"].map((one) => block(tokens, one));
    const [own, dark] = [block(map, '.cv2-root .cr-map'), block(map, "[data-theme='dark'] .cv2-root .cr-map")];
    const palettes: [string, Vars][] = [['warm', { ...warm, ...own }], ['warm, dark', { ...warm, ...warmDark, ...own, ...dark }], ['plain', { ...warm, ...plain, ...own }], ['plain, dark', { ...warm, ...warmDark, ...plain, ...plainDark, ...own, ...dark }]];
    for (const [palette, vars] of palettes) {
      for (const line of ['--m-line', '--m-quiet']) {
        for (const plane of ['--m-ground', '--m-machine', '--m-room']) {
          const found = contrast(colour(vars[line]!, vars), colour(vars[plane]!, vars));
          expect([palette, line, plane, found >= 3 || found.toFixed(2)]).toEqual([palette, line, plane, true]);
        }
      }
    }
  });

  it('give a number of three digits its room: in the lists it makes its mark wider, on the drawing it is set smaller', () => {
    const mark = rule('.cv2-root .cr-map-num');
    expect(mark).not.toMatch(/[; {]width:/);
    /* One or two digits stay in a circle: as wide as it is high, border and all, and not stretched to its column. */
    for (const says of ['box-sizing: border-box;', 'min-width: 24px;', ' height: 24px;', 'justify-self: start;']) expect(mark).toContain(says);
    expect(rule('.cv2-root .cr-map-n[data-long]')).toMatch(/font-size: var\(--pn-fs-micro\)/);
  });
});
