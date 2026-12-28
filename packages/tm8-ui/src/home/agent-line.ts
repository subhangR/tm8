/**
 * HOW HOME SAYS THAT AN AGENT STANDS: one word, its colour, and whose agent it is.
 *
 * The case is `sessionRowWord`'s, the one place that reads an agent's record and asks whether tm8 has confirmed it.
 * `PLAIN` holds the cases whose word there is one the word list retires; every other case brings its own.
 */
import type { ActorSummary, EntitySummary } from '@tm8/contract';
import type { SessionLiveness } from '../data/seam';
import { AGENT_STATE_WORDS, sessionRowWord, type QueryFilter, type SessionCase, type SessionTone, type StateTone } from '../domain';

/** Agents whose process is recorded alive: working, idle, and those tm8 has not confirmed. */
export const WORKING: QueryFilter = { sessionStatus: ['spawning', 'running', 'idle'], sessionOutcome: ['open', 'completed'], deleted: 'exclude' };
/** Agents whose process is gone, however it went. */
export const ENDED: QueryFilter = { sessionStatus: ['exited', 'failed'], deleted: 'exclude' };

const said = (state: keyof typeof AGENT_STATE_WORDS): readonly [string, StateTone] => [AGENT_STATE_WORDS[state].word, AGENT_STATE_WORDS[state].tone];
const PLAIN: Partial<Readonly<Record<SessionCase, readonly [string, StateTone]>>> = {
  starting: ['Starting', 'run'],
  working: said('working'),
  stale: said('checking'),
  unverified: said('checking'),
  finished_open: said('done'),
  completed: said('done'),
  credential: ['Login disconnected', 'trouble'],
};
const TONE: Readonly<Record<SessionTone, StateTone>> = { run: 'run', wait: 'wait', block: 'trouble', done: 'quiet', idle: 'quiet' };

export interface AgentLine {
  word: string;
  tone: StateTone;
}

export function agentLine(summary: EntitySummary, liveness: SessionLiveness, now: number): AgentLine {
  const row = sessionRowWord(summary.state, liveness, { now, activityAt: summary.activityAt });
  /* A row without a record it can read is one tm8 knows nothing about. */
  const [word, tone] = row ? PLAIN[row.case] ?? [row.word, TONE[row.tone]] : said('checking');
  /* "Crashed: out of memory" says "Crashed" here. The rest is on its page. */
  return { word: word.split(':')[0]!, tone };
}

/** When it ended; its last sign of life where the record has no end. */
export function endedAt(summary: EntitySummary): string {
  const { exitedAt } = summary.state as { exitedAt?: string | null };
  return exitedAt ?? summary.activityAt;
}

/** The teammate who runs it. Null for a terminal, and for an agent without one. */
export function teammateOf(summary: EntitySummary): ActorSummary | null {
  const { teammate } = summary.state as { teammate?: ActorSummary | null };
  return teammate ?? (summary.createdBy.isAgent ? summary.createdBy : null);
}

/** A terminal somebody opened, which no agent sits at. */
export function isTerminal(summary: EntitySummary): boolean {
  return (summary.state as { sessionKind?: string }).sessionKind === 'shell';
}
