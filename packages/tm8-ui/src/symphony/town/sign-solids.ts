/** THE SIGNS AND THE PARCELS IN 3D. What they mean is told in `signs.ts`. */
import * as THREE from 'three';
import { darker as D, lighter as L, type Paint } from './paint';
import { BOLT, type Sign } from './signs';
import type { Solid } from './solids';
import type { PullState } from './status';

const cut = (dots: readonly (readonly [number, number])[], grow: number, depth: number): THREE.BufferGeometry => {
  const mid = [0, .75] as const, shape = new THREE.Shape(dots.map(([x, y]) => new THREE.Vector2(mid[0] + (x - mid[0]) * grow, mid[1] + (y - mid[1]) * grow)));
  return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
};

/** It stands on zero and is about one and a half high. It looks at the person, so it is made of its front. */
export function signSolid(s: Solid, sign: Sign, paint: Paint): void {
  const c = paint.of, INK = c('ink'), SLATE = c('slate'), GOLD = c('gold'), METAL = c('metal');
  if (sign === 'bolt') { s.glow = true; s.add(cut(BOLT, 1.24, .03), INK, [0, 0, 0]).add(cut(BOLT, 1, .06), GOLD, [0, .03, .02]); s.glow = false; return; }
  if (sign === 'lock') {
    for (const x of [-.34, .34]) s.rod(METAL, .1, .1, .6, x, .8, 0, 10);
    s.add(new THREE.TorusGeometry(.34, .1, 10, 24, Math.PI), METAL, [0, 1.38, 0]).box(SLATE, 1.14, .95, .46, 0, 0, 0).box(D(SLATE, .3), 1.14, .12, .48, 0, 0, 0);
    s.rod(GOLD, .15, .15, .06, 0, .5, .24, 16, Math.PI / 2).box(GOLD, .11, .34, .06, 0, .2, .24);
    return;
  }
  for (const y of [0, 1.36]) s.rod(D(c('wood'), .1), .5, .5, .14, 0, y, 0, 18);
  for (const x of [-.4, .4]) s.rod(c('wood'), .05, .05, 1.3, x, .1, 0, 6);
  const glass = L(c('note-3'), .5);
  s.rod(glass, .36, .05, .6, 0, .75, 0, 16).rod(glass, .05, .36, .6, 0, .14, 0, 16).cone(c('fire'), .3, .34, 0, .32, 0, 14);
}

/** A box on the floor. Open and torn: it needs a fix. With a green seal: ready to merge. With dots: its checks run. */
export function parcelSolid(s: Solid, state: PullState, paint: Paint): void {
  const c = paint.of, CARD = c('peach'), TAPE = c('cream'), side = D(CARD, .12);
  s.box(CARD, 1, .78, .84, 0, 0, 0).box(side, 1.02, .05, .86, 0, .74, 0);
  if (state === 'fix') {
    s.box(D(CARD, .55), .84, .04, .68, 0, .77, 0).box(CARD, 1, .04, .42, 0, .96, -.56, 0, -.9).box(CARD, 1, .04, .42, 0, .9, .58, 0, .8).box(CARD, .4, .04, .84, -.64, .92, 0, 0, 0, .9);
    s.bar(c('rose'), .07, [-.24, .58, .44], [.24, .16, .44]).bar(c('rose'), .07, [.24, .58, .44], [-.24, .16, .44]);
    return;
  }
  s.box(TAPE, .2, .8, .86, 0, 0, 0);
  if (state === 'ready') s.rod(c('tick'), .29, .29, .08, 0, .37, .44, 24, Math.PI / 2).tick(c('paper'), 0, .41, .49, .15);
  if (state === 'checks') for (const x of [-.27, 0, .27]) s.ball(c('book'), .09, x, .38, .45);
}
