/** Chance for tests that make things up: the same numbers for the same seed, so that a failure can be repeated. */
export const dice = (seed: number) => {
  let state = seed;
  const roll = (): number => {
    state = (state + 0x6D2B79F5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const below = (n: number): number => Math.floor(roll() * n);
  return {
    below,
    chance: (p: number): boolean => roll() < p,
    one: <T,>(list: readonly T[]): T => list[below(list.length)]!,
    shuffled: <T,>(list: readonly T[]): T[] => list.map((x) => [roll(), x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x),
  };
};
export type Dice = ReturnType<typeof dice>;
