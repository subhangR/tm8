/**
 * A SPAWNED WORK SESSION at /v2/browser-simple.
 *
 * Context. Before this change the route accepted only `agent_runtime` (a live
 * WhatsApp chat turn). A spawned session's credential is minted as `agent` with
 * a `work_session_id` and no chat (`issue_work_session_agent_session`,
 * migration 303), so it was refused — and because the MCP child calls
 * `start` BEFORE Chromium launches, the refusal killed the child and the agent
 * saw 'Connection closed'. Handing the child a host URL and token fixes the
 * first half; this is the second.
 *
 * The rule the route now encodes: an agent browses while its REQUESTER is live,
 * and a requester is either a running chat turn or a running work session.
 * Everything that needs a human in the loop — payment handoff, private no-save
 * entry, restart notices — works by messaging a WhatsApp requester, and a
 * spawned worker has none. Those stay refused rather than being quietly
 * weakened, so #1557's live-requester invariant is extended, not relaxed.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConfiguredSimpleBrowser } from '../../src/browser/configured-simple.js';
import { BrowserSimpleService, type BrowserJobBinding } from '../../src/browser/simple-service.js';
import type { Db } from '../../src/db/types.js';
import type { RequestIdentity } from '../../src/http/types.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const close of cleanups.splice(0)) await close(); });

const WORK_SESSION = '01a24d2f-aef4-799e-b6ef-0886488aaa65';
const JOB = '6f1b0f52-6d2f-4f0e-9a6a-9b3f5a2c1d44';

/** A spawned worker's credential: agent kind, a work session, no chat. */
const workSession = {
  kind: 'bearer', authKind: 'agent', identityId: 'owner-identity',
  sessionId: 'auth-session', workSessionId: WORK_SESSION, sessionSpaceId: 'space-1',
} as unknown as RequestIdentity;

/** The chat path's credential, unchanged by this work. */
const chatRuntime = {
  kind: 'bearer', authKind: 'agent_runtime', identityId: 'owner-identity',
  sessionId: 'auth-session', runtimeChatId: '01a24501-8f67-7f05-bae1-5816484ba749',
  sessionSpaceId: 'space-1',
} as unknown as RequestIdentity;

