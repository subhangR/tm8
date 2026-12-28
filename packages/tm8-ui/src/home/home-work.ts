/**
 * WHO WORKS, AND WHO IS THROUGH SINCE THE PERSON WAS HERE LAST, from the facts of
 * the agents board. What a state is called is the contract's, and what an agent
 * does is said in the words of the Agents page (`agents-board/agents.ts`).
 */
import { agentState, isOpen, leadPullRequest, standingOf, type AgentsBoard, type BoardSession, type WorkPullRequest } from '@tm8/contract';
import { dayAndTime, dayWord, endedOf, isOver, overAt } from '../agents-board/agents';
import type { LastLook } from '../agents-board/last-looked';
import { clockTime } from '../kit/time';

/** Who waits for a person does not work: that question stands above the list. */
export const workingOf = ({ sessions }: AgentsBoard, now: number): BoardSession[] =>
  sessions.filter((s) => !isOver(s) && !(s.ask && standingOf(s, now).lane === 'person'));

/** The last one first. */
export const endedSince = (board: AgentsBoard, look: LastLook): BoardSession[] =>
  endedOf(board).filter((s) => overAt(s) > look.at);

/** "3 agents are working". */
export const workingWords = (n: number): string => (n === 0 ? 'No agent is working' : `${n} ${n === 1 ? 'agent is' : 'agents are'} working`);

/** "2 finished since you left at 22:14", "5 ended since you left yesterday at 22:14", "1 finished in the last day". */
export function endedWords(ended: readonly BoardSession[], look: LastLook, now: number): string {
  // One that was cut off or stopped is over too, and did not finish.
  const word = ended.every((s) => agentState(s).key === 'finished') ? 'finished' : 'ended';
  if (look.first) return `${ended.length} ${word} in the last day`;
  return `${ended.length} ${word} since you left ${dayWord(look.at, now) === 'Today' ? `at ${clockTime(look.at)}` : dayAndTime(look.at, now)}`;
}

/** The pull request that one left behind and that somebody still has to look at. */
export function leftToReview(s: BoardSession, now: number): WorkPullRequest | null {
  const lead = leadPullRequest(s.pullRequests, now);
  return lead && isOpen(lead) ? lead : null;
}
