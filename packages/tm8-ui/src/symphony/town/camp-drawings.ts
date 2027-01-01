/** THE SAME THINGS DRAWN FLAT: the platform with what is new, a mailbox, and the clock. */
import { PLATFORM } from './camp';
import type { Clock, FreshKind } from './extras';
import { darker as D, lighter as L, type Paint } from './paint';
import { box, disc, line, poly, ring, type Ctx } from './strokes';

const LETTERS_MAX = 5;
const letter = (g: Ctx, paint: Paint, x: number, y: number) => { const { of: c } = paint; box(g, c('paper'), x - .36, y - .44, .72, .44, .04); line(g, c('metal'), .05, [x - .34, y - .42], [x, y - .18], [x + .34, y - .42]); disc(g, c('rose'), x, y - .18, .07); };

/** The middle of the foot of each is at zero, and up is less. */
export const drawThing: Readonly<Record<FreshKind | 'letter', (g: Ctx, paint: Paint) => void>> = {
  papers: (g, { of: c }) => { poly(g, D(c('paper'), .2), [-.5, -.06], [.5, -.06], [.66, -.9], [-.34, -.9]); poly(g, c('paper'), [-.52, -.12], [.48, -.12], [.64, -.98], [-.36, -.98]); for (let i = 0; i < 3; i += 1) line(g, c('metal'), .06, [-.22 + i * .04, -.34 - i * .2], [.36 + i * .04, -.34 - i * .2]); },
  picture: (g, { of: c }) => { box(g, D(c('wood'), .15), -.8, -1.25, 1.6, 1.22, .06); box(g, c('note-3'), -.67, -1.13, 1.34, .98, .03); poly(g, c('leaf-2'), [-.67, -.15], [-.67, -.45], [-.25, -.8], [.1, -.45], [.35, -.62], [.67, -.35], [.67, -.15]); disc(g, c('gold'), .4, -.9, .13); },
  box: (g, { of: c }) => { box(g, c('peach'), -.48, -.72, .96, .72, .05); box(g, D(c('peach'), .16), -.48, -.92, .96, .24, .05); box(g, c('cream'), -.1, -.92, .2, .92, .02); },
  letter: (g, paint) => letter(g, paint, 0, 0),
};
export function drawPlatform(g: Ctx, { of: c }: Paint): void {
  const w = PLATFORM.w / 2, d = PLATFORM.d * .86;
  box(g, D(c('wood'), .35), -w, -.35, 2 * w, .32, .08);
  for (let i = 0; i < 5; i += 1) box(g, i % 2 ? c('wood') : L(c('wood'), .12), -w, -.3 - ((i + 1) * d) / 5, 2 * w, d / 5 - .04, .04);
}
export function drawMailbox(g: Ctx, letters: number, long: boolean, paint: Paint): void {
  const c = paint.of, SLATE = c('slate'), ROSE = c('rose');
  box(g, D(c('trunk'), .1), -.1, -1.05, .2, 1, .03);
  g.fillStyle = SLATE; g.beginPath(); g.moveTo(-.5, -.95); g.lineTo(-.5, -1.55); g.arc(0, -1.55, .5, Math.PI, 0); g.lineTo(.5, -.95); g.closePath(); g.fill();
  box(g, c('ink'), -.36, -1.55, .72, .5, .06);
  for (let i = 0; i < Math.min(letters, LETTERS_MAX); i += 1) letter(g, paint, ((i % 3) - 1) * .06, -.92 - i * .13);
  if (long) { line(g, ROSE, .1, [.56, -1.2], [.56, -2.35]); box(g, ROSE, .56, -2.4, .5, .34, .03); } else { line(g, D(ROSE, .25), .1, [.56, -1.4], [1.05, -1.4]); box(g, D(ROSE, .25), .8, -1.38, .3, .3, .03); }
}
/** `turn`: how far its hand is, from 0 to 1. */
export function drawClock(g: Ctx, state: Clock, turn: number, { of: c }: Paint): void {
  const SLATE = c('slate'), INK = c('ink'), y = -3.5;
  box(g, SLATE, -.6, -.25, 1.2, .25, .08); line(g, SLATE, .28, [0, -.2], [0, -2.6]); disc(g, SLATE, 0, y, 1.05); disc(g, state === 'off' ? D(c('cream'), .2) : state === 'failed' ? L(c('rose'), .6) : c('cream'), 0, y, .86);
  for (let i = 0; i < 12; i += 1) disc(g, INK, Math.sin((i / 12) * 6.283) * .7, y + Math.cos((i / 12) * 6.283) * .7, .05);
  const hand = (share: number, long: number, wide: number) => line(g, INK, wide, [0, y], [Math.sin(share * 6.283) * long, y - Math.cos(share * 6.283) * long]);
  hand(turn, .6, .08); hand(turn / 12 + .22, .4, .11);
  if (state === 'failed') line(g, c('rose'), .12, [-.3, y - .7], [.08, y - .2], [-.18, y + .1], [.22, y + .72]); else ring(g, D(SLATE, .2), .06, 0, y, .9);
}
