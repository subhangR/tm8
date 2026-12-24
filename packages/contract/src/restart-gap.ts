/**
 * WHILE tm8 RESTARTS, AN AGENT'S CALL WAITS. A deploy stops tm8, migrates and starts it again, and its port answers last
 * of all. Failing the agent's turn on the first refusal turns a restart that the agent survives into a failed tool call.
 * Three programs beside an agent wait like this: the `tm8` command (packages/cli/src/client.ts), and the connectors and
 * the browser tool (packages/mcp/src/patient.ts).
 */

/**
 * How long, unless TM8_RETRY_WINDOW_MS says otherwise (0: not at all). A deploy with a slow database change fits in, and
 * it is less than the 300 seconds after which Codex gives up on a tool. A person at a terminal does not wait.
 */
export const AGENT_GAP_RETRY_MS = 240_000;

const FIRST_PAUSE_MS = 250;
const LONGEST_PAUSE_MS = 5_000;

/**
 * How a failed `fetch` failed, for the restart-gap retry.
 *
 * `refused` — the TCP connect was refused, so no byte of the request reached
 * any node. This is what a restart looks like from loopback: the port is
 * closed from the moment the old process exits until `server.listen()`, which
 * runs last in boot.
 *
 * `ambiguous` — any other transport failure (reset, socket closed, EPIPE…):
 * the node may have read and committed the request before the socket dropped.
 *
 * undici reports both as `TypeError('fetch failed')` with the errno on
 * `cause.code`; a dual-stack connect nests them in an AggregateError that
 * carries the same code.
 */
export function gapFailureKind(err: unknown): 'refused' | 'ambiguous' {
  const cause = (err as { cause?: unknown } | null)?.cause;
  return (cause as { code?: unknown } | null)?.code === 'ECONNREFUSED' ? 'refused' : 'ambiguous';
}

/** The pauses between the attempts of one call: each twice as long as the one before, up to five seconds. */
export class GapPauses {
  /** How many attempts there were after the first. */
  retries = 0;
  private pauseMs = FIRST_PAUSE_MS;
  private readonly endsAt: number;

  constructor(windowMs: number, private readonly sleep: (ms: number) => Promise<unknown>) {
    this.endsAt = Date.now() + windowMs;
  }

  /** Sleeps and returns true when another attempt fits in the window. */
  async next(announce?: (retry: number, pauseMs: number) => void): Promise<boolean> {
    if (Date.now() + this.pauseMs > this.endsAt) return false;
    this.retries += 1;
    announce?.(this.retries, this.pauseMs);
    await this.sleep(this.pauseMs);
    this.pauseMs = Math.min(this.pauseMs * 2, LONGEST_PAUSE_MS);
    return true;
  }
}
