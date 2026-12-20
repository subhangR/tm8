import { CollabError, isHumanAuthKind, type OperationBinding } from '@tm8/contract';

import type { RequestIdentity } from './types.js';

/**
 * Refuses what needs a person when the caller is a program holding that person's identity.
 *
 * A tool run by a person gets a `cli` session of theirs (323), so it passes every "is this a human?" check, yet any
 * member may have written the tool. A human kind bound to a work session is always such a run. Tools keep everything
 * else they can do as that person; they lose only changes to keys, members, invites and other person-only settings.
 *
 * Called before the handler and before any failure is counted, so a refused agent cannot use up its owner's attempts.
 */
export function assertPersonRequest(identity: RequestIdentity, op: Pick<OperationBinding, 'name' | 'kind' | 'humanOnly'>): void {
  if (identity.kind === 'anonymous') return;
  const toolRun = isHumanAuthKind(identity.authKind) && identity.workSessionId !== undefined;
  const changesPassword = op.name === 'auth.password.change';
  if (changesPassword ? toolRun || !isHumanAuthKind(identity.authKind) : toolRun && op.humanOnly === true && op.kind === 'command' && op.name !== 'entities.markSeen') {
    throw new CollabError('forbidden', 'only a person signed in to tm8 can do this, not an agent or a tool run',
      { details: { reason: 'human_session_required' } });
  }
}
