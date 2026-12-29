/**
 * HOW AN AGENT STANDS, IN A CHAT: the word its own page has, in "Made here" and in the receipt of a turn alike.
 *
 * The app knows it for every agent on the board, with what that agent asks and of whom (`useNeedsYou`), so the chat, the
 * bar and the page of the agents cannot disagree. Of any other agent only its record is known, and the same rule reads
 * it (`domain/session-outcome.ts`). An agent that is quiet is said to be quiet: nobody knows whether it waits for a word.
 */
import { useCallback } from 'react';
import type { EntitySummary } from '@tm8/contract';
import { useAttentionOptional } from '../attention/attention-store';
import { useNeedsYou } from '../attention/needs-you-store';
import type { SessionLiveness } from '../data/seam';
import { sessionRowWord, type SessionWord } from '../domain/session-outcome';

export type AgentWordOf = (agent: Pick<EntitySummary, 'id' | 'state' | 'createdBy'>, liveness: SessionLiveness | null) => SessionWord | null;

/** By its record alone. Null as the liveness: nobody asked whether it runs, so it is not known to. */
export const wordByRecord = (viewerId: string | null = null): AgentWordOf => ({ state, createdBy }, liveness) =>
  sessionRowWord(state, liveness ?? 'unknown', { viewerId, startedBy: createdBy?.id ?? null, startedFor: createdBy?.ownerMemberId ?? createdBy?.id ?? null });

export function useAgentWord(): AgentWordOf {
  const { agents } = useNeedsYou();
  const viewerId = useAttentionOptional()?.viewerId ?? null;
  return useCallback((agent, liveness) => agents?.find(({ id }) => id === agent.id)?.word ?? wordByRecord(viewerId)(agent, liveness), [agents, viewerId]);
}
