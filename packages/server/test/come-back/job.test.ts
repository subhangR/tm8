/**
 * The job that brings sessions back after a restart (480): who it starts, as whom, when it holds back, and what it
 * writes down. The database's half, who may come back at all, is in db/session-comebacks.pg.test.ts.
 */
import { SpawnError, type ResumeRequest } from '@tm8/execution';
import { CollabError } from '@tm8/contract';
import { describe, expect, it, vi } from 'vitest';

import { createComeBackJob, noRoomOn } from '../../src/come-back/job.js';
import type { DbClaims } from '../../src/db/types.js';
import type { MachineReading } from '../../src/telemetry/machine.js';

const ID = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
const SPACE = ID(9);
const ENDED = '2026-12-23T10:00:00.123456+00:00';
const GB = 1024 ** 3;
const calm = { cores: 8, load: 2, memoryUsed: 10 * GB, memoryTotal: 32 * GB, diskUsed: 80 * GB, diskTotal: 154 * GB } as MachineReading;
const next = (n: number, over: object = {}) =>
  ({ sessionId: ID(n), endedAt: ENDED, spaceId: SPACE, identityId: 'mia', viaLinkId: null, wasWorking: true, ...over });

/** One tick over what the database says is next, with a resume that does as told. The machine is read in this order, and then stays as it was last. */
function setUp(waiting: object[], resume: (request: ResumeRequest) => Promise<unknown> = async () => ({}), ...machine: MachineReading[]) {
  const wrote: unknown[][] = [];
  const readings = machine.length > 0 ? [...machine] : [calm];
  const resumed: { claims: DbClaims; request: ResumeRequest }[] = [];
  const rpc = vi.fn(async (_claims: DbClaims, fn: string, args: unknown[]) => {
    if (fn === 'next_session_comebacks') return waiting;
    wrote.push([fn, ...args]);
    return args[3] === true ? 'waiting' : 'not_back';
  });
  /** Null: it answers, or there is none. */
  const host = { away: null as string | null };
  const job = createComeBackJob({
    db: { rpc } as never, nodeId: 'node', machine: { read: async () => (readings.length > 1 ? readings.shift()! : readings[0]!) },
    resume: async (claims, request) => { resumed.push({ claims: claims as DbClaims, request }); return resume(request); },
    away: () => host.away,
  });
  const stopping = new AbortController();
  const tick = () => job.run({ name: job.name, firedAt: new Date(), logger: { info() {}, warn() {}, error() {}, debug() {} } as never, signal: stopping.signal });
  return { job, tick, wrote, resumed, rpc, stopping, host };
}
const said = (wrote: unknown[][]) => wrote.map(([fn, id, , why, passing]) => ({ fn, id, why, passing }));

