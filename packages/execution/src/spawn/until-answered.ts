import { setTimeout as delay } from 'node:timers/promises';

/** What a database says no with. Asked again, it would say the same (`SQLSTATE_TO_ERROR_CODE` in the server). */
const NO: ReadonlySet<unknown> = new Set(['forbidden', 'not_found', 'invalid_input', 'invariant_violation']);
const FIRST_WAIT_MS = 500, LONGEST_WAIT_MS = 30_000;

export const isNo = (error: unknown): boolean => NO.has((error as { code?: unknown } | null)?.code);

/**
 * Asks the database until it answers, for what must not get lost because it was away for a moment. A no is an
 * answer too, and is thrown. It does not keep a process alive that wants to end.
 */
export async function untilAnswered<T>(ask: () => Promise<T>, trouble: (error: unknown) => void): Promise<T> {
  for (let wait = FIRST_WAIT_MS; ; wait = Math.min(wait * 2, LONGEST_WAIT_MS)) {
    try {
      return await ask();
    } catch (error) {
      if (isNo(error)) throw error;
      trouble(error);
    }
    await delay(wait, undefined, { ref: false });
  }
}
