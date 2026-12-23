/**
 * Spec D1 §4.1/§4.2 (migration 301) at the handler layer: what the HTTP doors
 * ask of the database, in which order, for each stored outcome.
 *
 *   execution.terminate on an OPEN session: `stop` (or no outcome) runs
 *     stop_work_session first, `complete` runs complete_work_session first and
 *     closes the process as exited_clean.
 *   execution.terminate on a COMPLETED session only closes the process.
 *   execution.complete calls complete_work_session, then closes a live agent
 *     process (task 01a14b35) unless `closeProcess: false` or it still has
 *     live launched sessions; the session's OWN call closes after the reply.
 *
 * The SQL rules themselves are proven in test/db/session-outcome-301.pg.test.ts.
 */
import { tmpdir } from 'node:os';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { getOperation, type OperationName } from '@tm8/contract';
import { SpawnService } from '@tm8/execution';
import {
  createBridgeWorkerPort, createLoopExecutorPort, DbGraphPort, registerExecutionHandlers, SELF_CLOSE_DELAY_MS,
} from '../../src/facade/execution-handlers.js';
import { HandlerRegistry } from '../../src/facade/registry.js';
import type { LoopbackOwner } from '../../src/identity/loopback.js';
import type { Db, DbClaims, Querier } from '../../src/db/types.js';
import type { ServerConfig } from '../../src/http/config.js';
import type { RequestContext } from '../../src/http/types.js';

const SESSION = '11111111-1111-4111-8111-111111111111';
const OWNER: LoopbackOwner = {
  identityId: 'd1-owner',
  accountId: '77777777-7777-4777-8777-777777777777',
  username: 'owner',
  isNodeAdmin: true,
  isOwner: true,
};

interface Row { outcome: string; status: string; kind?: string; launchedLive?: boolean }

/** Answers the session's stored outcome/status; records every RPC with its args. */
class ScriptedDb implements Db {
  readonly rpcs: Array<{ fn: string; args: readonly unknown[] }> = [];
  /** RPCs that raise, as the DB does on a refusal (e.g. the claim check). */
  readonly refuse = new Map<string, Error>();
  constructor(private readonly row: Row) {}
  private record(fn: string, args: readonly unknown[]): void {
    this.rpcs.push({ fn, args });
    const refusal = this.refuse.get(fn.replace(/^public\./, ''));
    if (refusal) throw refusal;
  }

  private querier(): Querier {
    return {
      query: async <R>(sql: string) => this.answer(sql) as R[],
      rpc: async <T>(fn: string, args: readonly unknown[] = []) => {
        this.record(fn, args);
        return {} as T;
      },
    };
  }
  private answer(sql: string): unknown[] {
    if (/select ws\.outcome/.test(sql)) return [{ outcome: this.row.outcome }];
    if (/select ws\.status, ws\.session_kind/.test(sql)) {
      return [{ status: this.row.status, session_kind: this.row.kind ?? 'agent', launched_live: this.row.launchedLive ?? false }];
    }
    if (/select ws\.status/.test(sql)) return [{ status: this.row.status }];
    return [];
  }
  async tx<T>(_claims: DbClaims, fn: (q: Querier) => Promise<T>): Promise<T> {
    return fn(this.querier());
  }
  async rpc<T = unknown>(_claims: DbClaims, fn: string, args: readonly unknown[] = []): Promise<T> {
    this.record(fn, args);
    return { outcome: { outcome: 'completed' } } as T;
  }
  async query<R = Record<string, unknown>>(_claims: DbClaims, sql: string): Promise<R[]> {
    return this.answer(sql) as R[];
  }
  async end(): Promise<void> {}
}

class Pty {
  kills = 0;
  constructor(private readonly live: boolean) {}
  hasSession(): boolean {
    return this.live;
  }
  kill(): string {
    this.kills += 1;
    return this.live ? 'killed' : 'not_found';
  }
}

