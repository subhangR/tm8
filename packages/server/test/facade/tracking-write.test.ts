/**
 * `tracking.pr.merge` — the guard order IS the contract:
 *
 *   observed-facts refusals (not_open / conflicted / head_unknown / head_moved /
 *   ci_red / ci_running / ci_unknown) BEFORE the credential read, the
 *   credential refusal BEFORE any GitHub call, and the GitHub call pinned to
 *   the commit the person named, else the OBSERVED head — never to nothing.
 *
 *   An agent session gets none of that far: it is refused, and its person asked.
 *
 * Driven through the service with a scripted Db and injected write
 * client/credential store — the wire client's own vocabulary is pinned in
 * test/tracking/github-write.test.ts; this file pins how the handler
 * TRANSLATES it into the contract's error taxonomy.
 */
import { describe, expect, it } from 'vitest';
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

function depsWith(rows: Row[], rpcs: { name: string; args: unknown }[] = []): FacadeDeps {
  return {
    db: {
      async tx(_claims: unknown, fn: (q: unknown) => Promise<unknown>) {
        return fn({
          rpc: async (name: string, args: unknown) => {
            rpcs.push({ name, args });
            return name === 'request_pull_request_merge' ? { requestId: 'att-1', created: true } : {};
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

describe('observed-facts guards, before credential and network', () => {
  it('a missing row is not_found', async () => {
    const service = new W2TrackingWriteService(depsWith([]), { credentials: CRED, writeClient: merging({}) });
    expect((await failure(service.mergePr(ctxFor()))).code).toBe('not_found');
  });

  it.each([['merged'], ['closed'], ['draft']])('state %s refuses as not_open', async (state) => {
    const calls: unknown[] = [];
    const service = new W2TrackingWriteService(depsWith([row({ state })]), { credentials: CRED, writeClient: merging({}, calls) });
    const err = await failure(service.mergePr(ctxFor()));
    expect(err.code).toBe('invariant_violation');
    expect(err.details).toMatchObject({ reason: 'not_open', state });
    expect(calls).toHaveLength(0);
  });

  it('observed conflicts refuse before any network', async () => {
    const calls: unknown[] = [];
    const service = new W2TrackingWriteService(depsWith([row({ mergeable_state: 'dirty' })]), { credentials: CRED, writeClient: merging({}, calls) });
    const err = await failure(service.mergePr(ctxFor()));
    expect(err.details).toMatchObject({ reason: 'conflicted' });
    expect(calls).toHaveLength(0);
  });

  it('observed CI red refuses before any network', async () => {
    const calls: unknown[] = [];
    const service = new W2TrackingWriteService(depsWith([row({ ci_status: 'failing' })]), { credentials: CRED, writeClient: merging({}, calls) });
    const err = await failure(service.mergePr(ctxFor()));
    expect(err.details).toMatchObject({ reason: 'ci_red' });
    expect(calls).toHaveLength(0);
  });

  it('running checks refuse with their own reason, and nothing overrides them', async () => {
    const calls: unknown[] = [];
    const service = new W2TrackingWriteService(depsWith([row({ ci_status: 'pending' })]), { credentials: CRED, writeClient: merging({}, calls) });
    for (const body of [{}, { headSha: HEAD }, { headSha: HEAD, allowUnknownChecks: true }]) {
      const err = await failure(service.mergePr(ctxFor(body)));
      expect(err.code).toBe('invariant_violation');
      expect(err.details).toMatchObject({ reason: 'ci_running' });
      expect(err.message).toContain('Checks are still running on commit 5e0b3aa.');
    }
    expect(calls).toHaveLength(0);
  });

  it('failed checks are not overridden either', async () => {
    const calls: unknown[] = [];
    const service = new W2TrackingWriteService(depsWith([row({ ci_status: 'failing' })]), { credentials: CRED, writeClient: merging({}, calls) });
    // Nor by naming the same commit another way: that is the commit tm8 read.
    for (const headSha of [undefined, HEAD, HEAD.slice(0, 7), HEAD.toUpperCase()]) {
      expect((await failure(service.mergePr(ctxFor({ headSha, allowUnknownChecks: true })))).details).toMatchObject({ reason: 'ci_red' });
    }
    expect(calls).toHaveLength(0);
  });

  it('unknown checks refuse and say what tm8 knows: it never read them, or it read none', async () => {
    const calls: unknown[] = [];
    const never = new W2TrackingWriteService(depsWith([row({ ci_status: null, fetched_at: null })]), { credentials: CRED, writeClient: merging({}, calls) });
    const refused = await failure(never.mergePr(ctxFor()));
    expect(refused.code).toBe('invariant_violation');
    expect(refused.details).toMatchObject({ reason: 'ci_unknown' });
    expect(refused.message).toContain('tm8 has never read the checks of this pull request.');

    const none = new W2TrackingWriteService(depsWith([row({ ci_status: null })]), { credentials: CRED, writeClient: merging({}, calls) });
    const empty = await failure(none.mergePr(ctxFor()));
    expect(empty.details).toMatchObject({ reason: 'ci_unknown' });
    expect(empty.message).toContain('tm8 has no check results for commit 5e0b3aa.');
    expect(calls).toHaveLength(0);
  });

  it('a commit tm8 does not know is refused: a merge always names one', async () => {
    const calls: unknown[] = [];
    const service = new W2TrackingWriteService(
      depsWith([row({ head_sha: null, ci_status: null, mergeable_state: null, fetched_at: null })]),
      { credentials: CRED, writeClient: merging({}, calls) });
    for (const body of [{}, { allowUnknownChecks: true }]) {
      expect((await failure(service.mergePr(ctxFor(body)))).details).toMatchObject({ reason: 'head_unknown' });
    }
    expect(calls).toHaveLength(0);
  });

  it('a commit other than the one tm8 last read is refused before any network: the branch moved', async () => {
    const calls: unknown[] = [];
    const service = new W2TrackingWriteService(depsWith([row()]), { credentials: CRED, writeClient: merging({}, calls) });
    const err = await failure(service.mergePr(ctxFor({ headSha: OTHER })));
    expect(err.code).toBe('conflict');
    expect(err.details).toMatchObject({ reason: 'head_moved' });
    expect(err.message).toContain('c19d7f2');
    expect(err.message).toContain('5e0b3aa');
    expect(calls).toHaveLength(0);
  });

  it('no stored member credential is forbidden with the reason named — never a node-token fallback', async () => {
    const calls: unknown[] = [];
    const service = new W2TrackingWriteService(depsWith([row()]), { credentials: NO_CRED, writeClient: merging({}, calls) });
    const err = await failure(service.mergePr(ctxFor()));
    expect(err.code).toBe('forbidden');
    expect(err.details).toMatchObject({ reason: 'no_github_credential' });
    expect(calls).toHaveLength(0);
  });
});

describe('the merge call and the loop closure', () => {
  it('pins the OBSERVED head when the caller pinned none, and queues the observer refresh', async () => {
    const calls: { expectedHeadSha?: string; token?: string }[] = [];
    const rpcs: { name: string; args: unknown }[] = [];
    const service = new W2TrackingWriteService(depsWith([row()], rpcs), {
      credentials: CRED,
      writeClient: merging({ ok: true, value: { sha: 'mergesha', merged: true, message: 'ok' } }, calls),
    });
    const result = await service.mergePr(ctxFor());
    expect(result).toMatchObject({ entityId: PR_ID, repo: 'octo/widgets', number: 7, merged: true, mergeSha: 'mergesha' });
    expect(calls[0]).toMatchObject({ expectedHeadSha: HEAD, token: 'ghp_t' });
    expect(rpcs[0]).toMatchObject({ name: 'queue_tracking_refresh' });
    expect((rpcs[0]!.args as unknown[])[0]).toEqual([PR_ID]);
    // An agent's request to merge it is answered, also where tm8 cannot read the repository and will never see it merged.
    expect(rpcs.slice(1)).toEqual([{ name: 'settle_pull_request_merge', args: [PR_ID] }]);
  });

  it('a caller-pinned sha wins over the observed head: its checks are unknown, so the person says so', async () => {
    const calls: { expectedHeadSha?: string }[] = [];
    const service = new W2TrackingWriteService(depsWith([row()]), {
      credentials: CRED,
      writeClient: merging({ ok: true, value: { sha: 's', merged: true, message: 'ok' } }, calls),
    });
    await service.mergePr(ctxFor({ headSha: OTHER, allowUnknownChecks: true }));
    expect(calls[0]).toMatchObject({ expectedHeadSha: OTHER });
  });

  it('a person who says so merges with unknown checks, and still names the commit', async () => {
    const calls: { expectedHeadSha?: string }[] = [];
    const client = merging({ ok: true, value: { sha: 's', merged: true, message: 'ok' } }, calls);
    const known = new W2TrackingWriteService(depsWith([row({ ci_status: null })]), { credentials: CRED, writeClient: client });
    await known.mergePr(ctxFor({ allowUnknownChecks: true }));
    // tm8 cannot read the repository at all: the person names the commit they saw on GitHub.
    const unread = new W2TrackingWriteService(depsWith([row({ head_sha: null, ci_status: null, fetched_at: null })]), { credentials: CRED, writeClient: client });
    await unread.mergePr(ctxFor({ headSha: OTHER, allowUnknownChecks: true }));
    expect(calls.map((c) => c.expectedHeadSha)).toEqual([HEAD, OTHER]);
  });

  it('a short commit is the commit it abbreviates', async () => {
    const calls: { expectedHeadSha?: string }[] = [];
    const service = new W2TrackingWriteService(depsWith([row()]), {
      credentials: CRED, writeClient: merging({ ok: true, value: { sha: 's', merged: true, message: 'ok' } }, calls),
    });
    await service.mergePr(ctxFor({ headSha: HEAD.slice(0, 9) }));
    expect(calls[0]).toMatchObject({ expectedHeadSha: HEAD });
  });

  it('when GitHub says the branch moved, tm8 reads the pull request again', async () => {
    const rpcs: { name: string; args: unknown }[] = [];
    const service = new W2TrackingWriteService(depsWith([row()], rpcs), {
      credentials: CRED, writeClient: merging({ ok: false, reason: 'head_moved', detail: 'Head branch was modified.' }),
    });
    expect((await failure(service.mergePr(ctxFor({ headSha: HEAD })))).details).toMatchObject({ reason: 'head_moved' });
    expect(rpcs).toEqual([{ name: 'queue_tracking_refresh', args: [[PR_ID], null, 'mut-1'] }]);
  });

  it.each([
    ['method_blocked', 'invariant_violation', 'forge_blocked'],
    ['head_moved', 'conflict', 'head_moved'],
  ] as const)('forge %s becomes %s', async (reason, code, detailReason) => {
    const service = new W2TrackingWriteService(depsWith([row()]), {
      credentials: CRED,
      writeClient: merging({ ok: false, reason, detail: 'why' }),
    });
    const err = await failure(service.mergePr(ctxFor()));
    expect(err.code).toBe(code);
    expect(err.details ?? { reason: detailReason }).toMatchObject({ reason: detailReason });
  });

  it.each([
    ['unauthorized', 'forbidden'],
    ['rate_limited', 'rate_limited'],
    ['not_found', 'not_found'],
    ['unavailable', 'upstream_unavailable'],
  ] as const)('forge %s becomes %s', async (reason, code) => {
    const service = new W2TrackingWriteService(depsWith([row()]), {
      credentials: CRED,
      writeClient: merging({ ok: false, reason, detail: 'why' }),
    });
    expect((await failure(service.mergePr(ctxFor()))).code).toBe(code);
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

  it('asks about the commit the agent named, which tm8 may not have read yet', async () => {
    const { answer, rpcs } = merge([row()], AGENT, { headSha: OTHER });
    expect((await failure(answer)).message).toContain('octo/widgets#7 at commit c19d7f2');
    expect(rpcs[0]!.args).toEqual([PR_ID, OTHER, 'session-1']);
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
    const { answer, rpcs } = merge([row({ ci_status: 'pending' })], { kind: 'bearer', identityId: 'id_owner', authKind });
    expect((await failure(answer)).details).toMatchObject({ reason: 'ci_running' });
    expect(rpcs).toEqual([]);
  });
});
