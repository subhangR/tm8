/**
 * THE FIXTURE WORLD, BEHIND A DOOR. It is for tests, for the pages in `*-dev.tsx` and for whoever turns the real seam off
 * (`views/realSeamFlag.ts`), and it was 340 kB of made-up rows in the script that everybody loads. A page that wants it
 * loads it before its first render. In tests that happens by itself (`test-setup.ts`).
 */
import { alsoLoad } from '../kit/part';
import type { Seam } from './seam';

let make: (() => Seam) | null = null;
export async function loadFixtureSeam(): Promise<void> {
  make = (await import('./fixtures/seam-fixture')).createFixtureSeam;
}
alsoLoad(loadFixtureSeam);

export function fixtureSeam(): Seam {
  if (!make) throw new Error('The fixture seam was not loaded: a page that turns the real one off calls loadFixtureSeam() first.');
  return make();
}
