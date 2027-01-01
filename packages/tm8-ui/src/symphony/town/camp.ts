/** WHERE THE NEW THINGS LIE ON THE PLATFORM, for both views, and how one of them falls onto it. */
import type { Flight, Lying } from './land';

/** The platform is six and a half wide and three and a half deep. Each of these is measured from its middle. */
export const PLATFORM = { w: 6.5, d: 3.5, h: .32 } as const;
/** Papers in a stack on the left, pictures that lean on each other in the middle, boxes on the right. */
export function lieOn({ what, n }: Pick<Lying, 'what' | 'n'>): { x: number; y: number; z: number; turn: number } {
  if (what === 'papers') return { x: -2.15 + ((n * 7) % 5 - 2) * .03, y: PLATFORM.h + n * .13, z: .15, turn: (((n * 5) % 7) - 3) * .05 };
  if (what === 'picture') return { x: -.35 + (n % 3) * .16, y: PLATFORM.h, z: -1 + n * .17, turn: 0 };
  return { x: 1.5 + (n % 2) * 1.02, y: PLATFORM.h + Math.trunc(n / 4) * .76, z: -.5 + (Math.trunc(n / 2) % 2) * .95, turn: (((n * 3) % 5) - 2) * .04 };
}
/** So high over its place a thing is that came so many seconds ago: it drops, and bounces a little. */
export function dropOf(age: number): number {
  if (age > 2) return 0;
  return age < .55 ? (1 - (age / .55) ** 2) * 7 : Math.abs(Math.sin((age - .55) * 7)) * .55 * Math.exp((.55 - age) * 4);
}
/** Where something in the air is: it leaves slowly and lands slowly. */
export function flightAt({ from, to, t }: Flight): { x: number; y: number; z: number } {
  const k = t * t * (3 - 2 * t);
  return { x: from[0] + (to[0] - from[0]) * k, y: 1.6 + Math.sin(Math.PI * t) * 4.2, z: from[1] + (to[1] - from[1]) * k };
}
