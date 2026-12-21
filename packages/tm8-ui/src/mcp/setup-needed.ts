/**
 * "THIS APP NEEDS SETUP FIRST", REMEMBERED FOR THE VISIT.
 *
 * The server does not report up front that an app cannot be connected yet. The
 * first Connect learns it, from a refused `mcp.oauth.begin` that only an
 * administrator can fix. Without a memory the detail view would offer the same
 * Connect button again a moment later, and it would fail the same way.
 *
 * So the worded failure is kept, per app, for as long as the page is open. The
 * detail view reads it and shows what has to happen instead of a button that
 * cannot work. "Check again" forgets it and asks the server once more.
 *
 * NOTHING IS DECIDED HERE. It holds a `ConnectFailure` that `errors.ts` already
 * worded for this viewer, in memory only. A reload asks the server afresh.
 */
import { useSyncExternalStore } from 'react';
import type { ConnectFailure } from './errors';

const known = new Map<string, ConnectFailure>();
const listeners = new Set<() => void>();

function changed() { for (const listener of listeners) listener(); }
function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }

/** A failure that waits on an administrator: trying again cannot help. */
export function isSetupFailure(failure: ConnectFailure): boolean {
  return failure.tone === 'setup' && !failure.retry;
}

export function rememberSetup(serverId: string, failure: ConnectFailure): void {
  if (known.get(serverId) === failure) return;
  known.set(serverId, failure);
  changed();
}

/** One app, or every app when no id is given. */
export function forgetSetup(serverId?: string): void {
  if (serverId === undefined ? known.size === 0 : !known.has(serverId)) return;
  if (serverId === undefined) known.clear(); else known.delete(serverId);
  changed();
}

/** The setup this app is waiting on, if a Connect on this page has already learnt of one. */
export function useSetupNeeded(serverId: string): ConnectFailure | null {
  return useSyncExternalStore(subscribe, () => known.get(serverId) ?? null, () => null);
}
