/**
 * WHAT A RUN NEEDS OF THIS SERVER: which processes live, whether there is room for one more agent, and to start, end, close
 * and tell one. The only file of a run that knows `SpawnService`.
 *
 * AN AGENT WORKS FOR THE PERSON who last pressed Start or Resume, in that Space alone and on their login, as in any launch of
 * theirs. The claims carry no kind of login: whatever asks for a person refuses the run itself, so it cannot approve or merge.
 */
import { storedLaunchModel, type RunEnding, type RunFacts, type RunMoment, type RunPlanTask, type RunStart } from '@tm8/contract';
import type { SpawnService } from '@tm8/execution';

import { noRoomOn } from '../come-back/job.js';
import type { Db, DbClaims } from '../db/types.js';
import { endSession } from '../facade/execution-handlers.js';
import type { MachineReader, MachineReading } from '../telemetry/machine.js';
import { hasCommit, headCommit } from '../tracking/git-local.js';
import type { NudgeDispatcher } from '../tracking/nudges.js';
import type { TryBase } from './try-brief.js';

/** Whom a run works for, and where. */
export interface RunFor { readonly runId: string; readonly spaceId: string; readonly identityId: string }
export interface RunLaunch {
  readonly tryId: string;
  /** The tm8 task. */
  readonly taskId: string;
  readonly plan: RunPlanTask;
  readonly projectId: string;
  /** A commit, or a branch. Null: the main branch of the project. */
  readonly baseRef: string | null;
  readonly brief: string;
}
/** A line for `write_run_log` (483). */
export interface RunLogLine {
  what: 'seen' | 'settle' | 'end' | 'tell' | 'bring_back' | 'hold' | 'start' | 'ask' | 'wait';
  key: string; why: string; acted: boolean;
  runTaskId: string | null; n: number | null; sessionId: string | null;
}

export interface RunPort {
  /** `work_sessions.node_id` of this server's sessions. */
  readonly nodeId: string;
  liveSessionIds(): readonly string[];
  noRoom(): Promise<RunMoment['noRoom']>;
  /** Where the copy of the code of a try can begin: at what the agent before it left, pushed or not, or at that commit. */
  beginAt(who: RunFor, from: RunStart['from'], facts: RunFacts): Promise<TryBase>;
  /** Answers with the session, once it has its row. It boots by itself, and writes its own failure on that row (404). */
  start(who: RunFor, launch: RunLaunch): Promise<string>;
  /** `stop`: only the process, so that it can go on from there. Anything else also ends its work. */
  end(who: RunFor, sessionId: string, ending: RunEnding, says: string): Promise<void>;
  /** Whether the process of a session has ended, as the database knows it now. Somebody can have brought it back since. */
  isGone(who: RunFor, sessionId: string): Promise<boolean>;
  /** Ends the work of a session whose process is gone, so that nobody brings it back. */
  close(who: RunFor, sessionId: string, says: string): Promise<void>;
  /** Writes the line, and hands its words to the agent. Nothing when it was told before. */
  tell(who: RunFor, sessionId: string, line: RunLogLine): Promise<void>;
}

export interface RunPortDeps {
  readonly nodeId: string;
  readonly pty: Pick<RunPort, 'liveSessionIds'>;
  readonly machine: Pick<MachineReader, 'read'>;
  readonly db: Db;
  readonly spawner: Pick<SpawnService, 'admit' | 'terminate' | 'awaitTerminal'>;
  /** Hands a stored message to the terminal of its session. */
  readonly dispatch?: NudgeDispatcher;
}

const GB = 1024 ** 3;
/** Every try leaves its copy of the code behind, and the database is on the same disk. */
const FREE_GB = 5;

/**
 * Why there is no room for another agent. Memory and load pass by themselves, and are judged as for a session that comes
 * back. The disk does not: a person has to make room. Those words change only with a whole GB, because every change of a
 * request reaches all screens.
 */