function harness(row: Row, live = true) {
  const registry = new HandlerRegistry();
  const db = new ScriptedDb(row);
  const pty = new Pty(live);
  registerExecutionHandlers(registry, {
    db,
    pty: pty as never,
    config: { host: '127.0.0.1', port: 4610 } as unknown as ServerConfig,
    owner: async () => OWNER,
  });
  return { registry, db, pty };
}

function ctx(
  op: 'execution.terminate' | 'execution.complete',
  body: Record<string, unknown>,
  identity: RequestContext['identity'] = { kind: 'auto-owner', identityId: OWNER.identityId } as never,
): RequestContext {
  const opName = op as OperationName;
  return {
    op: getOperation(opName)!,
    opName,
    params: { id: SESSION },
    query: new URLSearchParams(),
    body: { clientMutationId: 'cmid-d1', ...body },
    requestId: 'req-d1',
    identity,
    headers: {},
    method: 'POST',
    path: `/v2/entities/${SESSION}/commands/x`,
  };
}

async function call(
  h: ReturnType<typeof harness>,
  op: 'execution.terminate' | 'execution.complete',
  body: Record<string, unknown>,
  identity?: RequestContext['identity'],
) {
  const handler = h.registry.get(op as OperationName)!;
  return handler(ctx(op, body, identity));
}

const fns = (h: ReturnType<typeof harness>) => h.db.rpcs.map((r) => r.fn.replace(/^public\./, ''));
const transitionOf = (h: ReturnType<typeof harness>) =>
  h.db.rpcs.find((r) => /work_session_transition/.test(r.fn))?.args;

