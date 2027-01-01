/** THE SAME DESKS DRAWN FLAT. What stands on one says what kind of work it is, and it is lit while somebody works there. */
import { box, disc, line, poly, ring, type Ctx } from './strokes';
import type { Kind } from './kinds';
import { darker, lighter, type Paint } from './paint';
import { drawMemories } from './role-drawings';

/** Where the top of the table is. Zero is the floor, and up is less. */
const TOP = -1.12;

export function drawDesk(g: Ctx, kind: Kind | 'memories', open: boolean, paint: Paint): void {
  const c = paint.of, WOOD = open ? c('wood') : lighter(c('wood'), .5), CREAM = c('cream'), INK = c('ink'), SLATE = c('slate'), GOLD = c('gold'), PAPER = c('paper'), METAL = c('metal'), ROSE = c('rose'), DIM = darker(METAL, .45);
  for (const x of [-1, 1]) line(g, darker(WOOD, .3), .16, [x, -.7], [x, -.12]);
  box(g, darker(WOOD, .2), -1.25, -.95, 2.5, .34, .1);
  box(g, WOOD, -1.25, -1.3, 2.5, .5, .12);
  const sheet = (x: number) => { box(g, PAPER, x, -1.27, .68, .36, .05); line(g, METAL, .05, [x + .12, -1.15], [x + .54, -1.15]); line(g, METAL, .05, [x + .12, -1.02], [x + .42, -1.02]); };
  const computer = () => { box(g, METAL, .1, TOP - .08, .8, .16, .06); box(g, METAL, .4, TOP - .3, .2, .3, .04); box(g, SLATE, -.3, TOP - 1.42, 1.6, 1.2, .14); box(g, INK, -.19, TOP - 1.31, 1.38, .98, .08); box(g, PAPER, -1.14, -1.18, .74, .24, .06); };
  ({
    memories: () => drawMemories(g, open, TOP, paint),
    code: () => {
      computer();
      const lines: [number, number, number, string][] = [[0, 0, .46, 'eye'], [.16, 1, .7, 'note-3'], [.16, 2, .38, 'note'], [.68, 2, .28, 'note-2'], [0, 3, .32, 'eye']];
      for (const [x, row, w, tint] of lines) line(g, open ? c(tint) : DIM, .1, [-.04 + x, TOP - 1.13 + row * .21], [-.04 + x + w, TOP - 1.13 + row * .21]);
    },
    fix: () => {
      computer();
      box(g, open ? lighter(ROSE, .78) : darker(METAL, .5), -.19, TOP - 1.31, 1.38, .98, .08);
      for (const y of [-.2, 0, .2]) for (const s of [-1, 1]) line(g, INK, .07, [.5 + s * .16, TOP - .76 + y], [.5 + s * .46, TOP - .76 + y * 1.5]);
      for (const s of [-1, 1]) line(g, INK, .05, [.5 + s * .06, TOP - 1.05], [.5 + s * .18, TOP - 1.22]);
      disc(g, INK, .5, TOP - 1.03, .16); disc(g, open ? ROSE : darker(ROSE, .35), .5, TOP - .74, .25, 1.2); line(g, INK, .05, [.5, TOP - .98], [.5, TOP - .48]);
    },
    design: () => {
      for (const x of [-.2, 1.1]) line(g, darker(WOOD, .2), .12, [x, TOP], [x, TOP - 1.3]);
      box(g, darker(WOOD, .1), -.42, TOP - 1.5, 1.76, 1.38, .08); box(g, PAPER, -.32, TOP - 1.4, 1.56, 1.18, .05);
      disc(g, ROSE, .1, TOP - 1.04, .25); box(g, c('book'), .56, TOP - 1.26, .5, .42, .03); line(g, GOLD, .09, [-.14, TOP - .42], [.3, TOP - .6], [.62, TOP - .4], [1.06, TOP - .6]);
      line(g, GOLD, .1, [-.86, TOP - .2], [-.96, TOP - .8]); line(g, ROSE, .1, [-.8, TOP - .2], [-.72, TOP - .74]); box(g, SLATE, -1.02, TOP - .32, .4, .42, .06);
    },
    review: () => {
      sheet(-1.14);
      box(g, PAPER, -.18, TOP - 1.42, 1.16, 1.5, .06);
      for (let i = 0; i < 5; i += 1) line(g, METAL, .07, [0, TOP - 1.22 + i * .26], [i % 2 ? .56 : .8, TOP - 1.22 + i * .26]);
      line(g, darker(WOOD, .15), .24, [.86, TOP - .4], [1.24, TOP]); disc(g, lighter(c('note-3'), open ? .6 : .35), .5, TOP - .76, .5); ring(g, SLATE, .16, .5, TOP - .76, .5); line(g, c('tick'), .14, [.24, TOP - .76], [.44, TOP - .56], [.76, TOP - .98]);
    },
    test: () => {
      const tube = (x: number, tint: string, full: number) => { box(g, lighter(c('note-3'), .6), x - .14, TOP - 1.1, .28, 1.08, .13); box(g, open ? c(tint) : darker(c(tint), .25), x - .14, TOP - .02 - full, .28, full, .13); line(g, SLATE, .08, [x - .18, TOP - 1.1], [x + .18, TOP - 1.1]); };
      tube(-.04, 'flask', .7); tube(.34, 'note', .46); tube(.72, 'rose', .78); tube(1.08, 'note-3', .34);
      line(g, darker(WOOD, .1), .12, [-.28, TOP - .5], [1.3, TOP - .5]); box(g, darker(WOOD, .1), -.32, TOP - .08, 1.66, .18, .05); for (const x of [-.28, 1.3]) line(g, darker(WOOD, .1), .09, [x, TOP - .6], [x, TOP]);
      box(g, lighter(c('note-3'), .6), -.88, TOP - .72, .18, .44, .04); poly(g, open ? c('bubble') : darker(c('bubble'), .25), [-.88, TOP - .4], [-.7, TOP - .4], [-.44, TOP + .1], [-1.14, TOP + .1]); line(g, SLATE, .07, [-.92, TOP - .74], [-.66, TOP - .74]);
    },
    find: () => {
      box(g, CREAM, -1.16, -1.27, .84, .36, .05); line(g, ROSE, .05, [-1.04, -1.02], [-.84, -1.16], [-.48, -1.06]);
      for (const x of [.1, .5, .9]) line(g, darker(WOOD, .2), .1, [.5, TOP - .7], [x, TOP + .04]);
      g.save(); g.translate(.5, TOP - .8); g.rotate(-.66); box(g, GOLD, -.78, -.12, .26, .24, .05); box(g, SLATE, -.58, -.2, 1.04, .4, .07); box(g, GOLD, .42, -.27, .46, .54, .07); disc(g, lighter(c('note-3'), open ? .3 : 0), .88, 0, .2); g.restore();
      disc(g, INK, .5, TOP - .7, .11);
    },
    plan: () => {
      for (const x of [-.34, 1.3]) line(g, darker(WOOD, .25), .11, [x, TOP], [x, TOP - 1.5]);
      box(g, darker(WOOD, .1), -.42, TOP - 1.52, 1.8, 1.26, .08); box(g, CREAM, -.34, TOP - 1.44, 1.64, 1.1, .05);
      for (const [x, y, tint] of [[0, 0, 'note'], [1, 0, 'note-2'], [2, 0, 'note-3'], [0, 1, 'note-3'], [1, 1, 'note']] as const) box(g, c(tint), -.24 + x * .5, TOP - 1.36 + y * .5, .42, .42, .04);
      sheet(-1.16);
    },
    write: () => {
      box(g, PAPER, -.1, TOP - 1.5, 1.04, 1.1, .05);
      for (let i = 0; i < 4; i += 1) line(g, open ? INK : METAL, .06, [.06, TOP - 1.32 + i * .17], [[.74, .6, .78, .5][i]!, TOP - 1.32 + i * .17]);
      line(g, INK, .2, [-.4, TOP - .62], [1.24, TOP - .62]); poly(g, darker(c('book'), .2), [-.2, TOP - .66], [1.04, TOP - .66], [1.14, TOP - .3], [-.3, TOP - .3]); poly(g, c('book'), [-.3, TOP - .34], [1.14, TOP - .34], [1.26, TOP + .14], [-.42, TOP + .14]);
      for (let row = 0; row < 2; row += 1) for (let i = 0; i < 6; i += 1) disc(g, CREAM, -.14 + i * .22, TOP - .18 + row * .18, .065);
      sheet(-1.2);
    },
    ship: () => {
      sheet(-1.14);
      box(g, SLATE, -.14, TOP - .1, 1.2, .2, .06);
      if (open) { poly(g, c('fire'), [.26, TOP - .36], [.66, TOP - .36], [.46, TOP + .02]); poly(g, c('note'), [.36, TOP - .36], [.56, TOP - .36], [.46, TOP - .12]); }
      for (const s of [-1, 1]) poly(g, ROSE, [.46 + s * .24, TOP - .8], [.46 + s * .58, TOP - .28], [.46 + s * .2, TOP - .36]);
      g.fillStyle = CREAM; g.beginPath(); g.moveTo(.2, TOP - .34); g.bezierCurveTo(.02, TOP - 1.1, .28, TOP - 1.6, .46, TOP - 1.78); g.bezierCurveTo(.64, TOP - 1.6, .9, TOP - 1.1, .72, TOP - .34); g.closePath(); g.fill();
      poly(g, ROSE, [.2, TOP - 1.4], [.46, TOP - 1.84], [.72, TOP - 1.4]); disc(g, SLATE, .46, TOP - 1.02, .2); disc(g, open ? c('note-3') : METAL, .46, TOP - 1.02, .13);
    },
    other: () => {
      for (let i = 0; i < 4; i += 1) { const o = ((i % 2) - .5) * .12; box(g, i % 2 ? CREAM : PAPER, .06 + o, TOP - .02 - i * .12, .9, .16, .04); line(g, METAL, .03, [.1 + o, TOP + .14 - i * .12], [.9 + o, TOP + .14 - i * .12]); }
      sheet(-1);
      if (open) line(g, GOLD, .1, [-.36, -1.24], [-.14, -1.02]);
    },
  } satisfies Record<Kind | 'memories', () => void>)[kind]();
}
