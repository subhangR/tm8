import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { VaultInput } from '@tm8/contract';
import { actorOf, type AgentActionOp, type VaultCaller, type VaultHandler, type VaultPathParams } from '../../src/core-types.js';
import { fakeStepUpProof, newApiKey, newLogin, otherCaller, scopeOf, testCaller, testSecret } from '../support/kit.js';
import { PG_ENABLED, pgHarness, type PgHarness } from '../store/pg-harness.js';
import { apiInput, fillInput, handlers, harness, NEW_ORIGIN, ORIGIN, policyInput } from './fixtures.js';

describe.skipIf(!PG_ENABLED)('Postgres approval action transactions (A2-02)', () => {
  let pg: PgHarness;
  let kit: ReturnType<typeof harness>;
  beforeEach(async () => { pg = await pgHarness(); kit = harness({ clock: pg.clock }); });
  afterEach(async () => { await pg?.dispose(); });

  async function call<Op extends AgentActionOp>(op: Op, params: VaultPathParams<Op>, input: VaultInput<Op>, caller: VaultCaller = testCaller) {
    const ctx = await kit.broker.context(op, { caller });
    const handler = handlers[op] as VaultHandler<Op>;
    return handler({ ...ctx, store: pg.store }, { params, input });
  }
  async function seed() {
    const item = newLogin(testCaller, { devMode: true });
    const secret = await testSecret(kit.broker.components.kms, { id: item.id, ownerMemberId: testCaller.memberId }, 1,
      JSON.stringify({ password: 'test-only approval password' }));
    return pg.store.transaction(scopeOf(testCaller), (tx) => tx.items.create(item, secret));
  }
  async function approve(id: string) {
    const { data } = await call('vault.approvals.get', { approvalId: id }, {});
    await call('vault.approvals.decide', { approvalId: id }, { clientMutationId: randomUUID(), decision: 'approve',
      approvalIntentHash: data.intentHash, standing: false, stepUp: fakeStepUpProof() });
  }

  it('requests and consumes a one-use origin approval, replays idempotently and requests again', async () => {
    const item = await seed();
    const input = fillInput({ origin: NEW_ORIGIN });
    const { data: requested } = await call('vault.fill', { itemId: item.id }, input);
    expect(requested.state).toBe('approval_required');
    if (requested.state !== 'approval_required') throw new Error('expected origin approval');
    expect(kit.fill).not.toHaveBeenCalled();
    expect((await call('vault.fill', { itemId: item.id }, input)).data).toEqual(requested);
    await approve(requested.approvalId);
    expect((await call('vault.fill', { itemId: item.id }, fillInput({ origin: NEW_ORIGIN }))).data.state).toBe('done');
    expect((await call('vault.approvals.get', { approvalId: requested.approvalId }, {})).data.state).toBe('consumed');
    expect((await call('vault.fill', { itemId: item.id }, fillInput({ origin: NEW_ORIGIN }))).data.state).toBe('approval_required');
    expect(kit.fill).toHaveBeenCalledTimes(1);
    expect((await pg.store.transaction(scopeOf(testCaller), (tx) => tx.items.get(item.id)))?.origins).toEqual([ORIGIN]);
  });

  it('consumes both origin and per-use approvals before appending the audit chain', async () => {
    const item = await seed();
    await pg.store.transaction(scopeOf(testCaller), (tx) => tx.grants.create({ id: randomUUID(), itemId: item.id,
      granteeKind: 'member', granteeId: otherCaller.memberId, constraints: { origins: null, hosts: null, requireApprovalPerUse: true },
      expiresAt: null, createdBy: actorOf(testCaller) }));
    // Per-use approvals bind the action intent, including the purpose, but not operationId.
    const input = fillInput({ origin: NEW_ORIGIN });
    const { data: origin } = await call('vault.fill', { itemId: item.id }, input, otherCaller);
    if (origin.state !== 'approval_required') throw new Error('expected origin approval');
    await approve(origin.approvalId);
    const { data: use } = await call('vault.fill', { itemId: item.id }, { ...input, operationId: randomUUID() }, otherCaller);
    if (use.state !== 'approval_required') throw new Error('expected use approval');
    expect(use.approvalKind).toBe('use');
    await approve(use.approvalId);
    const result = await call('vault.fill', { itemId: item.id }, { ...input, operationId: randomUUID() }, otherCaller);
    expect(result.data.state).toBe('done');
    for (const id of [origin.approvalId, use.approvalId]) {
      expect((await call('vault.approvals.get', { approvalId: id }, {})).data.state).toBe('consumed');
    }
    expect(kit.fill).toHaveBeenCalledTimes(1);
  });

  it('requests and consumes a per-use API approval before executing the request', async () => {
    const item = newApiKey();
    const secret = await testSecret(kit.broker.components.kms, { id: item.id, ownerMemberId: testCaller.memberId }, 1,
      JSON.stringify({ key: 'test-only approval API material' }));
    await pg.store.transaction(scopeOf(testCaller), async (tx) => {
      const created = await tx.items.create(item, secret);
      await tx.policies.set(item.id, created.version, policyInput, actorOf(testCaller));
      await tx.grants.create({ id: randomUUID(), itemId: item.id, granteeKind: 'member', granteeId: otherCaller.memberId,
        constraints: { origins: null, hosts: null, requireApprovalPerUse: true }, expiresAt: null, createdBy: actorOf(testCaller) });
    });
    const input = apiInput();
    const { data: requested } = await call('vault.callApi', { itemId: item.id }, input, otherCaller);
    if (requested.state !== 'approval_required') throw new Error('expected API approval');
    expect(kit.execute).not.toHaveBeenCalled();
    await approve(requested.approvalId);
    expect((await call('vault.callApi', { itemId: item.id }, { ...input, operationId: randomUUID() }, otherCaller)).data.state).toBe('done');
    expect(kit.execute).toHaveBeenCalledTimes(1);
    expect((await call('vault.callApi', { itemId: item.id }, { ...input, operationId: randomUUID() }, otherCaller)).data.state).toBe('approval_required');
  });
});
