/**
 * The bridge keeps its session running (R11; migration 425 §2-§3).
 *
 * When a message routes to a bridge whose session target is not running, the
 * inbound door says so (`targetSession.live = false`) and the route calls
 * `ensure` BEFORE it hands the message to delivery:
 *
 *   1. resume the same session (it keeps its context and its handle);
 *   2. if that fails, start a new session as the bridge's teammate and move
 *      the bridge to it (`bridge_managed_retarget`, reason `resume_failed`);
 *      the delivery then re-makes the routed copy on the new session (425 §2);
 *   3. tell the group which of the two happened, once, as a bridge notice.
 *
 * The launch borrows the authority of the member who created the bridge (else
 * the number's owner), read by `bridge_managed_context`; with neither, nothing
 * is launched and the message stays stored on the dead session.
 *
 * One `ensure` per bridge runs at a time: messages that arrive while a session
 * is being resumed wait for that one attempt instead of starting their own.
 *
 * 444: a message in a Slack thread that has (or is to get) its own session is
 * the thread keeper's (runtime/threads.ts), asked first and per thread; the
 * bridge's own target is then left alone.
 */
import type { Db, DbClaims } from '../../db/types.js';
import type { BridgeCommandPorts, BridgeNoticeInput } from '../commands/ports.js';
import { bridgesWorkerClaims } from '../outbox.js';
import type { RestartReport, ResumeReporter } from '../resume-report.js';
import type { BridgeThreadKeeper, BridgeThreadOutcome } from './threads.js';

interface ManagedContext {
  bridgeId: string;
  spaceId: string;
  title: string | null;
  targetKind: 'chat' | 'work_session' | 'channel';
  targetId: string;
  targetTitle: string | null;
  targetLive: boolean;
  teammateId: string | null;
  actingIdentityId: string | null;
  live: boolean;
}

export type BridgeKeeperOutcome = 'live' | 'resumed' | 'replaced' | 'skipped' | 'failed' | BridgeThreadOutcome;

export interface BridgeSessionKeeper {
  /** Make the bridge's session target able to take `messageId`. Never throws. */
  ensure(bridgeId: string, messageId: string): Promise<BridgeKeeperOutcome>;
}

export function createBridgeSessionKeeper(o: {
  readonly db: Db;
  readonly spawnWorker: BridgeCommandPorts['spawnWorker'];
  readonly resumeWorker: BridgeCommandPorts['resumeWorker'];
  readonly postNotice: (db: Db, input: BridgeNoticeInput) => Promise<unknown>;
  /** 444: Slack thread sessions. Absent: every message is the bridge target's. */
  readonly threads?: BridgeThreadKeeper;
  /**
   * 447: the resume report. A bridge that opted in gets what is still open in
   * its group added to the resumed/replaced notice (one message), and a
   * replacement session gets the list in its brief. Absent: notices as before.
   */
  readonly reports?: Pick<ResumeReporter, 'forRestart'>;
  readonly log?: (line: string) => void;
}): BridgeSessionKeeper {
  const running = new Map<string, Promise<BridgeKeeperOutcome>>();

  async function attempt(bridgeId: string, messageId: string): Promise<BridgeKeeperOutcome> {
    const ctx = await o.db.rpc<ManagedContext | null>(bridgesWorkerClaims(), 'bridge_managed_context', [bridgeId]);
    if (!ctx || !ctx.live || ctx.targetKind !== 'work_session') return 'skipped';
    if (ctx.targetLive) return 'live';
    if (!ctx.actingIdentityId) {
      o.log?.(`[bridges] ${bridgeId}: session ${ctx.targetId} is not running and no member can relaunch it`);
      return 'failed';
    }
    const claims: DbClaims = { identityId: ctx.actingIdentityId, nodeAdmin: false, requestId: `bridge-keeper:${messageId}` };
    const notice = (text: string, key: string) => o.postNotice(o.db, {
      bridgeId, text, replyToMessageId: messageId, idempotencyKey: `keeper:${bridgeId}:${key}`,
    }).catch((err) => o.log?.(`[bridges] ${bridgeId}: keeper notice failed: ${(err as Error).message}`));
    const report: RestartReport | null = o.reports ? await o.reports.forRestart(bridgeId, claims, messageId) : null;
    /**
     * 447: with something open, the keeper's notice carries the list, keyed by
     * the list's digest. When that exact list was already posted (by the boot
     * sweep, or an earlier restart), the plain notice goes out instead.
     */
    const restarted = async (lead: string, key: string) => {
      if (report) {
        try {
          const posted = await o.postNotice(o.db, {
            bridgeId, text: report.text(lead), replyToMessageId: messageId, idempotencyKey: report.idempotencyKey,
          });
          if (!(posted as { replayed?: boolean } | null)?.replayed) return;
        } catch (err) {
          o.log?.(`[bridges] ${bridgeId}: resume report notice failed: ${(err as Error).message}`);
        }
      }
      await notice(lead, key);
    };

    try {
      const resumed = await o.resumeWorker(claims, ctx.targetId, { clientMutationId: `bridge-keeper:${bridgeId}:resume:${messageId}` });
      if (resumed.sessionId !== ctx.targetId) {
        await o.db.rpc(bridgesWorkerClaims(), 'bridge_managed_retarget', [bridgeId, resumed.sessionId, null, 'resume_failed']);
      }
      await restarted('the session had stopped; resumed it', `resumed:${messageId}`);
      return 'resumed';
    } catch (err) {
      o.log?.(`[bridges] ${bridgeId}: could not resume ${ctx.targetId}: ${(err as Error).message}`);
    }

    if (!ctx.teammateId) {
      await notice('the session has stopped and could not be resumed; set a teammate on the bridge in sadhan to start a new one', `stuck:${messageId}`);
      return 'failed';
    }
    try {
      const { sessionId } = await o.spawnWorker(claims, {
        spaceId: ctx.spaceId, teamMemberId: ctx.teammateId, taskId: null, projectId: null, effort: null,
        title: (ctx.targetTitle || ctx.title || 'Group session').slice(0, 80),
        clientMutationId: `bridge-keeper:${bridgeId}:spawn:${messageId}`,
        origins: [{ bridgeId, messageId, providerMessageId: null, sender: {}, command: null }],
        ...(report ? { promptExtra: report.brief } : {}),
      });
      await o.db.rpc(bridgesWorkerClaims(), 'bridge_managed_retarget', [bridgeId, sessionId, null, 'resume_failed']);
      await restarted('the session had stopped and could not be resumed; started a new one', `replaced:${messageId}`);
      return 'replaced';
    } catch (err) {
      o.log?.(`[bridges] ${bridgeId}: could not start a new session: ${(err as Error).message}`);
      await notice('the session has stopped and a new one could not be started; check the bridge in sadhan', `failed:${messageId}`);
      return 'failed';
    }
  }

  return {
    async ensure(bridgeId, messageId) {
      const threaded = o.threads ? await o.threads.ensure(bridgeId, messageId) : null;
      if (threaded) return threaded;
      const prior = running.get(bridgeId);
      if (prior) return prior.then(() => 'live' as const);
      const run = attempt(bridgeId, messageId).catch((err) => {
        o.log?.(`[bridges] ${bridgeId}: keeper failed: ${(err as Error).message}`);
        return 'failed' as const;
      }).finally(() => running.delete(bridgeId));
      running.set(bridgeId, run);
      return run;
    },
  };
}
