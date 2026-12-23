/**
 * AFTER A RESTART, THE SESSIONS IT ENDED COME BACK (480). Every quarter of a minute: who is next, is there room, and
 * then the resume a person uses, for a few at a time.
 *
 * WHO comes back is the database's answer (480): what is on its list, once, for the person it worked for, and not for
 * ever. WHAT comes back is the resume's (`ResumeRequest.comeBack`): the same login, model, effort, rights and folder, or
 * nothing. Here is WHEN: a machine that is short of memory or has more work than cores gets nobody.
 */
import { randomUUID } from 'node:crypto';

import { CollabError } from '@tm8/contract';
import { SpawnError, type GraphAuth, type ResumeRequest } from '@tm8/execution';

import type { Db, DbClaims } from '../db/types.js';
import type { JobContext, JobOutcome, ScheduledJob } from '../scheduler/types.js';
import type { MachineReader, MachineReading } from '../telemetry/machine.js';

export const COME_BACK_JOB_NAME = 'execution.come-back';
const EVERY_MS = 15_000;
/** An agent that starts takes a core for some seconds. The load of a minute says so in time to hold back the next ones. */
const IN_ONE_TICK = 3;
/** Passing trouble, a database that is away: that many times. */
const TRIES = 5;

export interface ComeBackJobOptions {
  readonly db: Pick<Db, 'rpc'>;
  /** `work_sessions.node_id` of this server's sessions. */
  readonly nodeId: string;
  readonly machine: Pick<MachineReader, 'read'>;
  /** `SpawnService.resume`. */
  readonly resume: (auth: GraphAuth, request: ResumeRequest) => Promise<unknown>;
}

/** What `next_session_comebacks` answers. `endedAt` is a key: it goes back as it came. */
interface Next {
  readonly sessionId: string;
  readonly endedAt: string;
  readonly spaceId: string;
  readonly identityId: string;
  readonly viaLinkId: string | null;
  readonly wasWorking: boolean;
}

/** Opens the doors of 480. It names nobody. */
const WORKER: DbClaims = { backgroundJob: 'execution.come-back', requestId: 'come-back' };

/**
 * Why there is no room for another agent, or null. The limits of Observe ("Is there room for more agents?"), without
 * swap: on a machine that is up for weeks it fills and stays full, and then nobody would ever come back.
 */
export function noRoomOn(m: Pick<MachineReading, 'memoryUsed' | 'memoryTotal' | 'load' | 'cores'>): string | null {
  const memory = m.memoryUsed / m.memoryTotal;
  if (memory >= 0.9) return `This server is short of memory: ${Math.round(memory * 100)}% is in use.`;
  if (m.load !== null && m.load > m.cores) return `This server is busy: the load is ${m.load.toFixed(1)} on ${m.cores} cores.`;
  return null;
}

/** Trouble with the session itself. It will be the same next time. */
const LASTING: ReadonlySet<string> = new Set([
  'invalid_input', 'not_found', 'forbidden', 'conflict', 'invariant_violation', 'not_implemented', 'payload_too_large',
]);
const codeOf = (error: unknown): string | undefined =>
  (error instanceof SpawnError || error instanceof CollabError ? error.code : undefined);

/** "the worktree for session 0f3… is gone" as "The worktree for this session is gone." */
function sentenceOf(error: unknown, sessionId: string): string {
  const said = (error instanceof Error ? error.message : String(error)).trim().replace(new RegExp(`(the )?(work )?session ${sessionId}`, 'g'), 'this session');
  return `${said.charAt(0).toUpperCase()}${said.slice(1)}${/[.!?]$/.test(said) ? '' : '.'}`;
}

export function createComeBackJob({ db, nodeId, machine, resume }: ComeBackJobOptions): ScheduledJob {
  /** Which of two servers began a try. Only that one may say how it went. */
  const by = randomUUID();
  const failed = new Map<string, number>();

  /** True: it is back. False: it is left to a person. Null: neither, yet. */
  async function bringBack(one: Next, ctx: JobContext): Promise<boolean | null> {
    if (ctx.signal.aborted) return null;
    const settle = (why: string | null, passing: boolean) =>
      db.rpc<string>(WORKER, 'settle_session_comeback', [one.sessionId, one.endedAt, why, passing, by]);
    try {
      await resume({
        identityId: one.identityId, nodeAdmin: false, sessionSpaceId: one.spaceId,
        ...(one.viaLinkId ? { viaLinkId: one.viaLinkId } : {}), requestId: `come-back:${one.sessionId}`,
      } satisfies DbClaims, { sessionId: one.sessionId, comeBack: { endedAt: one.endedAt, by, goOn: one.wasWorking } });
    } catch (error) {
      // tm8 is going down, and took the agent along. The next start says so, and finds the session again.
      if (ctx.signal.aborted) return null;
      // Another server, or a person, was first. The next look says which.
      if (error instanceof CollabError && error.details?.reason === 'not_waiting') return null;
      const code = codeOf(error);
      const full = code === 'limit_exceeded';
      const tries = (failed.get(one.sessionId) ?? 0) + (full ? 0 : 1);
      failed.set(one.sessionId, tries);
      const why = full ? 'All places for sessions on this server are taken.' : sentenceOf(error, one.sessionId);
      if (await settle(why, !(code !== undefined && LASTING.has(code)) && tries < TRIES) === 'waiting') return null;
      ctx.logger.warn(`session ${one.sessionId} did not come back: ${why}`);
      return false;
    }
    await settle(null, false);
    ctx.logger.info(`session ${one.sessionId} is back`);
    return true;
  }

  return {
    name: COME_BACK_JOB_NAME,
    intervalMs: EVERY_MS,
    quietSkips: true,
    async run(ctx): Promise<JobOutcome> {
      if (ctx.signal.aborted) return { skipped: true, reason: 'tm8 is going down' };
      const next = await db.rpc<Next[]>(WORKER, 'next_session_comebacks', [nodeId, IN_ONE_TICK]);
      if (next.length === 0) return { skipped: true, reason: 'nobody waits to come back' };
      const why = noRoomOn(await machine.read());
      if (why !== null) {
        await db.rpc(WORKER, 'hold_session_comebacks', [nodeId, why]);
        return { skipped: true, reason: why };
      }
      // One after the other: the count of live sessions is read before each, and two at once would both see the last place.
      const went: (boolean | null)[] = [];
      for (const one of next) went.push(await bringBack(one, ctx));
      const back = went.filter((w) => w === true).length;
      return { affected: back, detail: { back, notBack: went.filter((w) => w === false).length } };
    },
  };
}
