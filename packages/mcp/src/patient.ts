/**
 * What a small program beside an agent asks of tm8, a connector or the browser tool. An agent in a session host lives on
 * while tm8 restarts, so its tools wait for tm8 as the `tm8` command does (`@tm8/contract` restart-gap.ts).
 *
 * NOTHING IS DONE TWICE BY THAT:
 *   - A connection that was refused has reached nobody. What was refused is sent again, whatever it is.
 *   - When the line breaks after that, tm8 may have done it already. Then only what does no harm twice is sent again
 *     (`twice`). For the rest nobody can say, and the agent is told so (`MaybeDone`).
 *   - After an answer, whatever it says, and after a time-out nothing is sent again: then tm8 is up.
 *   - What the agent has given up on is not sent any more. It may have asked again already (`OpenCalls`).
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { AGENT_GAP_RETRY_MS, gapFailureKind, GapPauses } from '@tm8/contract';

/** How long these programs wait for tm8: TM8_RETRY_WINDOW_MS, as for the `tm8` command. */
export function patienceMs(env: NodeJS.ProcessEnv): number {
  const text = env.TM8_RETRY_WINDOW_MS?.trim();
  const ms = Number(text || AGENT_GAP_RETRY_MS);
  return ms >= 0 ? ms : AGENT_GAP_RETRY_MS;
}

/** It has reached tm8, and no answer came back. */
export class MaybeDone extends Error {
  constructor(cause: unknown) { super('No answer, and it may have been done', { cause }); this.name = 'MaybeDone'; }
}

export interface Patience {
  /** How long to wait for a tm8 that is away. */
  waitMs: number;
  /** How long one attempt may take. */
  timeoutMs: number;
  /** Doing it a second time does no harm. */
  twice: boolean;
  /** The agent has given up on it. */
  signal?: AbortSignal | undefined;
}

/** Posts to tm8, patiently. The answer as text, whatever its status is. */
export async function postToTm8(url: string | URL, init: RequestInit, { waitMs, timeoutMs, twice, signal }: Patience): Promise<{ ok: boolean; text: string }> {
  const gap = new GapPauses(waitMs, ms => sleep(ms, undefined, signal ? { signal } : {}));
  for (;;) {
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(timeoutMs);
    try {
      const response = await fetch(url, { method: 'POST', ...init, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      return { ok: response.ok, text: await response.text() };
    } catch (error) {
      const refused = gapFailureKind(error) === 'refused';
      if ((refused || (twice && !timeout.aborted)) && await gap.next()) continue;
      throw refused ? error : new MaybeDone(error);
    }
  }
}

/** The calls of an agent's program that wait or are under way. */
export class OpenCalls {
  private readonly byId = new Map<unknown, AbortController>();

  /** A message has come in. The signal of the call that it opens, or null when it is the word that one is given up. */
  heard(message: unknown): AbortSignal | null {
    const { id, method, params } = (message ?? {}) as { id?: unknown; method?: unknown; params?: { requestId?: unknown } };
    if (method === 'notifications/cancelled') { this.byId.get(params?.requestId)?.abort(); return null; }
    const call = new AbortController();
    if (id !== undefined) this.byId.set(id, call);
    return call.signal;
  }

  answered(message: unknown): void { this.byId.delete((message as { id?: unknown } | null)?.id); }

  /** The agent has ended. */
  end(): void { for (const call of this.byId.values()) call.abort(); }
}
