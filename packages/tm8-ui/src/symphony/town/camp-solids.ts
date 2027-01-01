/** THE THINGS ROUND THE CAMP AND ON A ROUND, IN 3D: the platform with what is new, a mailbox, and the clock. */
import type { Clock, FreshKind } from './extras';
import { darker as D, lighter as L, type Paint } from './paint';
import { PLATFORM } from './camp';
import type { Solid } from './solids';

/** More letters than these do not fit into the slot. */
export const LETTERS_MAX = 5;

export function campSolids(one: (build: (s: Solid) => unknown) => Solid, paint: Paint) {
  const c = paint.of, WOOD = c('wood'), PAPER = c('paper'), CREAM = c('cream'), METAL = c('metal'), SLATE = c('slate'), INK = c('ink'), ROSE = c('rose'), GOLD = c('gold');
  const letter = (s: Solid, x: number, y: number, z: number, rx = 0, rz = 0) => s.box(PAPER, .62, .05, .42, x, y, z, 0, rx, rz).box(ROSE, .12, .06, .12, x, y, z, 0, rx, rz);
  const thing: Readonly<Record<FreshKind | 'letter', (s: Solid) => unknown>> = {
    papers: (s) => { s.box(PAPER, 1.1, .1, 1.45, 0, 0, 0).box(D(PAPER, .12), 1.12, .03, 1.47, 0, 0, 0); for (let i = 0; i < 4; i += 1) s.box(METAL, [.7, .8, .55, .75][i]!, .02, .07, -.04, .1, -.45 + i * .28); },
    picture: (s) => s.box(D(WOOD, .15), 1.7, 1.35, .1, 0, 0, 0, 0, -.2).box(c('note-3'), 1.44, 1.1, .05, 0, .12, .05, 0, -.2).box(c('leaf-2'), 1.44, .4, .05, 0, .15, .17, 0, -.2).rod(GOLD, .16, .16, .05, .4, .88, .05, 16, 1.37),
    box: (s) => s.box(c('peach'), .95, .72, .88, 0, 0, 0).box(D(c('peach'), .12), .97, .05, .9, 0, .68, 0).box(CREAM, .2, .74, .91, 0, 0, 0),
    letter: (s) => letter(s, 0, 0, 0, .5),
  };
  return {
    thing: (what: FreshKind | 'letter') => one(thing[what]),
    platform: () => one((s) => {
      for (const x of [-2.9, 0, 2.9]) s.box(D(WOOD, .3), .3, .2, PLATFORM.d - .3, x, 0, 0);
      for (let i = 0; i < 5; i += 1) s.box(i % 2 ? D(WOOD, .06) : L(WOOD, .1), PLATFORM.w, .14, .66, 0, .18, -1.4 + i * .7);
    }),
    /** The slot is on the side of the person who looks. */
    mailbox: (letters: number, long: boolean) => one((s) => {
      s.box(D(c('trunk'), .1), .2, 1.05, .2, 0, 0, 0).box(SLATE, .98, .62, 1.3, 0, 1, 0).bar(SLATE, .49, [0, 1.62, -.65], [0, 1.62, .65]).box(INK, .74, .5, .04, 0, 1.08, .64);
      for (let i = 0; i < Math.min(letters, LETTERS_MAX); i += 1) letter(s, ((i % 3) - 1) * .05, 1.14 + i * .09, .82, .12, ((i * 2) % 3 - 1) * .07);
      if (long) s.box(ROSE, .07, .95, .1, .55, 1.35, .1).box(ROSE, .07, .36, .55, .55, 2, -.16); else s.box(D(ROSE, .25), .07, .1, .9, .55, 1.3, -.2).box(D(ROSE, .25), .07, .34, .3, .55, 1.18, -.52);
    }),
    clock: (state: Clock) => one((s) => {
      const face = state === 'off' ? D(CREAM, .2) : state === 'failed' ? L(ROSE, .6) : CREAM;
      s.rod(SLATE, .6, .7, .2, 0, 0, 0, 16).rod(SLATE, .13, .17, 2.6, 0, .1, 0, 10).rod(SLATE, 1.05, 1.05, .34, 0, 3.3, 0, 28, 1.571).rod(face, .88, .88, .06, 0, 3.44, .18, 28, 1.571);
      for (let i = 0; i < 12; i += 1) s.ball(INK, .045, Math.sin((i / 12) * 6.283) * .72, 3.47 + Math.cos((i / 12) * 6.283) * .72, .22, 0);
      if (state === 'failed') s.bar(ROSE, .07, [-.3, 4.1, .24], [.08, 3.62, .24]).bar(ROSE, .07, [.08, 3.62, .24], [-.18, 3.36, .24]).bar(ROSE, .07, [-.18, 3.36, .24], [.22, 2.8, .24]);
    }),
    hand: (long: boolean) => one((s) => s.box(INK, long ? .07 : .1, long ? .62 : .42, .05, 0, 0, 0)),
  };
}
