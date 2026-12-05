import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { actorOf } from '../../packages/vault/src/core-types.js';
import { markUnknownOperations } from '../../packages/vault/src/actions/handlers.js';
import { hashIntent, originParams, requestApproval } from '../../packages/vault/src/actions/common.js';
import { pgHarness, type PgHarness } from '../../packages/vault/test/store/pg-harness.js';
import { otherCaller, scopeOf, testCaller } from '../../packages/vault/test/support/kit.js';
import { apiInput, apiKey, approve, fillInput, harness, invoke, login, NEW_ORIGIN, ORIGIN, share } from '../../packages/vault/test/actions/fixtures.js';

const opened: PgHarness[] = [];
afterEach(async () => { for (const h of opened.splice(0)) await h.dispose(); });
async function setup() {
  const db = await pgHarness(); opened.push(db);
  const h = harness({ clock: db.clock });
  const context = h.broker.context.bind(h.broker);
  // Reuse fixture auth/driver seams; every state transition goes through real PostgreSQL.
  h.broker.store = db.store as never;
  h.broker.context = async (...args) => ({ ...await context(...args), store: db.store });
  return { ...h, db };
}
async function pending(h: Awaited<ReturnType<typeof setup>>, itemId: string) {
  // Seed a valid approval before audit append so A2-02 does not mask the other probes.
  const ctx = await h.broker.context('vault.fill');
  const result = await h.db.store.transaction(scopeOf(testCaller), async (tx) => {
    const item = await tx.items.get(itemId);
    return requestApproval(tx, ctx, item!, 'new_origin', originParams(ctx, itemId, NEW_ORIGIN));
  });
  await approve(h.broker, result.approval.id);
  return result.approval.id;
}

