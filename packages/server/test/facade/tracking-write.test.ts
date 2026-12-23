/**
 * `tracking.pr.merge` — the guard order IS the contract:
 *
 *   observed-facts refusals (not_open / conflicted / head_unknown) BEFORE the
 *   credential read, the credential refusal BEFORE any GitHub call, GitHub's
 *   own verdict on that very commit (ci_red / ci_running / ci_unknown) BEFORE
 *   the merge, and the merge pinned to the commit the person named, else the
 *   OBSERVED head — never to nothing.
 *
 *   An agent session gets none of that far: it is refused, and its person asked.
 *
 * Driven through the service with a scripted Db and injected write
 * client/credential store — the wire client's own vocabulary is pinned in
 * test/tracking/github-write.test.ts; this file pins how the handler
 * TRANSLATES it into the contract's error taxonomy.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CollabError } from '@tm8/contract';
import { registerW2EntitiesCommandsTrackingHandlers } from '../../src/facade/handlers/w2/entities-commands-tracking.js';
import { HandlerRegistry } from '../../src/facade/registry.js';
import { W2TrackingWriteService } from '../../src/facade/services/w2/tracking-write.js';
import type { FacadeDeps } from '../../src/facade/deps.js';
import type { RequestContext } from '../../src/http/types.js';
import { admitLinkInvoke } from '../../src/identity/link-bearer.js';

const PR_ID = '019f0000-0000-7000-8000-00000000aaaa';
const HEAD = '5e0b3aa1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7';
const OTHER = 'c19d7f2b3a4c5d6e7f8091a2b3c4d5e6f7a8b9c0';

interface Row {
  entity_id: string; repo: string; number: number; state: string;
  head_sha: string | null; ci_status: string | null; mergeable_state: string | null; fetched_at: string | null;
}

function row(over: Partial<Row> = {}): Row {
  return {
    entity_id: PR_ID, repo: 'octo/widgets', number: 7, state: 'open',
    head_sha: HEAD, ci_status: 'passing', mergeable_state: 'clean', fetched_at: '2026-12-22T10:00:00Z',
    ...over,
  };
}

/** What the database answers about the commit its request names (474): the head it last read, else the one asked about. */
function depsWith(rows: Row[], rpcs: { name: string; args: unknown }[] = [], failing: string[] = []): FacadeDeps {
  return {
    db: {
      async tx(_claims: unknown, fn: (q: unknown) => Promise<unknown>) {
        return fn({
          rpc: async (name: string, args: unknown[]) => {
            rpcs.push({ name, args });
            if (failing.includes(name)) throw new Error(`${name} is down`);
            return name === 'request_pull_request_merge'
              ? { requestId: 'att-1', created: true, commit: rows[0]!.head_sha ?? args[1] } : {};
          },
        });
      },
      async rpc() { return {}; },
      async query() { return rows as never; },
      async close() {},
    } as never,
    config: {} as never,
    owner: async () => ({ identityId: 'id_owner', accountId: 'acc_owner' }) as never,
  };
}

function ctxFor(body: Record<string, unknown> = {}): RequestContext {
  return {
    params: { id: PR_ID },
    body: { clientMutationId: 'mut-1', ...body },
    query: new URLSearchParams(),
    headers: {},
    identity: { kind: 'loopback' },
  } as never;
}

const CRED = { resolve: async () => ({ provider: 'github', login: 'alice', token: 'ghp_t' }) } as never;
const NO_CRED = { resolve: async () => null } as never;
/** GitHub says the checks of whatever commit it is asked about passed. */
const PASSED = async () => 'passing' as const;
const MERGED = { ok: true, value: { sha: 'mergesha', merged: true, message: 'ok' } };

function merging(outcome: unknown, calls: unknown[] = []) {
  return {
    mergePullRequest: async (request: unknown) => {
      calls.push(request);
      return outcome as never;
    },
  } as never;
}

async function failure(p: Promise<unknown>): Promise<CollabError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof CollabError) return e;
    throw e;
  }
  throw new Error('expected a CollabError refusal');
}

type Verdict = 'passing' | 'failing' | 'pending' | null;

