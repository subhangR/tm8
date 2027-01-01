/** THE PLACES OF THE DISPATCHER, AN ADVISOR AND THE DREAMER, IN 3D. */
import { darker as D, lighter as L, type Paint } from './paint';
import { POST, STOOL } from './roles';
import type { Solid } from './solids';

/** Letters in a rack of pigeonholes, behind a counter. Who sorts them stands between the two. `open`: somebody does. */
export function postSolid(s: Solid, open: boolean, paint: Paint): void {
  const c = paint.of, WOOD = open ? c('wood') : L(c('wood'), .35), SLATE = c('slate'), PAPER = c('paper'), ROSE = c('rose'), half = POST.w / 2;
  s.box(D(WOOD, .25), POST.w + .3, .1, POST.d + 1.1, 0, 0, .1);
  s.box(D(WOOD, .12), POST.w, 2.9, .16, 0, .1, -1.15).box(WOOD, POST.w + .2, .14, .62, 0, 2.95, -.95).box(WOOD, POST.w + .2, .12, .55, 0, .78, -.9);
  for (let i = 0; i < 6; i += 1) s.box(WOOD, .1, 2.9, .55, -half + (i * POST.w) / 5, .1, -.9);
  for (const y of [1.5, 2.22]) s.box(WOOD, POST.w, .09, .5, 0, y, -.9);
  /* Not every hole is full. */
  const tints = [PAPER, c('note-3'), c('note'), c('note-2')];
  for (let n = 0; n < 15; n += 1) if (n % 4 !== 2) s.box(tints[(n * 3) % 4]!, .62, .1 + ((n * 2) % 3) * .1, .36, -half + .5 + (n % 5), .92 + Math.trunc(n / 5) * .7, -.86);
  s.box(SLATE, 2.6, .86, .16, 0, 3.15, -.95).box(PAPER, 1.02, .6, .06, 0, 3.28, -.84).bar(ROSE, .035, [-.48, 3.84, -.79], [0, 3.52, -.79]).bar(ROSE, .035, [.48, 3.84, -.79], [0, 3.52, -.79]);
  s.box(WOOD, POST.w, .14, .74, 0, .98, 1.05).box(D(WOOD, .12), POST.w - .2, .9, .46, 0, .1, 1.02);
  for (const x of [-1.5, 0, 1.5]) s.box(L(WOOD, .14), 1.1, .56, .04, x, .26, 1.27);
  if (open) s.box(PAPER, .6, .22, .42, -1.7, 1.12, 1.02, .2).box(PAPER, .58, .05, .4, 1.5, 1.12, 1.05, -.25).box(PAPER, .58, .05, .4, 1.62, 1.17, 1, .1).rod(c('gold'), .2, .24, .12, .8, 1.12, 1.15, 14).ball(c('gold'), .17, .8, 1.26, 1.15, 1, .7);
}
export function stoolSolid(s: Solid, paint: Paint): void {
  const WOOD = paint.of('wood');
  for (let i = 0; i < 3; i += 1) { const a = (i / 3) * 6.283 + .5; s.bar(D(WOOD, .2), .07, [Math.sin(a) * .5, .02, Math.cos(a) * .5], [Math.sin(a) * .3, STOOL - .1, Math.cos(a) * .3]); }
  s.rod(WOOD, .52, .52, .12, 0, STOOL - .14, 0, 20).rod(paint.of('rose'), .46, .5, .1, 0, STOOL - .04, 0, 20);
}
/** What the dreamer has on its desk: a box of cards in a row, and a lamp like a small moon. `top`: how high the table is. */
export function memoriesSolid(s: Solid, open: boolean, top: number, paint: Paint): void {
  const c = paint.of, BOX = c('trunk');
  s.box(BOX, 1.3, .42, .86, .45, top, .02).box(D(BOX, .25), 1.14, .05, .7, .45, top + .4, .02);
  ['note', 'note-3', 'paper', 'note-2', 'note-3'].forEach((tint, i) => s.box(c(tint), .98, .62 + (i % 2) * .1, .05, .45 + ((i % 3) - 1) * .04, top + .12, -.24 + i * .13, 0, -.12));
  s.box(c('note'), .5, .04, .4, -.25, top, .34, .3).rod(c('metal'), .2, .24, .08, -.82, top, 0, 14).rod(c('metal'), .05, .05, .55, -.82, top + .06, 0, 8);
  s.glow = open;
  s.ball(open ? L(c('note'), .45) : D(c('metal'), .1), .33, -.82, top + .86, 0);
  s.glow = false;
}
