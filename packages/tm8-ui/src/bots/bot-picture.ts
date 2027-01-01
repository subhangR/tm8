/**
 * THE FLAT BOT FOR A CANVAS: `BotDrawing` as a picture that stands on the underside of its neck, with its colours written
 * in, since a picture cannot ask the page for them.
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { BotDrawing, SCALE } from './BotDrawing';
import { familyOf, jobOf, underOf } from './characters';
import type { BotFinish } from './finish-store';
import type { BotLook } from './resolve';

/** In hundredths of half a head, as the drawing counts: where the picture begins, how large it is, and where the neck and the eyes are in it. */
export interface BotPicture { svg: string; x: number; y: number; w: number; h: number; neck: number; eyes: { x: number; y: number } }

/** `eyes`: another colour than the company's, or `null` for none. */
export function botPicture(look: BotLook, finish: BotFinish, detail: 'small' | 'full', colour: (name: string) => string, eyes?: string | null): BotPicture {
  const holder = document.createElement('div'), root = createRoot(holder);
  flushSync(() => root.render(createElement(BotDrawing, { ...look, finish, detail })));
  const svg = holder.querySelector('svg')!, own = detail === 'full' ? SCALE[look.tier] : 1, off = (1 - own) * 60;
  const fam = familyOf(jobOf(look.job)!.fam), under = underOf(fam) * 100, neck = off + own * (detail === 'full' ? under + 21 + (look.tier - 1) * 15.5 : under);
  let [x, y, w, h] = svg.getAttribute('viewBox')!.split(' ').map(Number) as [number, number, number, number];
  /* Below the neck there is only room for the ring of the effort. */
  if (detail === 'full') h = Math.max(neck, 125 * own) + 8 - y;
  svg.setAttribute('viewBox', `${x} ${y} ${w} ${h}`);
  svg.setAttribute('width', String(w));
  svg.setAttribute('height', String(h));
  const glow = `${look.company}-glow`;
  const words = new XMLSerializer().serializeToString(svg).replace(/var\(--pn-bot-([\w-]+)\)/g, (_, name: string) => (name === glow && eyes !== undefined ? eyes ?? 'transparent' : colour(name)));
  root.unmount();
  return { svg: words, x, y, w, h, neck, eyes: { x: fam.face[0] * 46 * own, y: off - fam.face[2] * 100 * own } };
}
