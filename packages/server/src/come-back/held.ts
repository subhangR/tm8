/**
 * AGENTS THAT A HOST HOLDS (490): what a server with a session host has to hear from the database, and to tell it. Whose
 * they are, when it takes them over at a start. That a host ended with them. And that their tokens last as long as they do.
 *
 * On a server without a host none of this runs: its agents end with it, and the list of 480 is all there is to know.
 */
import type { WorkSessionKind } from '@tm8/contract';

import type { Db, DbClaims } from '../db/types.js';
import { SESSION_TTL_MS } from '../identity/pg-auth.js';
import type { ScheduledJob } from '../scheduler/types.js';
import { WORKER, claimsOf } from './job.js';

type Rpc = Pick<Db, 'rpc'>;

/** A session that the database has as live on this server. What lives in the host and is not among them has a row that ended. */
export interface LiveSession {
  readonly sessionId: string;
  readonly kind: WorkSessionKind;
  /** `spawning`: tm8 went down while it was starting. */
  readonly status: 'spawning' | 'running' | 'idle';
  readonly spaceId: string;
  /** In whose name tm8 writes about it. Null: nobody's, that person has no access any more. Never the server's own. */
  readonly claims: DbClaims | null;
}

export async function readLiveSessions(db: Rpc, nodeId: string): Promise<LiveSession[]> {
  const rows = await db.rpc<(Omit<LiveSession, 'claims'> & { identityId: string | null; viaLinkId: string | null })[]>(
    WORKER, 'live_session_claims', [nodeId]);
  return rows.map(({ identityId, viaLinkId, ...session }) => ({
    ...session,
    claims: identityId === null ? null : claimsOf({ identityId, spaceId: session.spaceId, viaLinkId }, `held:${session.sessionId}`),
  }));
}

/**
 * A host ended while tm8 was up, and these with it. The row of each ends with the moment the connection broke (`lostAt`),
 * and an agent is on the list of 480 in the same transaction. Gives the ones that ended here: not what had ended before,
 * was still starting, or began since.
 *
 * Rejects when the database does not answer. To ask again changes nothing, so ask until it does, and start nobody before.
 */
export async function endWithHost(db: Rpc, nodeId: string, sessionIds: readonly string[], lostAt: Date): Promise<string[]> {
  const ended: string[] = [];
  for (const id of sessionIds) {
    if (await db.rpc<boolean>(WORKER, 'list_host_comeback', [nodeId, id, lostAt.toISOString()])) ended.push(id);
  }
  return ended;
}

export const TOKEN_RENEWAL_JOB_NAME = 'execution.renew-agent-tokens';
const HOUR_MS = 60 * 60_000;

export interface TokenRenewalJobOptions {
  readonly db: Rpc;
  /** `work_sessions.node_id` of this server's sessions. */
  readonly nodeId: string;
  /** The sessions whose process lives (`PtyHostService.liveSessionIds`). The database looks which of them are agents. */
  readonly live: () => readonly string[];
}

/** An agent's token lasts a week, and every resume gives it a new one. One that lives on is never resumed: its token is given a new week each day. */
export function createTokenRenewalJob({ db, nodeId, live }: TokenRenewalJobOptions): ScheduledJob {
  return {
    name: TOKEN_RENEWAL_JOB_NAME,
    intervalMs: HOUR_MS,
    // tm8 may have been away for days, or may never be up for an hour.
    runOnStart: true,
    quietSkips: true,
    async run() {
      const moved = await db.rpc<number>(WORKER, 'renew_live_agent_tokens', [nodeId, [...live()], new Date(Date.now() + SESSION_TTL_MS.agent)]);
      return moved > 0 ? { affected: moved } : { skipped: true, reason: 'no token of a live agent runs out soon' };
    },
  };
}
