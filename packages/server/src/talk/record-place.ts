/**
 * Where the record of a session lies on this server's disk, from what its row says. Shared by `execution.transcript` and by
 * the recorder of Talk, so that the two can never read different files.
 *
 * NEVER A WORD OF A REQUEST: every part of the path is a column of a row that the caller has already been allowed to read.
 */
import { homedir } from 'node:os';
import { resolve } from 'node:path';

import { knownAgentConfigDirs, type LocateTranscriptOptions } from '@tm8/execution';

export interface SessionRecordRow {
  readonly sessionId: string;
  readonly nativeSessionId: string | null;
  readonly workdirMode: string | null;
  readonly workdirPath: string | null;
  readonly agentTool: string | null;
  readonly agentConfigDir: string | null;
}

export async function recordPlaceOf(row: SessionRecordRow, dataDir: string | undefined): Promise<LocateTranscriptOptions> {
  const home = process.env.HOME ?? homedir();
  return {
    sessionId: row.sessionId,
    agentTool: row.agentTool,
    nativeSessionId: row.nativeSessionId,
    // The path of a scratch session is the folder it was going to be in, from before it had an id.
    cwd: row.workdirMode !== 'scratch' ? row.workdirPath : dataDir === undefined ? null : resolve(dataDir, 'scratch', row.sessionId),
    home,
    agentConfigDir: row.agentConfigDir,
    // A Codex child's rollouts live in its own isolated CODEX_HOME, so its id names one of them.
    fallbackAgentConfigDirs: await knownAgentConfigDirs({ agentTool: row.agentTool, ...(dataDir ? { dataDir } : {}), home, sessionId: row.sessionId }),
  };
}
