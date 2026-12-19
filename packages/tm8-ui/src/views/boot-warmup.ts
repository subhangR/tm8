import { CollabError } from '@tm8/contract';

/**
 * WHEN A FAILED BOOT READ IS A WARM-UP, NOT AN OUTAGE.
 *
 * `upstream_unavailable` covers two different moments. The server's read
 * admission answers it while the node is busy starting up (`details.reason`
 * `read_admission_*`, "the node is busy serving reads, retry shortly"), and the
 * http client uses it when nothing answered at all. Right after a restart or a
 * deploy the boot reads hit both for a few seconds, and the shell used to show
 * the full "Can't reach the tm8 node" card for that, which reads as an outage
 * on every routine restart (reported 2026-12-19 on Utho, right after a deploy).
 *
 * So:
 * - the node ANSWERED busy → it is up and warming; keep showing the loader;
 * - nothing answered → keep the loader for `BOOT_WARMUP_GRACE_MS`, which covers
 *   a restart; past that it is a real outage and the card says so.
 * Every other code (`forbidden`, …) is an answer and is never hidden.
 */
export const BOOT_WARMUP_GRACE_MS = 20_000;

/** The server answered "busy" from its read admission (it is up, just loaded). */
export function isBusyRefusal(error: unknown): boolean {
  if (!(error instanceof CollabError) || error.code !== 'upstream_unavailable') return false;
  const reason = (error.details as Record<string, unknown> | undefined)?.reason;
  return typeof reason === 'string' && reason.startsWith('read_admission_');
}

export function bootIsWarming(state: {
  code: string | null;
  busy: boolean;
  failingSinceMs: number | null;
  nowMs: number;
}): boolean {
  if (state.code !== 'upstream_unavailable') return false;
  if (state.busy) return true;
  return state.failingSinceMs !== null && state.nowMs - state.failingSinceMs < BOOT_WARMUP_GRACE_MS;
}