describe('A2 independent approval execution probes on PostgreSQL', () => {
  it('PG API per-use approval binds the request, consumes once and replays without another execution', async () => {
    const h = await setup(), item = await apiKey(h.broker), input = apiInput();
    await share(h.broker, item.id, otherCaller, { origins: null, hosts: null, requireApprovalPerUse: true });
    const pending = await invoke(h.broker, 'vault.callApi', { itemId: item.id }, input, { caller: otherCaller });
    if (pending.data.state !== 'approval_required') throw new Error('A2 expected API per-use approval');
    await approve(h.broker, pending.data.approvalId);
    const use = { ...input, operationId: randomUUID() };
    const done = await invoke(h.broker, 'vault.callApi', { itemId: item.id }, use, { caller: otherCaller });
    expect(done.data.state).toBe('done');
    const replayed = await invoke(h.broker, 'vault.callApi', { itemId: item.id }, use, { caller: otherCaller });
    // The operation ledger retains outcome metadata, withholding API bodies on replay.
    expect(replayed.data).toMatchObject({ state: 'done', operationId: use.operationId, itemId: item.id,
      response: { status: 200, body: { kind: 'withheld', reason: 'replayed' } } });
    expect((await invoke(h.broker, 'vault.callApi', { itemId: item.id }, { ...use, operationId: randomUUID() }, { caller: otherCaller })).data.state).toBe('approval_required');
    expect(h.execute).toHaveBeenCalledTimes(1);
  });
  it('A2-02 unregistered origin creates an approval on the real PG store', async () => {
    const h = await setup(), item = await login(h.broker);
    const result = await invoke(h.broker, 'vault.fill', { itemId: item.id }, fillInput({ origin: NEW_ORIGIN }));
    expect(result.data.state).toBe('approval_required');
    expect(h.fill).not.toHaveBeenCalled();
  });
  it('two concurrent consumes execute once; executed operation replays original outcome, new operation needs approval', async () => {
    const h = await setup(), item = await login(h.broker);
    const id = await pending(h, item.id);
    const first = fillInput({ origin: NEW_ORIGIN }), second = fillInput({ origin: NEW_ORIGIN });
    const outcomes = await Promise.all([first, second].map((input) => invoke(h.broker, 'vault.fill', { itemId: item.id }, input)));
    expect(outcomes.map((r) => r.data.state).sort()).toEqual(['approval_required', 'done']);
    const index = outcomes.findIndex((r) => r.data.state === 'done');
    expect((await invoke(h.broker, 'vault.fill', { itemId: item.id }, [first, second][index]!)).data).toEqual(outcomes[index]!.data);
    expect(h.fill).toHaveBeenCalledTimes(1);
    const row = await h.db.store.transaction(scopeOf(testCaller), (tx) => tx.approvals.get(id));
    expect(row).toMatchObject({ state: 'consumed', consumedByOperationId: [first, second][index]!.operationId });
    expect((await h.db.store.transaction(scopeOf(testCaller), (tx) => tx.items.get(item.id)))!.origins).toEqual([ORIGIN]);
  });

  it('execution rechecks bound_params against the saved intent hash after approval', async () => {
    const h = await setup(), item = await login(h.broker), id = await pending(h, item.id);
    await h.db.admin.query("update vault.approvals set bound_params=jsonb_set(bound_params,'{origin}',to_jsonb($2::text)) where id=$1", [id, 'https://different.example.test']);
    await expect(invoke(h.broker, 'vault.fill', { itemId: item.id }, fillInput({ origin: NEW_ORIGIN }))).rejects.toMatchObject({ reason: 'approval_hash_mismatch' });
    expect(h.fill).not.toHaveBeenCalled();
  });

  it('a corrupted intent_hash cannot authorize execution', async () => {
    const h = await setup(), item = await login(h.broker), id = await pending(h, item.id);
    await h.db.admin.query("update vault.approvals set intent_hash=repeat('0',64) where id=$1", [id]);
    expect((await invoke(h.broker, 'vault.fill', { itemId: item.id }, fillInput({ origin: NEW_ORIGIN }))).data.state).toBe('approval_required');
    expect(h.fill).not.toHaveBeenCalled();
  });

  it('another member, item or origin cannot borrow the approval', async () => {
    const h = await setup(), first = await login(h.broker), second = await login(h.broker);
    await pending(h, first.id); await share(h.broker, first.id, otherCaller);
    const probes = [
      invoke(h.broker, 'vault.fill', { itemId: second.id }, fillInput({ origin: NEW_ORIGIN })),
      invoke(h.broker, 'vault.fill', { itemId: first.id }, fillInput({ origin: 'https://different.example.test' })),
      invoke(h.broker, 'vault.fill', { itemId: first.id }, fillInput({ origin: NEW_ORIGIN }), { caller: otherCaller }),
    ];
    for (const result of await Promise.all(probes)) expect(result.data.state).toBe('approval_required');
    expect(h.fill).not.toHaveBeenCalled();
  });

  it('expired approval refuses; standing approval registers the origin; grant revocation stops the next operation', async () => {
    const h = await setup(), item = await login(h.broker);
    await pending(h, item.id); h.broker.clock.advanceSeconds(16*60);
    const requested = await invoke(h.broker, 'vault.fill', { itemId: item.id }, fillInput({ origin: NEW_ORIGIN }));
    expect(requested.data.state).toBe('approval_required');
    if (requested.data.state !== 'approval_required') throw new Error('A2 expected expired approval');
    // Fixture owner authentication is refreshed explicitly, as a real new session would be.
    h.broker.auth.session!.expiresAt = h.broker.clock.iso(15*60_000);
    await approve(h.broker, requested.data.approvalId, true);
    expect((await invoke(h.broker, 'vault.fill', { itemId: item.id }, fillInput({ origin: NEW_ORIGIN }))).data.state).toBe('done');
    expect((await h.db.store.transaction(scopeOf(testCaller), (tx) => tx.items.get(item.id)))!.origins).toContain(NEW_ORIGIN);
    const grant = await share(h.broker, item.id, otherCaller);
    await invoke(h.broker, 'vault.fill', { itemId: item.id }, fillInput(), { caller: otherCaller });
    const before = performance.now();
    await h.db.store.transaction(scopeOf(testCaller), (tx) => tx.grants.revoke(grant.id, actorOf(testCaller)));
    await expect(invoke(h.broker, 'vault.fill', { itemId: item.id }, fillInput(), { caller: otherCaller })).rejects.toMatchObject({ code: 'not_found' });
    expect(performance.now() - before).toBeLessThan(5_000);
    expect(h.fill).toHaveBeenCalledTimes(2);
  });

  it('startup marks a durable interrupted operation UNKNOWN and retry never invokes the driver', async () => {
    const h = await setup(), item = await login(h.broker), input = fillInput();
    await h.db.store.transaction(scopeOf(testCaller), (tx) => tx.operations.reserve({
      operationId: input.operationId, itemId: item.id, kind: 'fill', actor: actorOf(testCaller), approvalId: null,
      intentHash: hashIntent({ action: 'fill', itemId: item.id, origin: input.origin, startUrl: null, submit: input.submit, purpose: input.purpose }),
    }));
    expect(await markUnknownOperations(h.db.store)).toHaveLength(1);
    expect((await invoke(h.broker, 'vault.fill', { itemId: item.id }, input)).data).toEqual({ state: 'unknown', operationId: input.operationId, itemId: item.id });
    expect(await markUnknownOperations(h.db.store)).toHaveLength(0);
    expect(h.fill).not.toHaveBeenCalled();
  });
});
