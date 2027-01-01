import { useRef } from 'react';
import type { ProjectedTurnPart } from './turn-model';

/**
 * KEEP WHAT DID NOT CHANGE. A streamed frame re-projects its turn into new
 * objects that mostly say what the old ones said. Handing the old ones on is
 * what lets `memo` and `useMemo` below skip the steps that are already done.
 */
export function useStable<T>(next: T, same: (a: T, b: T) => boolean): T {
  const kept = useRef(next);
  if (kept.current !== next && !same(kept.current, next)) kept.current = next;
  return kept.current;
}

export function sameItems<T>(a: readonly T[], b: readonly T[]): boolean {
  return a === b || (a.length === b.length && a.every((item, i) => item === b[i]));
}

/** The projected parts, each one the previous object while its fields are the same. */
export function useStableParts(next: readonly ProjectedTurnPart[]): readonly ProjectedTurnPart[] {
  const kept = useRef(next);
  if (kept.current !== next) {
    const before = new Map(kept.current.map((part) => [part.seq, part]));
    const merged = next.map((part) => {
      const old = before.get(part.seq);
      return old && sameFields(old, part) ? old : part;
    });
    kept.current = sameItems(kept.current, merged) ? kept.current : merged;
  }
  return kept.current;
}

export function sameFields(a: object, b: object): boolean {
  if (a === b) return true;
  const keys = Object.keys(a) as (keyof typeof a)[];
  return keys.length === Object.keys(b).length && keys.every((key) => key in b && Object.is(a[key], b[key]));
}

/** Plain data (objects, arrays, Maps) that says the same thing. */
export function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (a instanceof Map || b instanceof Map) {
    if (!(a instanceof Map && b instanceof Map) || a.size !== b.size) return false;
    // Same order too: the read sentence and its tree are drawn in this order.
    const other = b.entries();
    for (const [key, value] of a) {
      const [otherKey, otherValue] = other.next().value as [unknown, unknown];
      if (key !== otherKey || !sameData(value, otherValue)) return false;
    }
    return true;
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length &&
    keys.every((key) => key in b && sameData((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}
