/** WHAT WAS KEPT FOR WHOEVER IS SIGNED IN, opened before the first frame so that it can be in it. */
import { readActiveAccount, readCachedAutoOwner, isAutoOwnerSuppressed } from '../auth/session';
import { readSpaceSessionsEnforced } from '../auth/pass-store';
import { SPACES_KEY, keptFor, ofSpace, type KeptStore } from '../data/kept';
import { nodeKeyOf } from '../data/launch-cache';
import { readActiveServerId, routeBaseUrlFor } from '../servers/server-key';
import { readLastSpace } from './last-place';

/** Not longer than this. Without it the page begins as it always did. */
const WAIT_MS = 120;

/** A server that asks for a password for each Space keeps its Spaces to itself. */
export const keptHere = (serverId: string, accountId: string): KeptStore => keptFor(serverId, accountId, { onDisk: !readSpaceSessionsEnforced(serverId) });

/** The Space that the address of this page names. */
export function addressedSpaceOf(): string | null {
  const found = typeof window === 'undefined' ? null : /^#\/s\/([^/?]+)/.exec(window.location.hash);
  try { return found ? decodeURIComponent(found[1]!) : null; } catch { return null; }
}

/** Resolves when the first frame can show what there is. It never fails and never takes long. */
export async function openKeptHere(): Promise<void> {
  const serverId = readActiveServerId();
  const account = readActiveAccount() ?? (isAutoOwnerSuppressed() ? null : readCachedAutoOwner());
  if (!account) return;
  const spaceId = addressedSpaceOf() ?? readLastSpace(nodeKeyOf(routeBaseUrlFor(serverId)));
  const open = keptHere(serverId, account.accountId).open([SPACES_KEY, ...(spaceId ? [ofSpace(spaceId, 'symphony'), ofSpace(spaceId, 'gate')] : [])]);
  await Promise.race([open, new Promise<void>((go) => setTimeout(go, WAIT_MS))]);
}
