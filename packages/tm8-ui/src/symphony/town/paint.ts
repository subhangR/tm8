/** THE COLOURS OF THE TOWN, read from the tokens of the page it stands on, so day and night are the theme's. */
import { getBotFinish, type BotFinish } from '../../bots/finish-store';

export interface Paint {
  night: boolean;
  /** A colour by the last part of its token: `grass` is `--pn-town-grass`. */
  of(name: string): string;
  /** A colour of the bots: `claude` is `--pn-bot-claude`. */
  bot(name: string): string;
  finish: BotFinish;
}

const parts = (colour: string): number[] => {
  const hex = /^#([0-9a-f]{6})$/i.exec(colour)?.[1];
  return hex ? [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) : (colour.match(/\d+/g) ?? ['128', '128', '128']).slice(0, 3).map(Number);
};
export const rgb = parts;
export function mix(a: string, b: string, t: number): string {
  const p = parts(a), q = parts(b);
  return `rgb(${p.map((v, i) => Math.round(v + (q[i]! - v) * t)).join(',')})`;
}
export const darker = (colour: string, t = .25): string => mix(colour, 'rgb(28,36,48)', t);
export const lighter = (colour: string, t = .25): string => mix(colour, 'rgb(255,255,255)', t);

export function paintOf(host: Element): Paint {
  const tokens = getComputedStyle(host), known = new Map<string, string>(), night = host.closest('[data-theme="dark"]') !== null;
  const read = (token: string): string => tokens.getPropertyValue(token).trim();
  const kept = (key: string, find: () => string): string => { let colour = known.get(key); if (!colour) { colour = find() || 'rgb(128,128,128)'; known.set(key, colour); } return colour; };
  return {
    night,
    /* Only the land and the water have a colour of the night. */
    of: (name) => kept(name, () => (night && read(`--pn-town-night-${name}`)) || read(`--pn-town-${name}`)),
    bot: (name) => kept(`bot ${name}`, () => read(`--pn-bot-${name}`)),
    finish: getBotFinish(),
  };
}
