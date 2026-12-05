/**
 * Bridges B1b-4: the command executor, bound to the real server. `main.ts`
 * builds it where the execution runtime exists and injects it as the inbound
 * door's `BridgeCommandHook` (B1b-2, bridges/runtime/command-hook.ts).
 */
import type { SpawnService } from '@tm8/execution';
import type { Db } from '../../db/types.js';
import { createBridgeWorkerPort } from '../../facade/execution-handlers.js';
import { bridgesWorkerClaims, postBridgeNotice, reactBridgeMessage } from '../outbox.js';
import { createBridgeCommandExecutor, type BridgeCommandExecutor } from './executor.js';
import { createBridgeSessionKeeper, type BridgeSessionKeeper } from '../runtime/keeper.js';
import { createBridgeThreadKeeper } from '../runtime/threads.js';
import { createResumeReporter } from '../resume-report.js';
import { createAskReminder } from '../ask-reminders.js';
import type { BridgeCommandPorts, BridgeGroupPort, BridgeGroupResult } from './ports.js';
import type { BridgeRuntimeHub } from '../runtime/hub.js';
import { CollabError, type GroupFrame } from '@tm8/contract';

export { createBridgeCommandExecutor, VERB_TIER } from './executor.js';
export type { BridgeCommandExecutor } from './executor.js';
export type { BridgeCommandInput, BridgeCommandOrigin, BridgeCommandPorts } from './ports.js';
export { isBridgeCommandText, parseBridgeCommand } from './parse.js';

/**
 * 426: the number's group powers, through the runtime that runs it. The hub
 * is read when a command runs (it is built after the executor).
 */
export function bridgeGroupPort(db: Db, hub: () => BridgeRuntimeHub | undefined): BridgeGroupPort {
  const runtimeOf = async (connectionId: string): Promise<{ hub: BridgeRuntimeHub; runtimeId: string }> => {
    const h = hub();
    const runtimeId = await db.rpc<string | null>(bridgesWorkerClaims(), 'bridge_runtime_of', [connectionId]);
    if (!h || !runtimeId) throw new Error('WhatsApp is not connected on this number right now');
    return { hub: h, runtimeId };
  };
  const settled = (frame: GroupFrame): BridgeGroupResult => {
    if ('error' in frame) {
      if (frame.code) throw new CollabError(frame.code === 'not_community_admin' ? 'not_community_admin' : 'upstream_unavailable', frame.error,
        { retryable: false, details: { reason: frame.code, community: frame.community, ...(frame.createdConversationId ? { conversationId: frame.createdConversationId } : {}) } });
      throw new Error(frame.error);
    }
    return { conversationId: frame.conversationId, subject: frame.subject, results: frame.results, inviteLink: frame.inviteLink, community: frame.community ?? null };
  };
  return {
    async create(input) {
      const { hub: h, runtimeId } = await runtimeOf(input.connectionId);
      return settled(await h.createGroup(runtimeId, input));
    },
    async add(input) {
      const { hub: h, runtimeId } = await runtimeOf(input.connectionId);
      return settled(await h.addToGroup(runtimeId, input));
    },
  };
}

export function createBridgeCommands(deps: {
  db: Db;
  spawnService: SpawnService;
  logger?: BridgeCommandPorts['logger'];
  /** 426: /split and /invite; absent, both say this node cannot make groups. */
  groups?: BridgeGroupPort;
}): BridgeCommandExecutor {
  const { db } = deps;
  const workers = createBridgeWorkerPort({ db, spawnService: deps.spawnService });
  const executor = createBridgeCommandExecutor({
    db,
    executorClaims: async () => bridgesWorkerClaims(),
    postNotice: postBridgeNotice,
    react: reactBridgeMessage,
    // B1b-2's command state (message_origins.command_state); only the bridges worker may move it.
    claim: async messageId => (await db.rpc<boolean>(bridgesWorkerClaims(), 'internal.bridge_command_claim', [messageId])) === true,
    settle: async (messageId, outcome) => {
      await db.rpc(bridgesWorkerClaims(), 'internal.bridge_command_settle', [messageId, outcome]);
    },
    // B1b-3's recorder door: authored_from -> bridge (+ -> message), D31 shape, in the create's tx.
    recordOrigin: async (q, entityId, origin) => {
      await q.rpc('record_bridge_provenance', [entityId, JSON.stringify([origin])]);
    },
    spawnWorker: workers.spawnWorker,
    stopWorker: workers.stopWorker,
    resumeWorker: workers.resumeWorker,
    // B1b-3: mints the session's space handle (D23) and records it appeared on this bridge.
    workerHandle: async (claims, bridgeId, sessionId) => {
      const raw = await db.rpc<{ handle?: string; title?: string | null } | null>(claims, 'bridge_poster_handle', [bridgeId, sessionId]);
      return raw?.handle ? { handle: raw.handle, title: raw.title ?? null } : null;
    },
    ...(deps.logger ? { logger: deps.logger } : {}),
    ...(deps.groups ? { groups: deps.groups } : {}),
  });
  // 444: the watchdog's sweep (which reaches the executor's) also stops idle
  // Slack thread sessions and starts the ones a restart missed.
  const threads = createBridgeThreadKeeper({
    db, spawnWorker: workers.spawnWorker, resumeWorker: workers.resumeWorker, stopWorker: workers.stopWorker,
    postNotice: postBridgeNotice,
    ...(deps.logger ? { log: (line: string) => deps.logger!.warn(line) } : {}),
  });
  // 447: and, once after each server start, posts every opted-in group's resume report (held through quiet hours).
  const log = deps.logger ? (line: string) => deps.logger!.warn(line) : undefined;
  const reports = createResumeReporter({ db, postNotice: postBridgeNotice, ...(log ? { log } : {}) });
  const sweepCommands = executor.sweep.bind(executor);
  const sweepThreads = () => threads.sweepThreads();
  const sweepReports = () => reports.sweep().catch((err) => {
    log?.(`[bridges] resume report sweep failed: ${(err as Error).message}`);
    return 0;
  });
  // 448: and reminds opted-in groups of asks and promises still not done (at most once a minute).
  const reminders = createAskReminder({ db, postNotice: postBridgeNotice, ...(log ? { log } : {}) });
  const sweepReminders = () => reminders.sweep().catch((err) => {
    log?.(`[bridges] ask reminder sweep failed: ${(err as Error).message}`);
    return 0;
  });
  executor.sweep = async () => (await sweepCommands()) + (await sweepThreads()) + (await sweepReports()) + (await sweepReminders());
  return executor;
}

/** R11: the keeper that resumes, else replaces, a bridge's stopped session (runtime/keeper.ts). */
export function createBridgeKeeper(deps: {
  db: Db;
  spawnService: SpawnService;
  log?: (line: string) => void;
}): BridgeSessionKeeper {
  const workers = createBridgeWorkerPort({ db: deps.db, spawnService: deps.spawnService });
  return createBridgeSessionKeeper({
    db: deps.db,
    spawnWorker: workers.spawnWorker,
    resumeWorker: workers.resumeWorker,
    postNotice: postBridgeNotice,
    // 447: opted-in groups hear what is still open when their session restarts.
    reports: createResumeReporter({ db: deps.db, postNotice: postBridgeNotice, ...(deps.log ? { log: deps.log } : {}) }),
    threads: createBridgeThreadKeeper({
      db: deps.db, spawnWorker: workers.spawnWorker, resumeWorker: workers.resumeWorker, postNotice: postBridgeNotice,
      ...(deps.log ? { log: deps.log } : {}),
    }),
    ...(deps.log ? { log: deps.log } : {}),
  });
}