describe('bringing sessions back', () => {
  it('resumes each for the person it worked for, in its own Space, and says to go on to those that were at work', async () => {
    const { tick, resumed, wrote, rpc } = setUp([next(1), next(2, { identityId: 'olu', viaLinkId: ID(7), wasWorking: false })]);
    expect(await tick()).toMatchObject({ affected: 2 });
    expect(rpc.mock.calls[0]).toEqual([{ backgroundJob: 'execution.come-back', requestId: 'come-back' }, 'next_session_comebacks', ['node', 3]]);
    // No kind of login, so no person's; no server admin; and no more than the one Space.
    expect(resumed.map((r) => r.claims)).toEqual([
      { identityId: 'mia', nodeAdmin: false, sessionSpaceId: SPACE, requestId: `come-back:${ID(1)}` },
      { identityId: 'olu', nodeAdmin: false, sessionSpaceId: SPACE, viaLinkId: ID(7), requestId: `come-back:${ID(2)}` }]);
    const by = resumed[0]!.request.comeBack!.by;
    expect(resumed.map((r) => r.request)).toEqual([
      { sessionId: ID(1), comeBack: { endedAt: ENDED, by, goOn: true } }, { sessionId: ID(2), comeBack: { endedAt: ENDED, by, goOn: false } }]);
    expect(wrote.map((w) => w.slice(1))).toEqual([[ID(1), ENDED, null, false, by], [ID(2), ENDED, null, false, by]]);
  });

  it('writes down why one did not come back, in words for a person, and goes on with the others', async () => {
    const { tick, wrote } = setUp([next(1), next(2)], async ({ sessionId }) => {
      if (sessionId === ID(1)) throw new SpawnError(`the worktree for session ${ID(1)} is gone`, 'not_found');
      return {};
    });
    expect(await tick()).toMatchObject({ affected: 1, detail: { back: 1, notBack: 1 } });
    expect(said(wrote)).toEqual(expect.arrayContaining([
      { fn: 'settle_session_comeback', id: ID(1), why: 'The worktree for this session is gone.', passing: false },
      { fn: 'settle_session_comeback', id: ID(2), why: null, passing: false }]));
  });

  it('leaves alone what somebody else took', async () => {
    const { tick, wrote } = setUp([next(1)], async () => {
      throw new CollabError('invariant_violation', 'this session does not wait to come back any more', { details: { reason: 'not_waiting' } });
    });
    await tick();
    expect(wrote).toEqual([]);
  });
});

