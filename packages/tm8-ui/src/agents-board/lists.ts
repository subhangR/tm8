/**
 * THE LISTS OF THE AGENTS, for every screen that shows one: what needs the reader, who works, who has ended, and which of
 * those broke. One rule for the page of the agents and for Home, so they cannot disagree. An agent stands in one place:
 * whoever needs the reader is in none of the others, and not in their numbers.
 */
import type { AgentsBoard } from '@tm8/contract';
import type { SessionCase } from '../domain/session-outcome';
import type { NeedsYouItem } from '../attention/needs-you-items';
import { instant } from '../observability/words';
import { byWorking, endedOf, isOver, type Agent } from './agents';

export interface AgentLists {
  /** What waits for the reader and is about an agent. A form or an approval without one is only on the page Needs you. */
  needs: readonly NeedsYouItem[];
  /** What moves comes first, and then what rests. */
  working: readonly Agent[];
  /** The last one first. */
  ended: readonly Agent[];
  /** All that ended since the board's first day, also those that it has no row for. */
  endedCount: number;
  /** Those of the ended that did not finish: something broke, or they ended with their work open, and nobody took it over. */
  broken: readonly Agent[];
  /** Everything that broke, also what needs the reader and stands in their list: for whoever asks for just that. */
  faults: readonly Agent[];
  /** How many those are. Null when the board has no row for some that ended: one of them may have broken too, and nobody can say. */
  faultsCount: number | null;
}

/** An end that is a fault. One that a person stopped is none, and one that has finished and was only not closed is none. */
const FAULTS: ReadonlySet<SessionCase> = new Set<SessionCase>(['crashed', 'lost', 'credential', 'limit', 'failed_start', 'failed_resume', 'ended']);

export function listsOf(agents: readonly Agent[], items: readonly NeedsYouItem[], board: Pick<AgentsBoard, 'since' | 'ended'>): AgentLists {
  const needs = items.filter((item) => item.agents.length > 0);
  const theirs = new Set(needs.flatMap((item) => item.agents.map(({ id }) => id)));
  const rest = agents.filter(({ id }) => !theirs.has(id));
  /** Those with a row of all that the board counts as ended. */
  const gone = agents.filter(({ session, since }) => session.endedAt !== null && since >= instant(board.since));
  const ended = endedOf(rest, board);
  const faults = agents.filter(({ session, since, word, replaced }) => isOver(session) && since >= instant(board.since) && FAULTS.has(word.case) && !replaced).sort((a, b) => b.since - a.since);
  return {
    needs, working: rest.filter((agent) => agent.list !== 'ended').sort(byWorking), ended, broken: faults.filter(({ id }) => !theirs.has(id)), faults,
    endedCount: Math.max(ended.length, board.ended - gone.filter(({ id }) => theirs.has(id)).length),
    faultsCount: gone.length >= board.ended ? faults.length : null,
  };
}
