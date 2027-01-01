/**
 * WHAT STANDS BESIDE A DESK: a sign over it when something is the matter, and its pull request as a parcel on the floor. When
 * all goes well there is no sign. One sign at most, the one that stops the work the most.
 */
import type { TownSpot } from './model';
import { darker as D, lighter as L, type Paint } from './paint';
import type { PullState } from './status';
import type { Ctx } from './strokes';

/** `bolt`: the one that worked on it broke off. `lock`: it cannot go on. `late`: its day has passed, or comes too soon. */
export type Sign = 'bolt' | 'lock' | 'late';
export const signOf = (spot: TownSpot): Sign | null => (spot.place === 'done' ? null : spot.state === 'blocked' ? 'lock' : spot.late ? 'late' : null);
/** A bare desk waits to be started. Every other one is lit, whether somebody is at it or not. */
export const isLit = (spot: TownSpot): boolean => spot.state !== 'todo';
export const BOLT: readonly (readonly [number, number])[] = [[.12, 1.5], [-.5, .62], [-.06, .62], [-.22, 0], [.5, .94], [.06, .94], [.34, 1.5]];

/** The middle of its foot is at zero, and up is less. */
export function drawSign(g: Ctx, sign: Sign, paint: Paint): void {
  const c = paint.of, INK = c('ink'), SLATE = c('slate'), GOLD = c('gold');
  const shape = (colour: string, edge: number) => { g.beginPath(); BOLT.forEach(([x, y], i) => (i ? g.lineTo(x, -y - .1) : g.moveTo(x, -y - .1))); g.closePath(); g.lineWidth = edge; g.strokeStyle = INK; if (edge) g.stroke(); g.fillStyle = colour; g.fill(); };
  const box = (colour: string, x: number, y: number, w: number, h: number, r: number) => { g.fillStyle = colour; g.beginPath(); g.roundRect(x, y, w, h, r); g.fill(); };
  if (sign === 'bolt') { shape(GOLD, .24); return; }
  if (sign === 'lock') {
    g.strokeStyle = c('metal'); g.lineWidth = .2; g.beginPath(); g.moveTo(-.34, -.9); g.lineTo(-.34, -1.3); g.arc(0, -1.3, .34, Math.PI, 0); g.lineTo(.34, -.9); g.stroke();
    box(SLATE, -.57, -1, 1.14, .95, .14); box(GOLD, -.06, -.58, .12, .34, .04); g.fillStyle = GOLD; g.beginPath(); g.arc(0, -.62, .14, 0, 7); g.fill();
    return;
  }
  const glass = L(c('note-3'), .5), WOOD = c('wood');
  for (const s of [-1, 1]) { g.fillStyle = glass; g.beginPath(); g.moveTo(-.36, -.77 + s * .58); g.lineTo(.36, -.77 + s * .58); g.lineTo(0, -.77); g.closePath(); g.fill(); }
  g.fillStyle = c('fire'); g.beginPath(); g.moveTo(-.28, -.19); g.lineTo(.28, -.19); g.lineTo(0, -.54); g.closePath(); g.fill();
  box(WOOD, -.5, -.2, 1, .17, .05); box(WOOD, -.5, -1.5, 1, .17, .05);
}
export function drawParcel(g: Ctx, state: PullState, paint: Paint): void {
  const c = paint.of, CARD = c('peach');
  const box = (colour: string, x: number, y: number, w: number, h: number) => { g.fillStyle = colour; g.beginPath(); g.roundRect(x, y, w, h, .05); g.fill(); };
  const line = (colour: string, w: number, ...dots: (readonly [number, number])[]) => { g.strokeStyle = colour; g.lineWidth = w; g.beginPath(); dots.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke(); };
  box(CARD, -.5, -.82, 1, .78); box(D(CARD, .16), -.5, -1.02, 1, .24);
  if (state === 'fix') {
    box(D(CARD, .55), -.46, -1.02, .92, .2); line(CARD, .12, [-.48, -1.02], [-.74, -1.28]); line(CARD, .12, [.48, -1.02], [.76, -1.22]);
    line(c('rose'), .15, [-.22, -.64], [.22, -.22]); line(c('rose'), .15, [.22, -.64], [-.22, -.22]);
    return;
  }
  box(c('cream'), -.1, -1.02, .2, .98);
  if (state === 'ready') { g.fillStyle = c('tick'); g.beginPath(); g.arc(0, -.44, .29, 0, 7); g.fill(); line(c('paper'), .09, [-.14, -.44], [-.03, -.33], [.15, -.56]); }
  if (state === 'checks') for (const x of [-.27, 0, .27]) { g.fillStyle = c('book'); g.beginPath(); g.arc(x, -.43, .1, 0, 7); g.fill(); }
}