/** The door over one stored row, with GitHub's verdict and its answer to the merge scripted. */
function door(over: Partial<Row> = {}, github: { checks?: Verdict; merge?: unknown; credentials?: never; failing?: string[] } = {}) {
  const merges: { expectedHeadSha: string; token: string }[] = [];
  const asked: [token: string, repo: string, commit: string][] = [];
  const rpcs: { name: string; args: unknown }[] = [];
  const service = new W2TrackingWriteService(depsWith([row(over)], rpcs, github.failing), {
    credentials: github.credentials ?? CRED,
    readChecks: async (...question) => { asked.push(question); return github.checks === undefined ? 'passing' : github.checks; },
    writeClient: merging(github.merge ?? MERGED, merges),
  });
  return { merge: (body: Record<string, unknown> = {}) => service.mergePr(ctxFor(body)), merges, asked, rpcs };
}

describe('observed-facts guards, before credential and network', () => {
  it('a missing row is not_found', async () => {
    const service = new W2TrackingWriteService(depsWith([]), { credentials: CRED, readChecks: PASSED, writeClient: merging({}) });
    expect((await failure(service.mergePr(ctxFor()))).code).toBe('not_found');
  });

  it.each([['merged'], ['closed'], ['draft']])('state %s refuses as not_open', async (state) => {
    const { merge, merges, asked } = door({ state });
    const err = await failure(merge());
    expect(err.code).toBe('invariant_violation');
    expect(err.details).toMatchObject({ reason: 'not_open', state });
    expect([asked, merges]).toEqual([[], []]);
  });

  it('observed conflicts refuse before any network', async () => {
    const { merge, merges, asked } = door({ mergeable_state: 'dirty' });
    expect((await failure(merge())).details).toMatchObject({ reason: 'conflicted' });
    expect([asked, merges]).toEqual([[], []]);
  });

  it('a commit tm8 does not know is refused: a merge always names one', async () => {
    const { merge, merges, asked } = door({ head_sha: null, ci_status: null, mergeable_state: null, fetched_at: null });
    for (const body of [{}, { allowUnknownChecks: true }]) {
      expect((await failure(merge(body))).details).toMatchObject({ reason: 'head_unknown' });
    }
    expect([asked, merges]).toEqual([[], []]);
  });

  it.each([
    ['the head is not known', { head_sha: null, ci_status: null, fetched_at: null }],
    ['it is not the commit tm8 last read', {}],
  ])('a short commit never goes to GitHub when %s: all 40 characters are asked for', async (_when, over) => {
    const { merge, merges, asked } = door(over);
    for (const body of [{ headSha: OTHER.slice(0, 9) }, { headSha: OTHER.slice(0, 39), allowUnknownChecks: true }]) {
      const err = await failure(merge(body));
      expect(err.details).toMatchObject({ reason: 'head_unknown' });
      expect(err.message).toContain('all 40 characters');
    }
    expect([asked, merges]).toEqual([[], []]);
  });

  it('no stored member credential is forbidden with the reason named — never a node-token fallback', async () => {
    const { merge, merges, asked } = door({}, { credentials: NO_CRED });
    const err = await failure(merge());
    expect(err.code).toBe('forbidden');
    expect(err.details).toMatchObject({ reason: 'no_github_credential' });
    expect([asked, merges]).toEqual([[], []]);
  });
});

