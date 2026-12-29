/**
 * HOW A SPAWN FAILED, IN THE LAUNCH'S TERMS (task 01a182d2) — the one
 * predicate and the one set of sentences for a launch the node did not answer.
 *
 * CONTRACT: pure. `isLaunchTimeout(error)` — did the TRANSPORT give up (the
 * launch may have reached the node and started) rather than the node refuse?
 * `launchFailureOf(error)` — the node's own words and code, for the page.
 * `LAUNCH_TIMEOUT_WORDS` — what a surface says while it finds out.
 * Called by the hand-off (`views/useLaunchHandoff.ts`) and by the launch
 * popup's in-card path (hosts without the seam): both import these, so the
 * two never describe the same moment differently.
 */
import type { LaunchFailure } from './store';

/**
 * `upstream_unavailable` is the http client's code for every way the node did
 * not answer — a deadline, an unreachable node, a non-JSON body — and the
 * message test catches a wrapper that kept only the sentence.
 */
export function isLaunchTimeout(error: unknown): boolean {
  const e = error as { code?: unknown; message?: unknown } | null | undefined;
  return e?.code === 'upstream_unavailable' || /did not answer within/.test(String(e?.message ?? ''));
}

export function launchFailureOf(error: unknown): LaunchFailure {
  const e = error as { code?: unknown; message?: unknown } | null | undefined;
  const message = String(e?.message ?? error ?? '').trim();
  return {
    message: message || 'The server gave no reason.',
    code: typeof e?.code === 'string' ? e.code : null,
    uncertain: false,
  };
}

/** Nobody answered in time. What is said says what may be the case, and what to look at before a second one is started. */
export const LAUNCH_TIMEOUT_WORDS = {
  checking: 'The server did not answer in time, and the agent may have started. tm8 is looking whether it did.',
  cannotCheck: 'The server did not answer in time, and the agent may have started. Look among the agents of this task before you start it again.',
  started: (title: string) => `It has started: “${title}” works on this task.`,
  /** Agents that started on the subject since the press, this one or a teammate's: the person picks. */
  foundSince: 'The server did not answer in time. These agents started on this task since then. Open the one that is yours, or try again.',
  none: 'No agent started on this task. You can start it again.',
  checkFailed: 'The server did not answer in time, and tm8 could not see whether the agent started. Look among the agents of this task before you start it again.',
} as const;
