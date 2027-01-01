/** THE DESKS IN 3D. Every desk is the same table, and on it stands the thing that says what kind of work it is. It is lit while somebody works there. */
import type { Kind } from './kinds';
import { darker as D, lighter as L, type Paint } from './paint';
import { memoriesSolid } from './role-solids';
import type { Solid } from './solids';

/** How high the top of the table is. */
const TOP = 1.02;

/** `open`: the task was started. Before that the desk is pale and nothing on it is lit. */
export function furnish(s: Solid, kind: Kind | 'memories', open: boolean, paint: Paint): void {
  const c = paint.of, WOOD = open ? c('wood') : L(c('wood'), .5), CREAM = c('cream'), INK = c('ink'), SLATE = c('slate'), GOLD = c('gold'), PAPER = c('paper'), METAL = c('metal'), ROSE = c('rose'), GLASS = L(c('note-3'), .45);
  s.box(WOOD, 2.5, .16, 1.15, 0, .86, 0).box(D(WOOD, .12), 2.1, .36, .08, 0, .5, .42);
  for (const x of [-1.1, 1.1]) s.box(D(WOOD, .2), .14, .86, .95, x, 0, 0);
  const sheet = (x: number, z: number, turn: number) => s.box(PAPER, .62, .04, .5, x, TOP, z, turn);
  /** What gives light of its own, and only while somebody is there. */
  const light = (draw: () => unknown) => { s.glow = open; draw(); s.glow = false; };
  const computer = (x: number) => {
    s.box(METAL, .7, .07, .46, x, TOP, -.05).rod(METAL, .09, .09, .3, x, TOP, -.14, 8).box(SLATE, 1.56, 1.14, .14, x, TOP + .26, -.12).box(INK, 1.4, .98, .04, x, TOP + .34, -.04);
    s.box(METAL, .86, .07, .34, -.72, TOP, .2, .06).box(PAPER, .76, .03, .24, -.72, TOP + .07, .2, .06);
  };
  ({
    memories: () => memoriesSolid(s, open, TOP, paint),
    code: () => {
      computer(.5);
      const off = D(METAL, .45), lines: [number, number, number, string][] = [[0, 0, .5, 'eye'], [.16, 1, .72, 'note-3'], [.16, 2, .42, 'note'], [.66, 2, .3, 'note-2'], [.3, 3, .6, 'note-3'], [0, 4, .34, 'eye']];
      light(() => { for (const [x, row, w, tint] of lines) s.box(open ? c(tint) : off, w, .09, .03, -.08 + x + w / 2, TOP + 1.12 - row * .165, -.005); });
    },
    fix: () => {
      computer(.5);
      const body = open ? ROSE : D(ROSE, .35), at = TOP + .8;
      light(() => s.box(open ? L(ROSE, .78) : D(METAL, .5), 1.3, .88, .02, .5, TOP + .39, -.02));
      for (const y of [-.2, .02, .24]) for (const side of [-1, 1]) s.bar(INK, .035, [.5 + side * .16, at + y, .06], [.5 + side * .46, at + y * 1.5 + .04, .04]);
      s.ball(body, .28, .5, at, .06, 2, 1.2, .6).ball(INK, .15, .5, at + .32, .08).bar(INK, .025, [.5, at + .2, .23], [.5, at - .28, .2]);
      for (const side of [-1, 1]) s.bar(INK, .025, [.5 + side * .07, at + .4, .08], [.5 + side * .2, at + .56, .08]);
    },
    design: () => {
      for (const x of [-.14, 1.06]) s.bar(D(WOOD, .1), .05, [x, TOP, .28], [x, TOP + 1.25, -.36]);
      s.box(D(WOOD, .1), 1.74, 1.36, .09, .46, TOP + .06, -.06, 0, -.42).box(PAPER, 1.56, 1.18, .05, .46, TOP + .18, .02, 0, -.42);
      const on = (x: number, y: number): [number, number, number] => [.46 + x, TOP + .77 + y * .913, .05 - y * .407];
      const disc = (tint: string, r: number, x: number, y: number) => s.rod(tint, r, r, .05, on(x, y)[0], on(x, y)[1] - .025, on(x, y)[2], 20, 1.15);
      disc(ROSE, .25, -.4, .18); s.box(c('book'), .5, .4, .05, on(.36, .18)[0], on(.36, .18)[1] - .2, on(.36, .18)[2], 0, -.42);
      s.bar(GOLD, .045, on(-.62, -.34), on(-.1, -.18)).bar(GOLD, .045, on(-.1, -.18), on(.2, -.38)).bar(GOLD, .045, on(.2, -.38), on(.62, -.2));
      s.rod(SLATE, .17, .14, .34, -.82, TOP, .12, 12).bar(GOLD, .045, [-.86, TOP + .2, .12], [-.96, TOP + .85, .08]).bar(ROSE, .045, [-.8, TOP + .2, .12], [-.74, TOP + .78, .1]).bar(c('flask'), .045, [-.78, TOP + .2, .08], [-.62, TOP + .7, 0]);
    },
    review: () => {
      sheet(-.72, .12, .14);
      for (let i = 0; i < 3; i += 1) s.box(METAL, .4 - (i % 2) * .12, .02, .05, -.74, TOP + .04, -.02 + i * .13, .14);
      s.box(PAPER, 1.12, 1.3, .06, .42, TOP + .02, -.3, 0, -.18);
      for (let i = 0; i < 4; i += 1) s.box(METAL, i % 2 ? .6 : .84, .07, .03, .36, TOP + .2 + i * .28, -.187 - i * .05, 0, -.18);
      light(() => s.rod(open ? L(GLASS, .35) : GLASS, .5, .5, .05, .5, TOP + .8, .12, 30, 1.571));
      s.ring(SLATE, .54, .1, .5, TOP + .825, .12).bar(D(WOOD, .15), .11, [.88, TOP + .44, .12], [1.28, TOP + .04, .2]).tick(c('tick'), .5, TOP + .82, .19, .24);
    },
    test: () => {
      const tube = (x: number, tint: string, full: number) => {
        light(() => s.rod(tint, .13, .13, full, x, TOP + .14, .05, 12));
        s.rod(L(GLASS, .3), .15, .15, .9 - full, x, TOP + .14 + full, .05, 12).ring(SLATE, .15, .035, x, TOP + 1.05, .05, 1.571);
      };
      s.box(D(WOOD, .1), 1.5, .12, .46, .44, TOP, .05);
      tube(-.06, c('flask'), .62); tube(.32, c('note'), .42); tube(.7, c('rose'), .7); tube(1.02, c('note-3'), .3);
      for (const z of [-.15, .25]) s.box(WOOD, 1.5, .08, .06, .44, TOP + .52, z);
      for (const x of [-.27, 1.16]) s.box(WOOD, .07, .6, .46, x, TOP, .05);
      light(() => s.cone(c('bubble'), .36, .5, -.8, TOP + .28, .1, 20));
      s.rod(L(GLASS, .4), .1, .12, .4, -.8, TOP + .36, .1, 12).ring(SLATE, .12, .03, -.8, TOP + .76, .1, 1.571);
    },
    find: () => {
      for (const [x, z] of [[.05, .38], [.95, .38], [.5, -.45]] as const) s.bar(D(WOOD, .15), .05, [x, TOP, z], [.5, TOP + .72, 0]);
      s.ball(SLATE, .12, .5, TOP + .74, 0).bar(SLATE, .19, [.06, TOP + .5, -.12], [.9, TOP + 1.16, .16]).bar(GOLD, .245, [.86, TOP + 1.13, .15], [1.24, TOP + 1.43, .275]).bar(GOLD, .13, [-.1, TOP + .375, -.175], [.08, TOP + .515, -.115]);
      light(() => s.bar(L(c('note-3'), .3), .2, [1.24, TOP + 1.43, .275], [1.27, TOP + 1.453, .285]));
      s.box(CREAM, .86, .04, .62, -.72, TOP, .1, .1).bar(ROSE, .025, [-1, TOP + .06, .24], [-.78, TOP + .06, .02]).bar(ROSE, .025, [-.78, TOP + .06, .02], [-.5, TOP + .06, .2]);
    },
    plan: () => {
      for (const x of [-.34, 1.3]) s.rod(D(WOOD, .2), .05, .05, 1.5, x, TOP, -.12, 8);
      s.box(WOOD, 1.76, 1.24, .09, .48, TOP + .26, -.12).box(CREAM, 1.6, 1.08, .05, .48, TOP + .34, -.06);
      const notes: [number, number, string][] = [[0, 1, 'note'], [1, 1, 'note-2'], [2, 1, 'note-3'], [0, 0, 'note-3'], [1, 0, 'note']];
      notes.forEach(([x, y, tint], i) => s.box(c(tint), .4, .4, .05, -.02 + x * .5, TOP + .42 + y * .5, -.01, 0, 0, ((i % 3) - 1) * .06));
      sheet(-.78, .14, .1);
      s.bar(GOLD, .04, [-.98, TOP + .07, .26], [-.6, TOP + .09, .06]);
    },
    write: () => {
      s.box(c('book'), 1.44, .34, .92, .42, TOP, .04).box(D(c('book'), .2), 1.24, .36, .46, .42, TOP + .3, -.18).rod(INK, .13, .13, 1.6, .42, TOP - .02, -.2, 12, 0, 1.571);
      for (let row = 0; row < 3; row += 1) for (let i = 0; i < 6; i += 1) s.box(CREAM, .15, .07, .11, -.1 + i * .21, TOP + .34, .14 + row * .15);
      s.box(PAPER, 1.02, 1, .05, .42, TOP + .62, -.3, 0, -.16);
      [.5, .74, .66, .78].forEach((w, i) => s.box(open ? INK : METAL, w, .06, .03, .42 - (.78 - w) / 2, TOP + .84 + i * .18, -.228 - i * .029, 0, -.16));
      sheet(-.84, .1, .12); sheet(-.8, .12, -.08);
    },
    ship: () => {
      s.rod(SLATE, .6, .68, .14, .46, TOP, 0, 20).ring(GOLD, .5, .05, .46, TOP + .15, 0, 1.571);
      if (open) light(() => s.cone(c('fire'), .24, .4, .46, TOP + .28, 0, 10).cone(c('note'), .14, .3, .46, TOP + .28, .12, 8));
      const foot = TOP + .42;
      s.rod(CREAM, .32, .26, .5, .46, foot, 0, 18).rod(CREAM, .25, .32, .42, .46, foot + .5, 0, 18).cone(ROSE, .26, .5, .46, foot + 1.16, 0, 18);
      light(() => s.ball(open ? c('note-3') : METAL, .13, .46, foot + .62, .25));
      for (const a of [.52, 2.62, 4.71]) s.box(ROSE, .34, .46, .07, .46 + Math.cos(a) * .38, foot - .2, Math.sin(a) * .38, -a);
      sheet(-.72, .12, .12);
      s.tick(c('tick'), -.72, TOP + .12, .12, .14);
    },
    other: () => {
      for (let i = 0; i < 4; i += 1) s.box(i % 2 ? CREAM : PAPER, .86, .07, .66, .5, TOP + i * .07, 0, ((i * 2) % 3 - 1) * .1);
      sheet(-.55, .1, .12);
      s.rod(SLATE, .13, .11, .3, 1.06, TOP, .3, 12).bar(GOLD, .035, [1.06, TOP + .2, .3], [1.14, TOP + .62, .26]);
      if (open) s.bar(GOLD, .045, [-.72, TOP + .08, .26], [-.3, TOP + .12, .02]);
    },
  } satisfies Record<Kind | 'memories', () => void>)[kind]();
}