describe('the checks are the ones GitHub has for that commit now', () => {
  it.each([['tm8 last read', {}, HEAD], ['the person names', { headSha: OTHER }, OTHER]])(
    'asks with the login of the person who merges, about the commit %s', async (_which, body, commit) => {
      const { merge, merges, asked } = door();
      await merge(body);
      expect(asked).toEqual([['ghp_t', 'octo/widgets', commit]]);
      expect(merges).toMatchObject([{ token: 'ghp_t', expectedHeadSha: commit }]);
    });

  it.each<[Verdict, string, string]>([
    ['failing', 'ci_red', 'Checks failed on commit 5e0b3aa.'],
    ['pending', 'ci_running', 'Checks are still running on commit 5e0b3aa.'],
  ])('%s refuses although tm8 last read that they passed, and nothing overrides it', async (checks, reason, text) => {
    const { merge, merges } = door({ ci_status: 'passing' }, { checks });
    // Nor does naming the same commit another way.
    for (const headSha of [undefined, HEAD, HEAD.slice(0, 7), HEAD.toUpperCase()]) {
      for (const allowUnknownChecks of [undefined, true]) {
        const err = await failure(merge({ headSha, allowUnknownChecks }));
        expect(err.code).toBe('invariant_violation');
        expect(err.details).toMatchObject({ reason });
        expect(err.message).toContain(text);
      }
    }
    expect(merges).toEqual([]);
  });

  it('not known, although tm8 last read that they passed: refused until the person says so in the same call', async () => {
    const { merge, merges } = door({ ci_status: 'passing' }, { checks: null });
    const err = await failure(merge());
    expect(err.code).toBe('invariant_violation');
    expect(err.details).toMatchObject({ reason: 'ci_unknown' });
    expect(err.message).toContain('tm8 has no check results for commit 5e0b3aa.');
    expect(merges).toEqual([]);

    await merge({ allowUnknownChecks: true });
    expect(merges).toMatchObject([{ expectedHeadSha: HEAD }]);
  });

  it.each(['failing', 'pending', null])('passed on GitHub is passed, also where tm8 last read %s', async (ci_status) => {
    const { merge, merges } = door({ ci_status });
    await merge();
    expect(merges).toHaveLength(1);
  });

  it('a repository tm8 cannot read: the person\'s login can, so a commit whose checks passed needs no word about them', async () => {
    const { merge, merges } = door({ head_sha: null, ci_status: null, mergeable_state: null, fetched_at: null });
    await merge({ headSha: OTHER });
    expect(merges).toMatchObject([{ expectedHeadSha: OTHER }]);
  });

  it.each([['failing', 'ci_red'], ['pending', 'ci_running']])(
    'when GitHub gives no answer, %s checks tm8 read of that commit still stand: a word about unknown ones does not lift them',
    async (ci_status, reason) => {
      const { merge, merges } = door({ ci_status }, { checks: null });
      expect((await failure(merge({ allowUnknownChecks: true }))).details).toMatchObject({ reason });
      // They were about that commit, not about another.
      await merge({ headSha: OTHER, allowUnknownChecks: true });
      expect(merges).toMatchObject([{ expectedHeadSha: OTHER }]);
    });
});

describe('the merge call and the loop closure', () => {
  it('pins the OBSERVED head when the caller pinned none, and writes down what GitHub answered', async () => {
    const { merge, merges, rpcs } = door();
    expect(await merge()).toMatchObject({ entityId: PR_ID, repo: 'octo/widgets', number: 7, merged: true, mergeSha: 'mergesha' });
    expect(merges).toMatchObject([{ expectedHeadSha: HEAD, token: 'ghp_t' }]);
    // Also where tm8 cannot read the repository and would never see it merged; then the observer reads the rest.
    expect(rpcs).toEqual([
      { name: 'record_pull_request_merge', args: [PR_ID, HEAD, 'mergesha'] },
      { name: 'queue_tracking_refresh', args: [[PR_ID], null, 'mut-1'] },
    ]);
  });

  it('a short commit is the commit it abbreviates', async () => {
    const { merge, merges } = door();
    await merge({ headSha: HEAD.slice(0, 9) });
    expect(merges).toMatchObject([{ expectedHeadSha: HEAD }]);
  });

  it.each(['record_pull_request_merge', 'queue_tracking_refresh'])(
    'once GitHub merged it, a failing %s is logged and the answer stays merged', async (down) => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { merge } = door({}, { failing: [down] });
      expect(await merge()).toMatchObject({ merged: true, mergeSha: 'mergesha' });
      expect(String(log.mock.calls[0])).toMatch(new RegExp(`octo/widgets#7.*mergesha.*${down} is down`));
      log.mockRestore();
    });

  it('when GitHub says the branch moved, tm8 reads the pull request again', async () => {
    const { merge, rpcs } = door({}, { merge: { ok: false, reason: 'head_moved', detail: 'Head branch was modified.' } });
    expect((await failure(merge({ headSha: HEAD }))).details).toMatchObject({ reason: 'head_moved' });
    expect(rpcs).toEqual([{ name: 'queue_tracking_refresh', args: [[PR_ID], null, 'mut-1'] }]);
  });

  it.each([
    ['method_blocked', 'invariant_violation', 'forge_blocked'],
    ['head_moved', 'conflict', 'head_moved'],
  ] as const)('forge %s becomes %s', async (reason, code, detailReason) => {
    const err = await failure(door({}, { merge: { ok: false, reason, detail: 'why' } }).merge());
    expect(err.code).toBe(code);
    expect(err.details).toMatchObject({ reason: detailReason });
  });

  it.each([
    ['unauthorized', 'forbidden'],
    ['rate_limited', 'rate_limited'],
    ['not_found', 'not_found'],
    ['unavailable', 'upstream_unavailable'],
  ] as const)('forge %s becomes %s', async (reason, code) => {
    expect((await failure(door({}, { merge: { ok: false, reason, detail: 'why' } }).merge())).code).toBe(code);
  });
});

