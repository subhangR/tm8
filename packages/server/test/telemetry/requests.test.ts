/**
 * How fast tm8 answers, counted a minute at a time: the bars, what they are read back as, and which failure is which.
 */
import { CollabError } from '@tm8/contract';
import { describe, expect, it } from 'vitest';

import { DbPoolExhaustedError } from '../../src/db/client.js';
import { translateDbError } from '../../src/db/errors.js';
import { TOOK_BOUNDS_MS, RequestTotals, outcomeOf, tookAt } from '../../src/telemetry/requests.js';

const MINUTE = 60_000;
const at = (minute: number, second = 0) => Date.UTC(2026, 11, 22, 11, minute, second);

function totals(start = at(0)) {
  let now = start;
  const requests = new RequestTotals(() => now);
  return { requests, move: (to: number) => { now = to; } };
}

describe('request totals', () => {
  it('counts a request in the minute it ended, in the bar of its time, and as what became of it', () => {
    const { requests, move } = totals();
    requests.record(3, 'answered');
    requests.record(5, 'answered');
    requests.record(6, 'refused');
    move(at(0, 59));
    requests.record(12_000, 'database');
    move(at(1));
    requests.record(40, 'timedOut');
    move(at(2));
    const [first, second, ...rest] = requests.take();
    expect(rest).toEqual([]);
    expect(first).toEqual({ at: new Date(at(0)).toISOString(), answered: 4, refused: 1, timed_out: 0, database_failed: 1, other_failed: 0,
      took: [2, 1, ...Array(14).fill(0), 1] });
    expect(second).toMatchObject({ at: new Date(at(1)).toISOString(), answered: 1, timed_out: 1 });
    // One bar for each bound, and one for everything slower.
    expect(first!.took).toHaveLength(TOOK_BOUNDS_MS.length + 1);
  });

  it('keeps the running minute until it is over, and hands a finished one out once', () => {
    const { requests, move } = totals();
    requests.record(1, 'answered');
    move(at(0, 45));
    expect(requests.take()).toEqual([]);
    move(at(1));
    expect(requests.take()).toHaveLength(1);
    expect(requests.take()).toEqual([]);
  });

  it('says a quiet minute was quiet: no row would mean that nobody was counting', () => {
    const { requests, move } = totals();
    move(at(1, 5));
    expect(requests.take()).toEqual([expect.objectContaining({ at: new Date(at(0)).toISOString(), answered: 0 })]);
  });

  it('lets old minutes go when nobody takes them, and never holds more than two', () => {
    const { requests, move } = totals();
    for (let minute = 0; minute < 10; minute += 1) { move(at(minute)); requests.record(1, 'answered'); }
    move(at(10));
    expect(requests.take().map((m) => m.at)).toEqual([new Date(at(8)).toISOString(), new Date(at(9)).toISOString()]);
  });
});

describe('reading a time back from the bars', () => {
  const bars = (...counts: [bar: number, n: number][]) => {
    const took = Array<number>(TOOK_BOUNDS_MS.length + 1).fill(0);
    for (const [bar, n] of counts) took[bar] = n;
    return took;
  };

  it('finds the bar and goes into it as far as the share does', () => {
    // 90 took 20 to 35 ms, 10 took 300 to 500 ms.
    const took = bars([3, 90], [10, 10]);
    expect(tookAt(0.5, took)).toBeCloseTo(20 + 15 * (50 / 90), 5);
    expect(tookAt(0.95, took)).toBeCloseTo(400, 5);
  });

  it('has no answer without requests, and does not guess beyond the last bound', () => {
    expect(tookAt(0.5, bars())).toBeNull();
    expect(tookAt(0.95, bars([16, 1]))).toBe(10_000);
  });
});

describe('which failure is which', () => {
  const pg = (code: string) => translateDbError(Object.assign(new Error('x'), { code }));

  it.each([
    ['an answer', undefined, 'answered'],
    ['not signed in', new CollabError('unauthenticated', 'x'), 'refused'],
    ['not allowed', new CollabError('forbidden', 'x'), 'refused'],
    ['asked too often', new CollabError('rate_limited', 'x'), 'refused'],
    ['not built', new CollabError('not_implemented', 'x'), 'refused'],
    ['a row that is not there, said by the database', pg('P0002'), 'refused'],
    ['a statement that ran out of time', pg('57014'), 'timedOut'],
    ['a read that waited too long for its turn', new CollabError('upstream_unavailable', 'x', { details: { reason: 'read_admission_timeout' } }), 'timedOut'],
    ['a full queue of reads', new CollabError('upstream_unavailable', 'x', { details: { reason: 'read_admission_queue_full' } }), 'timedOut'],
    ['no free connection', new DbPoolExhaustedError(5000, 32, 32, 9), 'database'],
    ['an error only the database knows', pg('XX000'), 'database'],
    ['a database that is not there', Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }), 'database'],
    ['a provider that is away', new CollabError('upstream_unavailable', 'x'), 'other'],
    // Five capital letters, and no SQLSTATE.
    ['a program that went away', Object.assign(new Error('x'), { code: 'EPIPE' }), 'other'],
    ['a file it may not touch', Object.assign(new Error('x'), { code: 'EPERM' }), 'other'],
    ['a file in use', Object.assign(new Error('x'), { code: 'EBUSY' }), 'other'],
    ['a bug', new TypeError('x'), 'other'],
  ])('%s', (_what, error, outcome) => {
    expect(outcomeOf(error)).toBe(outcome);
  });
});

it('starts its minutes on the minute', () => {
  const { requests, move } = totals(at(0, 20));
  move(at(1, 10));
  expect(Date.parse(requests.take()[0]!.at) % MINUTE).toBe(0);
});