/** `live` flips mid-test to stand for the session exiting under a running browser. */
async function setup(identity: RequestIdentity, state = { live: true }) {
  const dir = mkdtempSync(join(tmpdir(), 'spawned-browser-binding-'));
  const queries: string[] = [];
  const db = {
    async query(_claims: unknown, sql: string) {
      queries.push(sql);
      if (sql.includes('work_sessions')) return state.live ? [{ spaceId: 'space-1', ok: true }] : [];
      return []; // no chat turn in these fixtures
    },
    async rpc() { throw new Error('no rpc expected'); },
    async tx() { throw new Error('no tx expected'); },
    async end() { /* nothing to close */ },
  } as unknown as Db;
  const { service, route } = createConfiguredSimpleBrowser({
    db, dataDir: dir, resolveIdentity: async () => identity,
    captureOrigin: 'https://capture.example.com',
  });
  const server = createServer((req, res) => {
    void route(req, res).then(handled => { if (!handled) { res.statusCode = 404; res.end(); } });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  cleanups.push(async () => {
    service.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    rmSync(dir, { recursive: true, force: true });
  });
  const call = async (operation: string, extra: Record<string, unknown> = {}) => {
    const response = await fetch(`${base}/v2/browser-simple`, {
      method: 'POST',
      headers: { authorization: 'Bearer session-token', 'content-type': 'application/json' },
      body: JSON.stringify({ operation, jobId: JOB, ...extra }),
    });
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  };
  return { call, queries, state };
}

describe('a spawned work session browsing with no requester chat', () => {
  it('starts, authorizes and finishes while its session is live', async () => {
    const { call } = await setup(workSession);
    expect(await call('start')).toEqual({ status: 200, body: { ok: true } });
    expect(await call('authorize')).toEqual({ status: 200, body: { ok: true } });
    expect(await call('finish')).toEqual({ status: 200, body: { ok: true } });
  });

  it('loses the browser the moment its session is no longer running', async () => {
    const state = { live: true };
    const { call } = await setup(workSession, state);
    expect((await call('start')).status).toBe(200);
    state.live = false; // the work session exited under the running child
    // The resolver finds no live session, so there is no binding to authorize
    // against and every operation is refused outright — including a new `start`.
    // The running child's next navigation fails and it stops.
    for (const operation of ['authorize', 'start']) {
      const { status, body } = await call(operation);
      expect(status, operation).toBe(403);
      expect(body.error, operation).toBe('Browser requester, input or session unavailable');
    }
    // `finish` is deliberately exempt, exactly as it is for a chat whose turn has
    // ended: teardown has to work after the requester is gone, or the journal keeps
    // a job nobody can ever release. It proves session ownership, not liveness.
    expect(await call('finish')).toEqual({ status: 200, body: { ok: true } });
  });

  it('is refused every capability that needs a human in the loop', async () => {
    const { call } = await setup(workSession);
    expect((await call('start')).status).toBe(200);
    for (const [operation, extra] of [
      ['payment-open', { checkout: { url: 'https://merchant.example.com/c' } }],
      ['payment-release', { id: 'x', checkout: {} }],
      ['payment-receipt', { id: 'x', checkout: {} }],
      ['input-open', { origin: 'https://merchant.example.com', purpose: 'private-field' }],
      ['input-take', { id: 'x' }],
      ['input-complete', { id: 'x' }],
    ] as const) {
      const { status, body } = await call(operation, extra);
      expect(status, operation).toBe(403);
      expect(String(body.error), operation).toContain('spawned session');
    }
  });

  it('still refuses an agent credential that carries no work session', async () => {
    const { call, queries } = await setup({ ...workSession, workSessionId: undefined } as RequestIdentity);
    expect((await call('start')).status).toBe(403);
    expect(queries).toEqual([]);
  });

  it('refuses a read-scoped credential before resolving anything', async () => {
    const { call, queries } = await setup({ ...workSession, apiScope: 'read' } as RequestIdentity);
    expect(await call('start')).toEqual({ status: 403, body: { error: 'Runtime required' } });
    expect(queries).toEqual([]);
  });

  it('leaves the chat path resolving against a requester turn, as before', async () => {
    const { call, queries } = await setup(chatRuntime);
    expect((await call('start')).status).toBe(403); // the fixture has no running turn
    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain('chat_turns');
    expect(queries[0]).toContain("t.state='running'");
  });
});

describe('one browser per requester, when the requester is a session', () => {
  const binding = (jobId: string, workSessionId: string): BrowserJobBinding =>
    ({ jobId, spaceId: 'space-1', ownerId: 'owner-identity', workSessionId });

  async function service() {
    const dir = mkdtempSync(join(tmpdir(), 'spawned-browser-scope-'));
    const notices: string[] = [];
    const instance = new BrowserSimpleService({
      file: join(dir, 'jobs.json'), authorize: async () => true,
      notice: async (_b, text) => { notices.push(text); },
    });
    cleanups.push(async () => { instance.close(); rmSync(dir, { recursive: true, force: true }); });
    return { instance, notices };
  }

  it('does not let one spawned session evict another one\'s browser', async () => {
    // Every session-scoped binding has `chatId === undefined`. Keying exclusivity
    // on the chat alone would make them all collide.
    const { instance } = await service();
    const a = binding('11111111-1111-4111-8111-111111111111', 'session-a');
    const b = binding('22222222-2222-4222-8222-222222222222', 'session-b');
    await instance.start(a);
    await instance.start(b);
    expect(await instance.allowed(a)).toBe(true);
    expect(await instance.allowed(b)).toBe(true);
  });

  it('still replaces a second browser child within the same session', async () => {
    const { instance } = await service();
    const first = binding('11111111-1111-4111-8111-111111111111', 'session-a');
    const second = binding('33333333-3333-4333-8333-333333333333', 'session-a');
    await instance.start(first);
    await instance.start(second);
    expect(await instance.allowed(first)).toBe(false);
    expect(await instance.allowed(second)).toBe(true);
  });

  it('does not queue a restart notice it has no way to deliver', async () => {
    // `recover` retries an undelivered notice forever, by design, so a quiet chat
    // still gets told. A session-scoped job has no chat, so it must not enter that loop.
    const { instance, notices } = await service();
    const job = binding('11111111-1111-4111-8111-111111111111', 'session-a');
    await instance.start(job);
    // A later boot sees the journal as interrupted; the notice has nowhere to go.
    const reread = new BrowserSimpleService({
      file: (instance as unknown as { d: { file: string } }).d.file,
      authorize: async () => true,
      notice: async (_b, text) => { notices.push(text); throw new Error('no bridge'); },
    });
    cleanups.push(async () => { reread.close(); });
    await reread.recover();
    await reread.recover();
    expect(notices).toEqual([]);
  });
});

/**
 * An agent in a session host lives on while tm8 restarts, and its browser with it. The next tm8 finds the job in its
 * journal. A chat's browser ends with tm8, as the chat does: see simple-service.test.ts.
 */
describe('a session\'s browser that has outlived a restart of tm8', () => {
  const job: BrowserJobBinding = { jobId: '11111111-1111-4111-8111-111111111111', spaceId: 'space-1', ownerId: 'owner-identity', workSessionId: 'session-a' };

  /** tm8 before the restart, with one browser at work, and a way to restart it. */
  async function restarting() {
    const dir = mkdtempSync(join(tmpdir(), 'spawned-browser-restart-'));
    const live = { value: true };
    let service: BrowserSimpleService | undefined;
    const boot = async () => {
      service?.close();
      service = new BrowserSimpleService({ file: join(dir, 'jobs.json'), authorize: async () => live.value, notice: async () => { throw new Error('nobody to tell'); } });
      await service.recover();
      return service;
    };
    cleanups.push(async () => { service?.close(); rmSync(dir, { recursive: true, force: true }); });
    await (await boot()).start(job);
    return { boot, live };
  }

  it('goes on, while its session lives and no longer', async () => {
    const { boot, live } = await restarting();
    for (let n = 0; n < 2; n += 1) expect(await (await boot()).allowed(job)).toBe(true);
    const tm8 = await boot();
    expect(await tm8.allowed({ ...job, workSessionId: 'session-b' })).toBe(false);
    live.value = false;
    expect(await tm8.allowed(job)).toBe(false);
  });

  it('is started once, also when tm8 restarted before it could answer', async () => {
    const { boot } = await restarting();
    const tm8 = await boot();
    await tm8.start(job);
    expect(await tm8.allowed(job)).toBe(true);
  });

  it('makes room for the next one of its session, whoever has resumed that', async () => {
    const { boot } = await restarting();
    const next = { ...job, jobId: '22222222-2222-4222-8222-222222222222', ownerId: 'somebody-else' };
    const tm8 = await boot();
    await tm8.start(next);
    expect([await tm8.allowed(job), await tm8.allowed(next)]).toEqual([false, true]);
    expect(await (await boot()).allowed(job)).toBe(false);
  });

  it('is over once it was closed', async () => {
    const { boot } = await restarting();
    const tm8 = await boot();
    await tm8.finish(job);
    expect(await tm8.allowed(job)).toBe(false);
    expect(await (await boot()).allowed(job)).toBe(false);
  });

  /** The real route over a journal on disk, with a stand-in for the stored logins. `asked`: who asked the session for something last. */
  async function withLogins() {
    const dir = mkdtempSync(join(tmpdir(), 'spawned-browser-signed-in-'));
    const asked = { by: 'launcher' }, journal = join(dir, 'browser-simple', 'jobs.json');
    let stop = async (): Promise<void> => {}, base = '';
    const boot = async () => {
      await stop();
      const { service, route } = createConfiguredSimpleBrowser({
        db: { query: async () => [{ ok: true, spaceId: 'space-1' }] } as unknown as Db, dataDir: dir, resolveIdentity: async () => workSession,
        logins: { mayContinue: async () => asked.by !== 'outsider', open: async () => ({ useId: 'use', username: 'me', password: 'a-password', hasCodeKey: false }) } as never,
      });
      const server = createServer((req, res) => { void route(req, res); });
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
      base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      stop = async () => { service.close(); await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }); };
    };
    cleanups.push(async () => { await stop(); rmSync(dir, { recursive: true, force: true }); });
    await boot();
    const ask = async (operation: string, extra: object = {}) => {
      const response = await fetch(`${base}/v2/browser-simple`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ operation, jobId: job.jobId, ...extra }) });
      return response.json() as Promise<Record<string, any>>;
    };
    return { boot, asked, journal, ask, goesOn: async () => (await ask('authorize')).ok, login: () => ask('login-open', { id: 'login-1', site: 'https://account.shop.com' }) };
  }

  it.each([['was given a login', true], ['was given none', false]])('ends when an outsider asks its session for something, if it %s, also after a restart', async (_, given) => {
    const tm8 = await withLogins();
    await tm8.ask('start');
    if (given) expect((await tm8.login()).login.password).toBe('a-password');
    for (const when of ['before', 'after', 'after another']) {
      tm8.asked.by = 'outsider';
      expect(await tm8.goesOn(), when).toBe(!given);
      tm8.asked.by = 'launcher';
      expect(await tm8.goesOn(), when).toBe(true);
      await tm8.boot();
    }
  });

  it('may have been given a login when the journal is from before that was noted', async () => {
    const tm8 = await withLogins();
    await tm8.ask('start');
    writeFileSync(tm8.journal, readFileSync(tm8.journal, 'utf8').replace(',"signedIn":false', ''));
    await tm8.boot();
    tm8.asked.by = 'outsider';
    expect(await tm8.goesOn()).toBe(false);
  });

  it('is given no login that could not be noted', async () => {
    const tm8 = await withLogins();
    await tm8.ask('start');
    rmSync(join(tm8.journal, '..'), { recursive: true });
    expect(JSON.stringify(await tm8.login())).not.toContain('a-password');
  });
});
