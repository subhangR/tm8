/**
 * How many requests, how fast, and how many failed, added up for each minute.
 *
 * Counting one request is a few additions on numbers in memory. It cannot fail, and nothing waits for it.
 */
import { ERROR_STATUS, isCollabError } from '@tm8/contract';

/** The upper end of each bar, in milliseconds. A last bar takes everything slower. `telemetry_requests.took` holds one count for each. */
export const TOOK_BOUNDS_MS = [5, 10, 20, 35, 50, 75, 100, 150, 200, 300, 500, 750, 1_000, 2_000, 5_000, 10_000] as const;

const MINUTE_MS = 60_000;
/** A finished minute waits for the next tick. Two are enough: older ones are dropped, never piled up. */
const MINUTES_KEPT = 2;

/** `refused`: tm8 said no to the caller. The rest failed for a reason of its own. */
export type RequestOutcome = 'answered' | 'refused' | 'timedOut' | 'database' | 'other';

/** One minute, with the columns of `telemetry_requests`. `answered` counts every request, the failed ones too. */
export interface MinuteTotals {
  readonly at: string;
  answered: number;
  refused: number;
  timed_out: number;
  database_failed: number;
  other_failed: number;
  readonly took: number[];
}

const COLUMN = {
  refused: 'refused', timedOut: 'timed_out', database: 'database_failed', other: 'other_failed',
} as const satisfies Record<Exclude<RequestOutcome, 'answered'>, keyof MinuteTotals>;

export class RequestTotals {
  private minute: number;
  private open: MinuteTotals;
  private finished: MinuteTotals[] = [];

  constructor(private readonly now: () => number = () => Date.now()) {
    this.minute = Math.floor(now() / MINUTE_MS);
    this.open = emptyMinute(this.minute);
  }

  record(tookMs: number, outcome: RequestOutcome): void {
    this.turn();
    this.open.answered += 1;
    if (outcome !== 'answered') this.open[COLUMN[outcome]] += 1;
    const bar = TOOK_BOUNDS_MS.findIndex((bound) => tookMs <= bound);
    this.open.took[bar < 0 ? TOOK_BOUNDS_MS.length : bar]! += 1;
  }

  /** The minutes that are over, oldest first. They are handed out once. */
  take(): MinuteTotals[] {
    this.turn();
    const finished = this.finished;
    this.finished = [];
    return finished;
  }

  private turn(): void {
    const minute = Math.floor(this.now() / MINUTE_MS);
    if (minute === this.minute) return;
    this.finished = [...this.finished, this.open].slice(-MINUTES_KEPT);
    this.minute = minute;
    this.open = emptyMinute(minute);
  }
}

function emptyMinute(minute: number): MinuteTotals {
  return {
    at: new Date(minute * MINUTE_MS).toISOString(), answered: 0, refused: 0, timed_out: 0, database_failed: 0, other_failed: 0,
    took: Array<number>(TOOK_BOUNDS_MS.length + 1).fill(0),
  };
}

/** What became of a request, from what its handler threw. */
export function outcomeOf(error: unknown): RequestOutcome {
  if (error === undefined) return 'answered';
  if (!isCollabError(error)) return isDatabaseCode((error as { code?: unknown } | null)?.code) ? 'database' : 'other';
  if (ERROR_STATUS[error.code] < 500 || error.code === 'not_implemented') return 'refused';
  const reason = String(error.details?.['reason'] ?? '');
  const sqlstate = error.details?.['sqlstate'];
  // 57014: Postgres ended a statement that ran past its limit.
  if (sqlstate === '57014' || reason.startsWith('read_admission_')) return 'timedOut';
  return sqlstate !== undefined || reason === 'db_pool_exhausted' ? 'database' : 'other';
}

/**
 * An SQLSTATE, or a connection to the database that was refused or lost before there was one (db/client.ts `checkout`).
 * No SQLSTATE begins with E, and the system's own errors do: EPIPE, EPERM and EBUSY have five letters too.
 */
function isDatabaseCode(code: unknown): boolean {
  return typeof code === 'string' && (/^[0-9A-DF-Z][0-9A-Z]{4}$/.test(code) || /^(ECONN|ETIMEDOUT)/.test(code));
}

/**
 * The time that `share` of the requests stayed under, read back from the bars: exact to the width of the bar it falls in.
 * Null without requests. In the last bar, which has no end, it is where that bar begins.
 */
export function tookAt(share: number, took: readonly number[]): number | null {
  let left = share * took.reduce((sum, n) => sum + n, 0);
  if (left === 0) return null;
  for (const [bar, n] of took.entries()) {
    if (n > 0 && left <= n) {
      const from = TOOK_BOUNDS_MS[bar - 1] ?? 0;
      return from + ((TOOK_BOUNDS_MS[bar] ?? from) - from) * (left / n);
    }
    left -= n;
  }
  return TOOK_BOUNDS_MS.at(-1)!;
}