describe('execution.terminate — the work is the caller’s choice while it is open (§4.2)', () => {
  it('an open session without an outcome is stopped: stop_work_session BEFORE the kill', async () => {
    const h = harness({ outcome: 'open', status: 'running' });
    await call(h, 'execution.terminate', {});
    expect(fns(h)[0]).toBe('stop_work_session');
    expect(h.db.rpcs[0]!.args.slice(0, 2)).toEqual([SESSION, null]);
    expect(h.pty.kills).toBe(1);
    expect(transitionOf(h)).toContain('stopped_by_operator');
  });

  it('S6: outcome stop runs stop_work_session BEFORE the kill', async () => {
    const h = harness({ outcome: 'open', status: 'running' });
    await call(h, 'execution.terminate', { outcome: 'stop', note: 'Not needed' });
    expect(fns(h)[0]).toBe('stop_work_session');
    expect(h.db.rpcs[0]!.args.slice(0, 2)).toEqual([SESSION, 'Not needed']);
    expect(h.pty.kills).toBe(1);
    expect(transitionOf(h)).toContain('stopped_by_operator');
  });

  it('outcome complete runs complete_work_session first and records the close as exited_clean', async () => {
    const h = harness({ outcome: 'open', status: 'running' });
    await call(h, 'execution.terminate', { outcome: 'complete', receiptMessageId: '33333333-3333-4333-8333-333333333333' });
    expect(fns(h)[0]).toBe('complete_work_session');
    expect(h.db.rpcs[0]!.args[1]).toBe('33333333-3333-4333-8333-333333333333');
    expect(transitionOf(h)).toContain('exited_clean');
  });

  it('S7: "Mark complete & close" with an open claim is refused by the claim check, and nothing is killed', async () => {
    const h = harness({ outcome: 'open', status: 'running' });
    h.db.refuse.set(
      'complete_work_session',
      Object.assign(new Error('session has open claims: claims_open'), { code: 'P0001' }),
    );
    await expect(
      call(h, 'execution.terminate', { outcome: 'complete', receiptMessageId: '33333333-3333-4333-8333-333333333333' }),
    ).rejects.toBeTruthy();
    expect(fns(h)).toEqual(['complete_work_session']);
    expect(h.pty.kills).toBe(0);
    expect(transitionOf(h)).toBeUndefined();
  });

  it('an open session whose process has ended, by itself or with the server, only gets the word about its work', async () => {
    // Writing an ending over the one it has was refused (`failed -> exited`), so the person read an error for a stop that was made.
    for (const status of ['failed', 'exited']) {
      const stopped = harness({ outcome: 'open', status }, false);
      await call(stopped, 'execution.terminate', { outcome: 'stop' });
      expect(fns(stopped), status).toEqual(['stop_work_session']);
      const done = harness({ outcome: 'open', status }, false);
      await call(done, 'execution.terminate', { outcome: 'complete', receiptMessageId: '33333333-3333-4333-8333-333333333333' });
      expect(fns(done), status).toEqual(['complete_work_session']);
    }
  });

  it('one that was stopped or completed before, and has ended, is left as it is', async () => {
    for (const outcome of ['stopped', 'completed']) {
      const h = harness({ outcome, status: 'failed' }, false);
      // The answer is the session as it stands, and this database has none to show.
      await expect(call(h, 'execution.terminate', {})).rejects.toThrow(`no such entity: ${SESSION}`);
      expect(fns(h), outcome).toEqual([]);
    }
  });

  it('S2: on a completed session it only closes the process (exited_clean), no outcome write', async () => {
    const h = harness({ outcome: 'completed', status: 'running' });
    await call(h, 'execution.terminate', {});
    expect(fns(h)).not.toContain('complete_work_session');
    expect(fns(h)).not.toContain('stop_work_session');
    expect(transitionOf(h)).toContain('exited_clean');
  });

  it('S25: on a stopped session it retries the kill without another outcome write', async () => {
    const h = harness({ outcome: 'stopped', status: 'running' });
    await call(h, 'execution.terminate', {});
    expect(fns(h)).not.toContain('stop_work_session');
    expect(h.pty.kills).toBe(1);
  });

  it('markLost records failed / lost, and is refused while the process is live', async () => {
    const gone = harness({ outcome: 'open', status: 'running' }, false);
    await call(gone, 'execution.terminate', { markLost: true });
    expect(transitionOf(gone)).toEqual(expect.arrayContaining(['failed', 'lost']));
    const here = harness({ outcome: 'open', status: 'running' }, true);
    await expect(call(here, 'execution.terminate', { markLost: true })).rejects.toBeTruthy();
  });
});

describe('a loop and a chat group stop a session as a person does', () => {
  const claims: DbClaims = { identityId: 'mia', nodeAdmin: false, requestId: 'stop' };
  const spawner = (h: ReturnType<typeof harness>) => new SpawnService({
    graph: new DbGraphPort(h.db), pty: h.pty as never, baseUrl: 'http://127.0.0.1:1', dataDir: tmpdir(), nodeId: 'here', env: {} });
  const ways: [string, (h: ReturnType<typeof harness>) => Promise<void>][] = [
    ['a loop', (h) => createLoopExecutorPort({ db: h.db, pty: h.pty as never, spawnService: spawner(h), resolveOwner: async () => OWNER })
      .stopSession(claims, SESSION, { reason: 'replaced', endedReason: 'It gave way.', clientMutationId: null })],
    ['a chat group', (h) => createBridgeWorkerPort({ db: h.db, spawnService: spawner(h) })
      .stopWorker(claims, SESSION, { reason: 'It gave way.', clientMutationId: 'stop' })],
  ];

  it.each(ways)('%s: its work first, then its process, with the reason', async (_name, stop) => {
    const h = harness({ outcome: 'open', status: 'running' });
    await stop(h);
    expect(fns(h)[0]).toBe('stop_work_session');
    expect(h.db.rpcs[0]!.args.slice(0, 2)).toEqual([SESSION, 'It gave way.']);
    expect(h.pty.kills).toBe(1);
    expect(transitionOf(h)).toEqual(expect.arrayContaining(['stopped_by_operator', 'It gave way.']));
  });

  it.each(ways)('%s: one that only waits to come back gets the word about its work, and no second ending', async (_name, stop) => {
    // `failed -> exited` was refused, so a loop that replaces its last run left out the new one.
    const waiting = harness({ outcome: 'open', status: 'failed' }, false);
    await stop(waiting);
    expect(fns(waiting)).toEqual(['stop_work_session']);
    const again = harness({ outcome: 'stopped', status: 'failed' }, false);
    await stop(again);
    expect(fns(again)).toEqual([]);
  });
});

