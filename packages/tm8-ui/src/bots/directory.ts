/**
 * WHO RUNS ON WHAT, for the avatars. Dozens of surfaces draw a teammate from an
 * `ActorSummary`, which carries no model, so the shell colour could not be drawn
 * without a prop through every one of them. `useGateData` publishes the open space's
 * teammates here and `Avatar` looks its actor up. Before the first publish, and in a
 * surface with no space, a bot is drawn from its name alone in the neutral shell.
 */
import { useCallback, useSyncExternalStore } from 'react';

export interface TeammateLook { name: string; model: string | null; avatar: string | null }

let looks: ReadonlyMap<string, TeammateLook> = new Map();
const listeners = new Set<() => void>();

const same = (a: TeammateLook | undefined, b: TeammateLook) =>
  a !== undefined && a.name === b.name && a.model === b.model && a.avatar === b.avatar;

/** Replace the roster. An unchanged teammate keeps its object, so its avatars do not re-render. */
export function publishTeammateLooks(next: ReadonlyMap<string, TeammateLook>): void {
  const merged = new Map<string, TeammateLook>();
  let changed = next.size !== looks.size;
  for (const [id, look] of next) {
    const had = looks.get(id);
    if (same(had, look)) merged.set(id, had!);
    else { merged.set(id, look); changed = true; }
  }
  if (!changed) return;
  looks = merged;
  for (const tell of listeners) tell();
}

/** Teammates of Spaces the person is not in, which are on screen all the same. They are nobody of the open Space. */
const others = new Map<string, TeammateLook>();
export function addTeammateLooks(more: ReadonlyMap<string, TeammateLook>): void {
  let changed = false;
  for (const [id, look] of more) if (!same(others.get(id), look)) { others.set(id, look); changed = true; }
  if (changed) for (const tell of listeners) tell();
}

const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => { listeners.delete(tell); };
};
export function useTeammateLook(id: string): TeammateLook | undefined {
  const read = useCallback(() => looks.get(id) ?? others.get(id), [id]);
  return useSyncExternalStore(subscribe, read, read);
}

/** Everybody of the open Space. */
export const useTeammateLooks = (): ReadonlyMap<string, TeammateLook> => useSyncExternalStore(subscribe, () => looks, () => looks);