describe('a call that app and command line do not give up on', () => {
  /** Both stop waiting then (DEFAULT_REQUEST_TIMEOUT_MS, DEFAULT_TIMEOUT_MS), and what landed since reads as failed. */
  const THEY_GIVE_UP_AFTER = 15_000;
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  /** GitHub takes every question and answers none. `asked` says what it was asked and when. */
  function silent(rows: Row[]) {
    vi.useFakeTimers();
    const start = Date.now();
    // Node keeps the time of these limits itself, where the test's clock does not reach.
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      const limit = new AbortController();
      setTimeout(() => limit.abort(new DOMException('no answer in time', 'TimeoutError')), ms);
      return limit.signal;
    });
    const asked: [what: string, at: number][] = [];
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => new Promise((_answer, giveUp) => {
      asked.push([new URL(url).pathname.split('/').at(-1)!, Date.now() - start]);
      init.signal!.addEventListener('abort', () => giveUp(init.signal!.reason));
    }));
    const rpcs: { name: string; args: unknown }[] = [];
    // The real clients, as in production.
    return { service: new W2TrackingWriteService(depsWith(rows, rpcs), { credentials: CRED }), asked, rpcs, now: () => Date.now() - start };
  }

  it('the reads run side by side under one limit, and no answer by then is not known', async () => {
    const { service, asked, now } = silent([row()]);
    const refused = failure(service.mergePr(ctxFor())).then((error) => ({ error, at: now() }));
    await vi.advanceTimersByTimeAsync(THEY_GIVE_UP_AFTER);
    const { error, at } = await Promise.race([refused, Promise.resolve({ error: null, at: Infinity })]);
    expect(error?.details).toMatchObject({ reason: 'ci_unknown' });
    expect(at).toBe(6_000);
    expect(asked.sort()).toEqual([['check-runs', 0], ['check-suites', 0], ['status', 0]]);
  });

  it('with the merge after them it still answers in time, and does not call a merge failed that may have landed', async () => {
    const { service, asked, rpcs, now } = silent([row()]);
    const unsure = failure(service.mergePr(ctxFor({ allowUnknownChecks: true }))).then((error) => ({ error, at: now() }));
    await vi.advanceTimersByTimeAsync(THEY_GIVE_UP_AFTER);
    const { error, at } = await Promise.race([unsure, Promise.resolve({ error: null, at: Infinity })]);
    expect(asked.at(-1)).toEqual(['merge', 6_000]);
    // A second is left for the way there and back.
    expect(at).toBeLessThanOrEqual(THEY_GIVE_UP_AFTER - 1_000);
    expect(error?.code).toBe('upstream_unavailable');
    expect(error?.message).toContain('may have gone through');
    // And tm8 looks itself.
    expect(rpcs.map((r) => r.name)).toEqual(['queue_tracking_refresh']);
  });
});