describe('execution.complete (§4.1)', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('closes a live agent process at once, as exited_clean (task 01a14b35)', async () => {
    const h = harness({ outcome: 'open', status: 'running' });
    await call(h, 'execution.complete', {});
    expect(fns(h)[0]).toBe('complete_work_session');
    expect(h.pty.kills).toBe(1);
    expect(transitionOf(h)).toContain('exited_clean');
  });

  it('S1: closeProcess false calls complete_work_session and leaves the process running', async () => {
    const h = harness({ outcome: 'open', status: 'running' });
    await call(h, 'execution.complete', { closeProcess: false });
    expect(fns(h)).toEqual(['complete_work_session']);
    expect(h.pty.kills).toBe(0);
  });

  it('a session with live launched sessions stays open; closeProcess true closes it anyway', async () => {
    const kept = harness({ outcome: 'open', status: 'idle', launchedLive: true });
    await call(kept, 'execution.complete', {});
    expect(kept.pty.kills).toBe(0);
    const forced = harness({ outcome: 'open', status: 'idle', launchedLive: true });
    await call(forced, 'execution.complete', { closeProcess: true });
    expect(forced.pty.kills).toBe(1);
    expect(transitionOf(forced)).toContain('exited_clean');
  });

  it('a non-agent session (a tool run) is only closed when asked', async () => {
    const h = harness({ outcome: 'open', status: 'running', kind: 'tool' });
    await call(h, 'execution.complete', {});
    expect(h.pty.kills).toBe(0);
  });

  it('the session completing ITSELF gets its reply first, then its process closes', async () => {
    vi.useFakeTimers();
    const h = harness({ outcome: 'completed', status: 'running' });
    const self = { kind: 'bearer', identityId: 'agent-identity', workSessionId: SESSION } as never;
    await call(h, 'execution.complete', {}, self);
    expect(h.pty.kills).toBe(0);
    await vi.advanceTimersByTimeAsync(SELF_CLOSE_DELAY_MS);
    await vi.waitFor(() => expect(transitionOf(h)).toContain('exited_clean'));
    expect(h.pty.kills).toBe(1);
  });

  it('a self-close finds the session reopened and leaves it running', async () => {
    vi.useFakeTimers();
    const h = harness({ outcome: 'open', status: 'running' });
    const self = { kind: 'bearer', identityId: 'agent-identity', workSessionId: SESSION } as never;
    await call(h, 'execution.complete', {}, self);
    await vi.advanceTimersByTimeAsync(SELF_CLOSE_DELAY_MS);
    expect(h.pty.kills).toBe(0);
  });

  it('closeProcess closes a live process as exited_clean', async () => {
    const h = harness({ outcome: 'open', status: 'running' });
    await call(h, 'execution.complete', { closeProcess: true });
    expect(fns(h)[0]).toBe('complete_work_session');
    expect(transitionOf(h)).toContain('exited_clean');
  });

  it('an already-ended process writes nothing more', async () => {
    const h = harness({ outcome: 'open', status: 'exited' }, false);
    await call(h, 'execution.complete', { closeProcess: true });
    expect(fns(h)).toEqual(['complete_work_session']);
    const plain = harness({ outcome: 'open', status: 'exited' }, false);
    await call(plain, 'execution.complete', {});
    expect(fns(plain)).toEqual(['complete_work_session']);
  });
});
