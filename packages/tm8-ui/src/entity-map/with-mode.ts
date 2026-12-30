import type { CollectionMode } from '../domain/types';

/** The same destination in another layout; `undefined` is the kind's own default. */
export function withMode<T extends { mode?: CollectionMode }>(target: T, mode: CollectionMode | undefined): T {
  const next = { ...target };
  delete next.mode;
  return mode === undefined ? next : { ...next, mode };
}
