/**
 * What a small program beside an agent asks of tm8, a connector or the browser tool. An agent in a session host lives on
 * while tm8 restarts, so its tools wait for tm8 as the `tm8` command does (`@tm8/contract` restart-gap.ts). One call of
 * the agent waits once, from when it came in, however much it asks of tm8 (`OpenCall`).
 *
 * NOTHING IS DONE TWICE BY THAT:
 *   - A connection that was refused has reached nobody. What was refused is sent again, whatever it is.
 *   - When the line breaks after that, tm8 may have done it already. Then only what does no harm twice is sent again
 *     (`twice`). For the rest nobody can say, and the agent is told so (`NoAnswer`, `reached`).
 *   - After an answer, whatever it says, and after a time-out nothing is sent again: then tm8 is up.
 *   - What the agent has given up on is not sent any more. It may have asked again already.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { AGENT_GAP_RETRY_MS, gapFailureKind, GapPauses } from '@tm8/contract';

/** How long these programs wait for tm8: TM8_RETRY_WINDOW_MS, as for the `tm8` command. */
export function patienceMs(env: NodeJS.ProcessEnv): number {
  const text = env.TM8_RETRY_WINDOW_MS?.trim();
  const ms = Number(text || AGENT_GAP_RETRY_MS);
  return ms >= 0 ? ms : AGENT_GAP_RETRY_MS;
}

/** One call of the agent's program. That counts a limit of its own from `since` on. */
export interface OpenCall {
  readonly since: number;
  /** Until when it waits for a tm8 that is away. */
  readonly until: number;
  /** The agent waits for it no longer. What has not begun by then does not begin. */
  readonly givenUp: AbortSignal;
}

/** tm8 has not answered. `reached`: it may have got this, and done it. */
export class NoAnswer extends Error {
  constructor(readonly reached: boolean, cause?: unknown) {
    super(reached ? 'No answer, and it may have been done' : 'tm8 is not running', { cause });
    this.name = 'NoAnswer';
  }
}

export interface Patience {
  until: number;
  /** How long one attempt may take. */
  timeoutMs: number;
  /** Doing it a second time does no harm. */
  twice: boolean;
  signal?: AbortSignal | undefined;
}

/** Posts to tm8, patiently. The answer as text, whatever its status is. */
export async function postToTm8(url: string | URL, init: RequestInit, { until, timeoutMs, twice, signal }: Patience): Promise<{ status: number; text: string }> {
  const gap = new GapPauses(until - Date.now(), ms => sleep(ms, undefined, signal ? { signal } : {}));
  for (;;) {
    const timeout = AbortSignal.timeout(timeoutMs);
    try {
      const response = await fetch(url, { method: 'POST', ...init, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      return { status: response.status, text: await response.text() };
    } catch (error) {
      const refused = gapFailureKind(error) === 'refused';
      if ((refused || (twice && !timeout.aborted)) && await gap.next().catch(() => false /* given up meanwhile */)) continue;
      throw new NoAnswer(!refused, error);
    }
  }
}

/** The calls of an agent's program that wait or are under way. */
export class OpenCalls {
  private readonly byId = new Map<unknown, AbortController>();

  constructor(private readonly patienceMs: number) {}

  /** A message has come in. The call that it opens, or null when it is the word that one is given up. */
  heard(message: unknown): OpenCall | null {
    const { id, method, params } = (message ?? {}) as { id?: unknown; method?: unknown; params?: { requestId?: unknown } };
    if (method === 'notifications/cancelled') { this.byId.get(params?.requestId)?.abort(); return null; }
    const giveUp = new AbortController(), since = Date.now();
    if (id !== undefined) this.byId.set(id, giveUp);
    return { since, until: since + this.patienceMs, givenUp: giveUp.signal };
  }

  answered(message: unknown): void { this.byId.delete((message as { id?: unknown } | null)?.id); }

  /** The agent has ended. */
  end(): void { for (const giveUp of this.byId.values()) giveUp.abort(); }
}
