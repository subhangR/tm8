/**
 * AFTER A RESTART, THE SESSIONS IT ENDED COME BACK (480). Every quarter of a minute: who is next, is there room, and
 * then the resume a person uses, for a few at a time.
 *
 * WHO comes back is the database's answer (480): what is on its list, once, for the person it worked for, and not for
 * ever. WHAT comes back is the resume's (`ResumeRequest.comeBack`): the same login, model, effort, rights and folder, or
 * nothing. Here is WHEN: a machine that is short of memory or disk, or has more work than cores, gets nobody.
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
  /**
   * Why nobody may start now, in a sentence, or null: a host does not answer (490), and what lives in it nobody knows.
   * Left out on a server whose agents tm8 holds itself.
   */
  readonly away?: () => string | null;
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

/** Opens the doors of 480 and 490. It names nobody. */
export const WORKER: DbClaims = { backgroundJob: 'execution.come-back', requestId: 'come-back' };

/**
 * What tm8 does about an agent without being asked, it does as the person the agent works for, and the database says who
 * (480, 490): in that one Space, through the link the agent came by, and with no kind of login, so a door that asks for a
 * person stays shut. Never as a server admin, also when that person is one.
 */
export const claimsOf = (of: { readonly identityId: string; readonly spaceId: string; readonly viaLinkId: string | null }, requestId: string): DbClaims => ({
  identityId: of.identityId, nodeAdmin: false, sessionSpaceId: of.spaceId, ...(of.viaLinkId ? { viaLinkId: of.viaLinkId } : {}), requestId,
});

const GB = 1024 ** 3;

/**
 * Why there is no room for another agent, or null. The limits of Observe ("Is there room for more agents?"), without
 * swap: on a machine that is up for weeks it fills and stays full, and then nobody would ever come back. The disk, because
 * the database is on it too, and an agent writes.
 */
export function noRoomOn(m: Pick<MachineReading, 'memoryUsed' | 'memoryTotal' | 'load' | 'cores' | 'diskUsed' | 'diskTotal'>): string | null {
  const memory = m.memoryUsed / m.memoryTotal;
  if (memory >= 0.9) return `This server is short of memory: ${Math.round(memory * 100)}% is in use.`;
  if (m.diskUsed !== null && m.diskTotal !== null) {
    const free = m.diskTotal - m.diskUsed;
    if (free < 3 * GB || free < 0.05 * m.diskTotal) {
      return `This server is short of disk space: ${(free / GB).toFixed(1)} GB of ${Math.round(m.diskTotal / GB)} GB is free.`;
    }
  }
  if (m.load !== null && m.load > m.cores) return `This server is busy: the load is ${m.load.toFixed(1)} on ${m.cores} cores.`;
  return null;
}

const LASTING: ReadonlySet<string> = new Set([
  'invalid_input', 'not_found', 'forbidden', 'conflict', 'invariant_violation', 'not_implemented', 'payload_too_large',
]);
/**
 * Not begun, and nothing to write down. Another server, or a person, was first: the next look says which. Or tm8 goes
 * down: the next start finds the session again.
 */
const LEFT_ALONE: ReadonlySet<unknown> = new Set(['not_waiting', 'going_down']);
/** What it needs may be there later: the sandbox it had, or the host. */
const MAY_COME: ReadonlySet<unknown> = new Set(['no_sandbox', 'host_away']);
const codeOf = (error: unknown): string | undefined =>
  (error instanceof SpawnError || error instanceof CollabError ? error.code : undefined);
/** Trouble with the session itself. It will be the same next time. */
export const isLasting = (error: unknown): boolean => LASTING.has(codeOf(error) ?? '');
const reasonOf = (error: unknown): unknown =>
  (error instanceof SpawnError ? error.detail?.reason : error instanceof CollabError ? error.details?.reason : undefined);

/** "the worktree for session 0f3… is gone" as "The worktree for this session is gone." */
function sentenceOf(error: unknown, sessionId: string): string {
  const said = (error instanceof Error ? error.message : String(error)).trim().replace(new RegExp(`(the )?(work )?session ${sessionId}`, 'g'), 'this session');
  return `${said.startsWith('tm8') ? 't' : said.charAt(0).toUpperCase()}${said.slice(1)}${/[.!?]$/.test(said) ? '' : '.'}`;
}

export function createComeBackJob({ db, nodeId, machine, resume, away }: ComeBackJobOptions): ScheduledJob {
  /** Which of two servers began a try. Only that one may say how it went. */
  const by = randomUUID();
  const failed = new Map<string, number>();

  /** True: it is back. False: it is left to a person. Null: neither, yet. */
  async function bringBack(one: Next, ctx: JobContext): Promise<boolean | null> {
    if (ctx.signal.aborted) return null;
    const settle = (why: string | null, passing: boolean, ...hostGone: true[]) =>
      db.rpc<string>(WORKER, 'settle_session_comeback', [one.sessionId, one.endedAt, why, passing, by, ...hostGone]);
    try {
      await resume(claimsOf(one, `come-back:${one.sessionId}`), { sessionId: one.sessionId, comeBack: { endedAt: one.endedAt, by, goOn: one.wasWorking } });
    } catch (error) {
      // tm8 is going down. The next start says how it went: the agent went with tm8 and is on the list again, or a host kept it.
      if (ctx.signal.aborted || LEFT_ALONE.has(reasonOf(error))) return null;
      const full = codeOf(error) === 'limit_exceeded';
      const waits = full || MAY_COME.has(reasonOf(error));
      const tries = (failed.get(one.sessionId) ?? 0) + (waits ? 0 : 1);
      failed.set(one.sessionId, tries);
      const why = full ? 'All places for sessions on this server are taken.' : sentenceOf(error, one.sessionId);
      const state = await settle(why, waits || !isLasting(error) && tries < TRIES, ...(reasonOf(error) === 'host_away' ? [true as const] : []));
      // `back`: it was there when its host went, and is on the list again for that (490).
      if (state === 'waiting' || state === 'back') return null;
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
      const hold = async (why: string): Promise<JobOutcome> => {
        await db.rpc(WORKER, 'hold_session_comebacks', [nodeId, why]);
        return { skipped: true, reason: why };
      };
      // Before the list is asked: it gives up who has waited for too long, and nobody is judged while a host is away.
      const lost = away?.() ?? null;
      if (lost !== null) return hold(lost);
      const next = await db.rpc<Next[]>(WORKER, 'next_session_comebacks', [nodeId, IN_ONE_TICK]);
      if (next.length === 0) return { skipped: true, reason: 'nobody waits to come back' };
      // One after the other. Before each, the machine is read again, and so is the count of live sessions: the one before
      // it has taken some of the room, and two at once would both see the last place.
      const went: (boolean | null)[] = [];
      for (const one of next) {
        const why = away?.() ?? noRoomOn(await machine.read());
        if (why !== null) {
          const held = await hold(why);
          if (went.length === 0) return held;
          break;
        }
        went.push(await bringBack(one, ctx));
      }
      const back = went.filter((w) => w === true).length;
      return { affected: back, detail: { back, notBack: went.filter((w) => w === false).length } };
    },
  };
}
