/**
 * WHAT A RUN NEEDS OF THIS SERVER: which processes live, whether there is room for one more agent, and to start, end,
 * close and tell one. The only file of a run that will know `SpawnService`.
 *
 * FOR NOW A RUN IS ONLY WATCHED, so whatever would touch an agent refuses.
 */
import type { RunEnding, RunFacts, RunMoment, RunPlanTask, RunStart } from '@tm8/contract';

import { noRoomOn } from '../come-back/job.js';
import type { MachineReader, MachineReading } from '../telemetry/machine.js';

export interface RunPort {
  /** `work_sessions.node_id` of this server's sessions. */
  readonly nodeId: string;
  liveSessionIds(): readonly string[];
  noRoom(): Promise<RunMoment['noRoom']>;
  /** The commit a try begins at. Null: the project's main branch. */
  beginAt(from: RunStart['from'], facts: RunFacts): Promise<string | null>;
  start(launch: RunLaunch): Promise<{ sessionId: string }>;
  /** `stop`: only the process. Anything else also closes its work. */
  end(input: RunOnSession & { ending: RunEnding; says: string }): Promise<void>;
  /** Closes the work of a session whose process is gone, so nobody brings it back. */
  close(input: RunOnSession & { says: string }): Promise<void>;
  /** False when it was told before. */
  tell(input: RunOnSession & { runId: string; runTaskId: string; n: number; key: string; words: string }): Promise<boolean>;
}
export interface RunOnSession { identityId: string; spaceId: string; sessionId: string }
export interface RunLaunch {
  runId: string; tryId: string; spaceId: string; identityId: string;
  projectId: string; baseRef: string | null;
  taskId: string; plan: RunPlanTask; brief: string;
}

export interface RunPortDeps {
  readonly nodeId: string;
  readonly pty: Pick<RunPort, 'liveSessionIds'>;
  readonly machine: Pick<MachineReader, 'read'>;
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

const onlyWatches = (): Promise<never> => Promise.reject(new Error('this tm8 only watches runs: it starts, ends and tells no agent'));

export function createRunPort({ nodeId, pty, machine }: RunPortDeps): RunPort {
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
    beginAt: onlyWatches,
    start: onlyWatches,
    end: onlyWatches,
    close: onlyWatches,
    tell: onlyWatches,
  };
}