export function lackOfRoom(m: Pick<MachineReading, 'memoryUsed' | 'memoryTotal' | 'load' | 'cores' | 'diskUsed' | 'diskTotal'>): { says: string; lasting: boolean } | null {
  if (m.diskUsed !== null && m.diskTotal !== null) {
    const free = (m.diskTotal - m.diskUsed) / GB;
    const needs = Math.max(FREE_GB, (0.05 * m.diskTotal) / GB); // 5% is what a session that comes back needs (480)
    if (free < needs) return { says: `This server has less than ${Math.floor(free) + 1} GB of free disk space, and needs ${Math.ceil(needs)}.`, lasting: true };
  }
  const says = noRoomOn({ ...m, diskUsed: null, diskTotal: null });
  return says === null ? null : { says, lasting: false };
}

const asPerson = ({ runId, spaceId, identityId }: RunFor): DbClaims => ({ identityId, nodeAdmin: false, sessionSpaceId: spaceId, requestId: `run:${runId}` });

export function createRunPort({ nodeId, pty, machine, db, spawner, dispatch }: RunPortDeps): RunPort {
  /** The present lack of room, with its first moment. */
  let lack: RunMoment['noRoom'] = null;
  return {
    nodeId,
    liveSessionIds: () => pty.liveSessionIds(),
    async noRoom() {
      const reading = await machine.read();
      const now = lackOfRoom(reading);
      lack = now && { ...now, since: lack?.lasting === now.lasting ? lack.since : reading.at.toISOString() };
      return lack;
    },

    async beginAt(who, from, { run, tries }) {
      const folder = from?.sessionId ? tries.find((t) => t.session?.id === from.sessionId)?.session?.folder : null;
      const left = folder ? await headCommit(folder) : null;
      if (folder && left) return { commit: left, folder };
      if (!from?.commit) return { commit: null, folder: null };
      const [project] = await db.query<{ working_dir: string }>(asPerson(who), 'select working_dir from public.resolve_project_ref($1::uuid)', [run.projectId]);
      return { commit: project && await hasCommit(project.working_dir, from.commit) ? from.commit : null, folder: null };
    },

    async start(who, { tryId, taskId, plan, projectId, baseRef, brief }) {
      const { admission } = await spawner.admit(asPerson(who), {
        spaceId: who.spaceId, teamMemberId: plan.owner, taskIds: [taskId], projectId, workdir: { mode: 'worktree', baseRef },
        // A teammate's own mode may need a coordinator, and nobody coordinates here.
        parentSessionId: null, mode: 'worker',
        model: plan.model, agentTool: storedLaunchModel(plan.model)?.agentTool ?? null, reasoningEffort: plan.effort, accessMode: null,
        promptExtra: brief, clientMutationId: `run-try:${tryId}`,
      });
      return admission.sessionId;
    },

    async end(who, sessionId, ending, says) {
      const claims = asPerson(who);
      if (ending !== 'stop') await endSession(db, spawner, claims, sessionId, { because: { reason: says, endedReason: says }, clientMutationId: null });
      // It ended by itself meanwhile: that ending stands.
      else if (pty.liveSessionIds().includes(sessionId)) await spawner.terminate(claims, sessionId, { reason: says, endedKind: 'stopped_by_operator', endedReason: says });
    },

    async isGone(who, sessionId) {
      const [row] = await db.query<{ status: string }>(asPerson(who), 'select status from public.work_sessions where entity_id = $1', [sessionId]);
      return row?.status === 'exited' || row?.status === 'failed';
    },

    async close(who, sessionId, says) {
      await db.rpc(asPerson(who), 'stop_work_session', [sessionId, says, null, null]);
    },

    async tell({ runId, identityId }, sessionId, line) {
      // The claim of a job is never bound beside a pinned Space, and the line and the message go together.
      const claims: DbClaims = { identityId, backgroundJob: 'runs.controller', requestId: `run:${runId}` };
      const routes = await db.tx(claims, async (q) => {
        if (await q.rpc<number>('write_run_log', [runId, JSON.stringify([line])]) === 0) return null;
        const { messageIds } = await q.rpc<{ messageIds: string[] }>('w2_post_message_batch', [[sessionId], line.why, null, [], [], null, null, line.key]);
        return q.rpc<unknown>('w2_record_session_message_routes', [messageIds, null]);
      });
      if (routes !== null) await dispatch?.({ routes, workSessionId: sessionId });
    },
  };
}
