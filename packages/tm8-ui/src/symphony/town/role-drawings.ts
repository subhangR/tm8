/** THE SAME PLACES DRAWN FLAT: the post office in two halves, so that one can stand between them, a stool, and the desk of the dreamer. */
import { darker as D, lighter as L, type Paint } from './paint';
import { POST } from './roles';
import { box, disc, line, type Ctx } from './strokes';

const HALF = POST.w / 2;
const woodOf = (open: boolean, { of: c }: Paint): string => (open ? c('wood') : L(c('wood'), .35));
/** The rack with its pigeonholes and the sign over it. */
export function drawRack(g: Ctx, open: boolean, paint: Paint): void {
  const c = paint.of, WOOD = woodOf(open, paint), tints = ['paper', 'note-3', 'note', 'note-2'].map(c);
  box(g, D(WOOD, .2), -HALF, -2.75, POST.w, 2.65, .1);
  for (let n = 0; n < 15; n += 1) {
    const x = -HALF + .12 + (n % 5) * .97, y = -2.58 + Math.trunc(n / 5) * .8;
    box(g, D(WOOD, .42), x, y, .86, .66, .05);
    if (n % 4 !== 2) for (let i = 0; i <= (n * 2) % 3; i += 1) box(g, tints[(n * 3 + i) % 4]!, x + .09, y + .5 - i * .15, .68, .12, .03);
  }
  box(g, L(WOOD, .1), -HALF - .1, -2.95, POST.w + .2, .26, .08);
  box(g, c('slate'), -1.25, -3.85, 2.5, .95, .14); box(g, c('paper'), -.5, -3.7, 1, .64, .05);
  line(g, c('rose'), .08, [-.44, -3.64], [0, -3.34], [.44, -3.64]);
}
export function drawCounter(g: Ctx, open: boolean, paint: Paint): void {
  const c = paint.of, WOOD = woodOf(open, paint), PAPER = c('paper');
  box(g, D(WOOD, .2), -HALF + .1, -1.15, POST.w - .2, 1.1, .08);
  for (const x of [-1.5, 0, 1.5]) box(g, D(WOOD, .08), x - .6, -.88, 1.2, .62, .06);
  box(g, WOOD, -HALF, -1.5, POST.w, .52, .1);
  if (!open) return;
  for (let i = 0; i < 3; i += 1) box(g, i % 2 ? c('note-3') : PAPER, -2.05 + i * .04, -1.5 - i * .11, .66, .24, .03);
  box(g, PAPER, 1.25, -1.44, .6, .3, .03); disc(g, c('gold'), .72, -1.42, .2, .8);
}
export function drawStool(g: Ctx, paint: Paint): void {
  const WOOD = paint.of('wood');
  for (const x of [-1, 0, 1]) line(g, D(WOOD, .22), .12, [x * .3, -.5], [x * .42, -.06]);
  disc(g, WOOD, 0, -.55, .52, .5); disc(g, paint.of('rose'), 0, -.62, .47, .48);
}
export function drawMemories(g: Ctx, open: boolean, top: number, paint: Paint): void {
  const c = paint.of, BOX = c('trunk');
  ['note', 'note-3', 'paper', 'note-2'].forEach((tint, i) => box(g, c(tint), -.06 + ((i % 3) - 1) * .05, top - 1.06 + i * .13, 1, .8, .05));
  box(g, BOX, -.2, top - .52, 1.3, .6, .08); box(g, L(BOX, .25), .2, top - .34, .5, .2, .04);
  line(g, c('metal'), .1, [-.78, top + .02], [-.78, top - .6]); box(g, c('metal'), -1, top - .06, .44, .12, .05);
  disc(g, open ? L(c('note'), .45) : D(c('metal'), .1), -.78, top - .82, .34);
}