describe('only a person merges', () => {
  const AGENT = { kind: 'bearer', identityId: 'id_owner', actorId: 'mate-1', workSessionId: 'session-1', authKind: 'agent' };

  function merge(rows: Row[], identity: Record<string, unknown>, body: Record<string, unknown> = {}) {
    const rpcs: { name: string; args: unknown }[] = [];
    const registry = new HandlerRegistry();
    registerW2EntitiesCommandsTrackingHandlers(registry, { ...depsWith(rows, rpcs), config: { dataDir: '/nonexistent' } as never });
    const ctx = { ...ctxFor(body), identity } as unknown as RequestContext;
    // As `spaceLinks.invoke` does for a caller that comes through a link.
    if (identity.authKind === 'link') admitLinkInvoke(ctx, 'tracking.pr.merge');
    return { answer: Promise.resolve(registry.get('tracking.pr.merge')!(ctx)), rpcs };
  }

  it.each([
    ['an agent session', AGENT, 'session-1'],
    ['a chat', { ...AGENT, workSessionId: undefined, runtimeChatId: 'chat-1', authKind: 'agent_runtime' }, 'chat-1'],
    ['an agent of another space, through a link', { kind: 'bearer', identityId: 'id_owner', authKind: 'link' }, null],
    ['a session whose kind is not known', { ...AGENT, authKind: undefined }, 'session-1'],
  ])('%s is refused with a clear reason, and its person is asked', async (_who, identity, session) => {
    const { answer, rpcs } = merge([row()], identity);
    const err = await failure(answer);
    expect(err.code).toBe('forbidden');
    expect(err.details).toMatchObject({ reason: 'approval_required', operation: 'tracking.pr.merge', requestId: 'att-1' });
    expect(err.message).toContain('Only a person merges');
    expect(err.message).toContain('octo/widgets#7 at commit 5e0b3aa');
    expect(rpcs).toEqual([{ name: 'request_pull_request_merge', args: [PR_ID, HEAD, session] }]);
  });

  it('checks that still run or are unknown are for the person to see, so the person is asked', async () => {
    for (const over of [{ ci_status: 'pending' }, { ci_status: null }, { head_sha: null, ci_status: null, fetched_at: null }]) {
      const { answer, rpcs } = merge([row(over)], AGENT);
      expect((await failure(answer)).details).toMatchObject({ reason: 'approval_required' });
      expect(rpcs).toHaveLength(1);
    }
  });

  it('a commit tm8 has not read yet: the agent hears which one its person is asked about, and that this follows', async () => {
    const { answer, rpcs } = merge([row()], AGENT, { headSha: OTHER });
    const { message } = await failure(answer);
    expect(message).toContain('octo/widgets#7 at commit 5e0b3aa');
    expect(message).toContain('tm8 has not read commit c19d7f2 yet');
    expect(rpcs[0]!.args).toEqual([PR_ID, OTHER, 'session-1']);

    // Where tm8 has read no commit at all, the one the agent names is the one.
    const unread = await failure(merge([row({ head_sha: null, ci_status: null, fetched_at: null })], AGENT, { headSha: OTHER }).answer);
    expect(unread.message).toContain('octo/widgets#7 at commit c19d7f2');
    expect(unread.message).not.toContain('has not read');
  });

  it.each([
    ['not_open', { state: 'merged' }], ['conflicted', { mergeable_state: 'dirty' }], ['ci_red', { ci_status: 'failing' }],
  ])('%s: no person could merge it, so the agent gets that reason and nobody is asked', async (reason, over) => {
    const { answer, rpcs } = merge([row(over)], AGENT);
    expect((await failure(answer)).details).toMatchObject({ reason });
    expect(rpcs).toEqual([]);
  });

  it('a pull request the session cannot see is not found', async () => {
    const { answer, rpcs } = merge([], AGENT);
    expect((await failure(answer)).code).toBe('not_found');
    expect(rpcs).toEqual([]);
  });

  it.each(['browser', 'cli'])('a %s session is a person: it reaches the merge itself', async (authKind) => {
    const { answer, rpcs } = merge([row({ state: 'draft' })], { kind: 'bearer', identityId: 'id_owner', authKind });
    expect((await failure(answer)).details).toMatchObject({ reason: 'not_open' });
    expect(rpcs).toEqual([]);
  });
});
