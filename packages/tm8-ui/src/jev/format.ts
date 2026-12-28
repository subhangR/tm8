import type { JevCost, JevFailure, JevSkipReason, RankedEntitySource } from '@tm8/contract';

/** `$0.00004` — five places below a cent, because a Jev call costs fractions of one. */
export function formatUsd(usd: number): string {
  return `$${usd >= 0.01 ? usd.toFixed(4) : usd.toFixed(5)}`;
}

/** `0.4 s` */
export function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

/** One group's cost: `$0.00004 · 0.4 s` (design §6). */
export function formatGroupCost(cost: JevCost): string {
  return `${formatUsd(cost.usd)} · ${formatSeconds(cost.latencyMs)}`;
}

/** All of it together: `7 calls · 1.1 s · $0.00021` (design §6). */
export function formatRunCost(run: JevCost): string {
  return `${String(run.calls)} ${run.calls === 1 ? 'call' : 'calls'} · ${formatSeconds(run.latencyMs)} · ${formatUsd(run.usd)}`;
}

export const FAILURE_WORDS: Record<JevFailure, string> = {
  no_key: 'No TypeSafe key is saved.',
  timeout: 'Jev took too long.',
  budget: 'Jev ran out of time.',
  rate_limited: 'Jev is asked too often right now.',
  overloaded: 'Jev is busy right now.',
  server_error: 'Jev had a fault.',
  http_error: 'Jev refused the question.',
  network: 'Jev could not be reached.',
  unparsed: 'Jev’s answer could not be read.',
};

export const SKIP_WORDS: Record<JevSkipReason, string> = {
  no_candidates: 'There is nothing to choose from here.',
  no_subject_text: 'There is no text yet that Jev could read.',
  no_teammate: 'Choose a teammate first.',
};

/** Where Jev found an entry. */
export const SOURCE_WORDS: Record<RankedEntitySource, string> = {
  teammate: 'from the teammate',
  inherited: 'inherited',
  task: 'from the task',
  parent: 'from the task above it',
  space: 'from this space',
};
