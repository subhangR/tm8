/**
 * THE ONE DOOR TO WHAT THE AGENT OF A SESSION SAID, for `execution.transcript`
 * and for those who follow a session live.
 *
 * The words come from the FILESYSTEM, where RLS cannot reach. So the row of the
 * session, read as the caller, IS the gate, and every part of the path comes
 * from that row (`recordPlaceOf`). A request says which session and which place
 * in it, never which file.
 */
import { CollabError, type SessionTranscriptPage } from '@tm8/contract';
import {
  conversationChain, conversationId, locateTranscript, readSessionTranscript, speechLogOf, type LocateTranscriptOptions,
} from '@tm8/execution';

import type { Db, DbClaims } from '../db/types.js';
import { recordPlaceOf } from '../talk/record-place.js';

export interface TranscriptAsk {
  last: number;
  before?: number;
  after?: number;
  conversation?: string;
  maxChars?: number;
  includeFileChanges: boolean;
}

/** How far the transcript of a session goes. */
export interface TranscriptPosition {
  conversation: string | null;
  end: number;
  /** Where the last message stands. It moves when something was said. */
  said: number;
}

export interface SessionTranscripts {
  /** Throws `not_found` or `forbidden`. */
  read(claims: DbClaims, sessionId: string, ask: TranscriptAsk): Promise<SessionTranscriptPage>;
  /** Asks the same gate, and answers with a way to look again that costs a few questions to the disk. */
  follow(claims: DbClaims, sessionId: string): Promise<() => Promise<TranscriptPosition>>;
  /** Whether the caller may read it, still. */
  mayRead(claims: DbClaims, sessionId: string): Promise<boolean>;
}

/**
 * 257: owner-only on a private credential, as for the journal. Says nothing
 * about the credential: no label, hint, login or owner (threat review R16).
 */
export function privateCredentialSessionRefusal(): CollabError {
  return new CollabError(
    'forbidden',
    'this session runs on a private credential; only its owner may read it',
  );
}

interface Row {
  native_session_id: string | null;
  workdir_path: string | null;
  workdir_mode: string | null;
  agent_tool: string | null;
  agent_config_dir: string | null;
  model: string | null;
  words_open: boolean;
}

/** An agent can begin a new conversation at any time, and that is seen within this. */
const CHAIN_EVERY_MS = 1_000;
/** Where the file is hardly ever changes, and to find one of Codex every conversation is opened. */
const PLACE_EVERY_MS = 15_000;
const MISSING_EVERY_MS = 3_000;

export function createSessionTranscripts({ db, dataDir, pidOf }: {
  db: Pick<Db, 'query'>;
  dataDir: string | undefined;
  /** The process of a session's agent, while it runs here. */
  pidOf: (sessionId: string) => number | null;
}): SessionTranscripts {
  /** 489: `session_words_open` is the one rule for the words of a session, here and in Talk. */
  async function rowOf(claims: DbClaims, sessionId: string): Promise<Row> {
    const [row] = await db.query<Row>(
      claims,
      `select ws.native_session_id, ws.workdir_path, ws.workdir_mode, ws.agent_tool,
              ws.agent_config_dir, ws.model, public.session_words_open(e.id) as words_open
         from public.entities e
         join public.work_sessions ws on ws.entity_id = e.id
        where e.id = $1 and e.kind = 'work_session' and e.deleted_at is null`,
      [sessionId],
    );
    if (!row) throw new CollabError('not_found', `no such work session: ${sessionId}`);
    if (!row.words_open) throw privateCredentialSessionRefusal();
    return row;
  }
  const placeOf = (sessionId: string, row: Row): Promise<LocateTranscriptOptions> => recordPlaceOf({
    sessionId, agentTool: row.agent_tool, nativeSessionId: row.native_session_id, workdirMode: row.workdir_mode,
    workdirPath: row.workdir_path, agentConfigDir: row.agent_config_dir,
  }, dataDir);
  const chainOf = (sessionId: string) => (path: string): Promise<string[]> =>
    conversationChain(path, { sessionId, dataDir, pid: pidOf(sessionId) });

  return {
    async read(claims, sessionId, ask) {
      const row = await rowOf(claims, sessionId);
      return readSessionTranscript({
        ...await placeOf(sessionId, row),
        ...ask,
        // The launch model, for the context reading's capacity — a column of
        // the same authorized row, never a request parameter.
        runtimeModel: row.model,
        chain: chainOf(sessionId),
      });
    },

    async follow(claims, sessionId) {
      const place = await placeOf(sessionId, await rowOf(claims, sessionId));
      let named: string | null = null; let placed = -Infinity;
      let current: string | null = null; let chained = -Infinity;
      return async () => {
        const now = Date.now();
        if (now - placed >= (named === null ? MISSING_EVERY_MS : PLACE_EVERY_MS)) {
          const found = await locateTranscript(place);
          named = found.found ? found.path : null;
          placed = now; chained = -Infinity;
        }
        if (named !== null && now - chained >= CHAIN_EVERY_MS) {
          current = (await chainOf(sessionId)(named)).at(-1)!;
          chained = now;
        }
        if (named === null || current === null) return { conversation: null, end: 0, said: -1 };
        const log = speechLogOf(current);
        try {
          await log.sync();
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          return { conversation: null, end: 0, said: -1 };
        }
        return { conversation: conversationId(current), end: log.end, said: log.lastSaid };
      };
    },

    mayRead: (claims, sessionId) => rowOf(claims, sessionId).then(() => true, (error: unknown) => {
      if (error instanceof CollabError) return false;
      throw error;
    }),
  };
}