describe('holding back', () => {
  it.each<[string, Partial<MachineReading>, string | null]>([
    ['calm', {}, null],
    ['load at the number of cores', { load: 8 }, null],
    ['more work than cores', { load: 9.34 }, 'This server is busy: the load is 9.3 on 8 cores.'],
    ['nine tenths of the memory', { memoryUsed: 29 * GB }, 'This server is short of memory: 91% is in use.'],
    ['a load nobody can read', { load: null }, null],
    ['a twentieth of the disk', { diskUsed: 146 * GB }, null],
    ['less than a twentieth of the disk', { diskUsed: 150.2 * GB }, 'This server is short of disk space: 3.8 GB of 154 GB is free.'],
    ['less than 3 GB on a small disk', { diskUsed: 17.5 * GB, diskTotal: 20 * GB }, 'This server is short of disk space: 2.5 GB of 20 GB is free.'],
    ['a disk nobody can read', { diskUsed: null, diskTotal: null }, null],
  ])('%s', (_name, over, why) => expect(noRoomOn({ ...calm, ...over })).toBe(why));

  it('starts nobody on a server without room, and says what they wait for', async () => {
    const { tick, resumed, wrote } = setUp([next(1)], undefined, { ...calm, load: 12 });
    expect(await tick()).toMatchObject({ skipped: true });
    expect(resumed).toEqual([]);
    expect(wrote).toEqual([['hold_session_comebacks', 'node', 'This server is busy: the load is 12.0 on 8 cores.']]);
  });

  it('looks for room again before each one: the one before it has taken some', async () => {
    const { tick, resumed, wrote } = setUp([next(1), next(2), next(3)], undefined, calm, { ...calm, memoryUsed: 30 * GB });
    expect(await tick()).toMatchObject({ affected: 1, detail: { back: 1, notBack: 0 } });
    expect(resumed.map((r) => r.request.sessionId)).toEqual([ID(1)]);
    expect(wrote.at(-1)).toEqual(['hold_session_comebacks', 'node', 'This server is short of memory: 94% is in use.']);
  });

  it('begins them one after the other, so that two never take the last place', async () => {
    let begun = 0, atOnce = 0;
    const { tick, resumed } = setUp([next(1), next(2), next(3)], async () => {
      atOnce = Math.max(atOnce, begun += 1);
      await new Promise((done) => { setTimeout(done, 5); });
      begun -= 1;
    });
    await tick();
    expect([resumed.length, atOnce]).toEqual([3, 1]);
  });

  const AWAY = 'tm8 cannot reach the program that runs the agents.';
  it('starts nobody while a host does not answer, and does not even ask for the list: that would give up who has waited for long', async () => {
    const { tick, host, resumed, wrote, rpc } = setUp([next(1)]);
    host.away = AWAY;
    expect(await tick()).toEqual({ skipped: true, reason: AWAY });
    expect(resumed).toEqual([]);
    expect(rpc.mock.calls.map(([, fn]) => fn)).toEqual(['hold_session_comebacks']);
    expect(wrote).toEqual([['hold_session_comebacks', 'node', AWAY]]);
    host.away = null;
    expect(await tick()).toMatchObject({ affected: 1 });
  });

  it('stops where it is when the host goes away in the middle', async () => {
    const { tick, host, resumed, wrote } = setUp([next(1), next(2)], async () => { host.away = AWAY; });
    expect(await tick()).toMatchObject({ affected: 1, detail: { back: 1, notBack: 0 } });
    expect(resumed.map((r) => r.request.sessionId)).toEqual([ID(1)]);
    expect(wrote.at(-1)).toEqual(['hold_session_comebacks', 'node', AWAY]);
  });

  it.each<[string, Error, string, unknown[]]>([
    ['a place', new CollabError('limit_exceeded', 'session concurrency cap reached'), 'All places for sessions on this server are taken.', []],
    ['the sandbox it had', new SpawnError('It ran in a sandbox, and this server cannot give it one now', 'conflict', { reason: 'no_sandbox' }),
      'It ran in a sandbox, and this server cannot give it one now.', []],
    // The database is told, because this one may have begun: then it is on the list once more (490).
    ['the host', new SpawnError(AWAY, 'internal', { reason: 'host_away' }), AWAY, [true]],
  ])('waits for %s however long it takes', async (_name, refusal, why, more) => {
    const { tick, wrote } = setUp([next(1)], async () => { throw refusal; });
    for (let n = 0; n < 8; n += 1) await tick();
    expect(said(wrote)).toEqual(Array.from({ length: 8 }, () => ({ fn: 'settle_session_comeback', id: ID(1), why, passing: true })));
    expect(wrote.map((w) => w.slice(6))).toEqual(Array.from({ length: 8 }, () => more));
  });

  it('counts one that was back when its host went as neither: the end of the host is on the list by itself', async () => {
    const { tick, rpc } = setUp([], async () => { throw new SpawnError(AWAY, 'internal', { reason: 'host_away' }); });
    rpc.mockImplementation(async (_claims, fn) => (fn === 'next_session_comebacks' ? [next(1)] : 'back'));
    expect(await tick()).toMatchObject({ affected: 0, detail: { back: 0, notBack: 0 } });
  });

  it('tries again when something passing went wrong, five times', async () => {
    const { tick, wrote } = setUp([next(1)], async () => { throw new CollabError('upstream_unavailable', 'database busy'); });
    for (let n = 0; n < 5; n += 1) await tick();
    expect(said(wrote).map((w) => w.passing)).toEqual([true, true, true, true, false]);
    expect(said(wrote).at(-1)!.why).toBe('Database busy.');
  });

  it('begins nobody and writes nothing once tm8 is asked to stop: the next start closes what was begun', async () => {
    const { tick, resumed, wrote, stopping } = setUp([next(1), next(2)], async () => {
      stopping.abort();
      throw new Error('illegal work_session transition failed -> running');
    });
    await tick();
    expect(wrote).toEqual([]);
    expect(resumed).toHaveLength(1);
    await tick();
    expect(resumed).toHaveLength(1);
  });

  it('writes nothing about one that was not begun because tm8 goes down: it still waits for the next start', async () => {
    const { tick, wrote } = setUp([next(1)], async () => { throw new SpawnError('tm8 is going down', 'conflict', { reason: 'going_down' }); });
    expect(await tick()).toMatchObject({ affected: 0, detail: { notBack: 0 } });
    expect(wrote).toEqual([]);
  });
});
