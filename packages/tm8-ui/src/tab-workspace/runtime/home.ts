/**
 * HOME WITH THE TABS KEPT (the tm8 mark). What a window shows is its own: with
 * `start` in front its content is Home, and every tab is where it was in the
 * strip. The address is the bare one, so Back leads to the tab that was in front.
 *
 * A new window opens on Home. The node keeps which tab was in front last, and not
 * that none was, so a window remembers by itself which of the two it was left on,
 * for the reload.
 */
import { showStart } from '@tm8/contract/workspace';
import type { WorkspaceRuntime } from './dispatch';

export function showHome(runtime: WorkspaceRuntime): void {
  const state = runtime.store.getState();
  const next = showStart(state, runtime.hooks);
  if (next !== state) runtime.store.setState(next, true);
}

const keyOf = ({ viewerId, spaceId }: WorkspaceRuntime): string => `tm8.ws.home.v1:${viewerId}:${spaceId}`;

function session(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

/** Whether this window opens on Home: it is new, or it was left there. Where nothing can be remembered, the last tab comes as it always did. */
export function opensOnHome(runtime: WorkspaceRuntime): boolean {
  try {
    const kept = session();
    return kept !== null && kept.getItem(keyOf(runtime)) !== '0';
  } catch {
    return false;
  }
}

/** Keeps it from here on. Returns the end of that. */
export function rememberHome(runtime: WorkspaceRuntime): () => void {
  return runtime.store.subscribe((next, prev) => {
    if (next.presentation === prev.presentation) return;
    try {
      /* Without a tab there is nothing to choose between, and the empty start of every window is no choice either. */
      if (next.presentation.surface === 'start' && next.orderedTabIds.length > 0) session()?.setItem(keyOf(runtime), '1');
      else if (next.presentation.surface === 'tab') session()?.setItem(keyOf(runtime), '0');
    } catch {
      // Then a reload opens on Home.
    }
  });
}
