import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { VaultAuditGate } from '../../packages/vault/src/audit/gate.js';
import { createBrokerCoreHandlers } from '../../packages/vault/src/broker/handlers/index.js';
import { actorOf } from '../../packages/vault/src/core-types.js';
import { pgHarness, type PgHarness } from '../../packages/vault/test/store/pg-harness.js';
import { outsiderCaller, scopeOf, testBroker, testCaller } from '../../packages/vault/test/support/kit.js';

let h: PgHarness | undefined;
afterEach(async () => { await h?.dispose(); h = undefined; });

describe('A2-01 global audit metadata disclosure through member APIs', () => {
  it('different-space owner sees three foreign events in audit.list chain and audit.verify checkpoint, with no event rows', async () => {
    h = await pgHarness();
    const broker = testBroker({ clock: h.clock }), handlers = createBrokerCoreHandlers();
    const base = await broker.context('vault.audit.list');
    const audit = new VaultAuditGate({ store: h.store, clock: h.clock });
    const ctx = { ...base, caller: outsiderCaller, actor: actorOf(outsiderCaller), store: h.store, audit,
      ownerSession: { sessionId: randomUUID(), memberId: outsiderCaller.memberId, passkeyId: randomUUID(), expiresAt: h.clock.iso(60_000) } };
    const before = await handlers['vault.audit.list']!(ctx, { params: {}, input: {} });
    for (let n=0;n<3;n++) await h.store.transaction(scopeOf(testCaller), (tx) => tx.audit.append({
      action: 'session.signed_in', actor: actorOf(testCaller), itemId: null,
      subjectMemberId: testCaller.memberId, spaceId: testCaller.spaceId, params: { n },
    }));
    const head = await h.store.transaction({ kind: 'system', purpose: 'audit' }, (tx) => tx.audit.head());
    const location = 'test-only://global-checkpoint', keyId = 'test-only:checkpoint-key';
    await h.store.transaction({ kind: 'system', purpose: 'audit' }, (tx) => tx.audit.recordCheckpoint({
      seq: head.seq, headHash: head.hash, at: h!.clock.iso(), sink: 'file', anchored: true,
      location, keyId, signature: null,
    }));
    const after = await handlers['vault.audit.list']!(ctx, { params: {}, input: {} });
    expect(after.data.events).toEqual([]);
    expect(after.data.chain.headSeq - before.data.chain.headSeq).toBe(3);
    expect(after.data.chain.headHash).toBe(head.hash);
    const verified = await handlers['vault.audit.verify']!({ ...ctx, op: 'vault.audit.verify' }, { params: {}, input: {} });
    expect(verified.data).toMatchObject({ checkedThroughSeq: 3, headHash: head.hash,
      checkpoint: { seq: 3, at: h.clock.iso(), sink: 'file', anchored: true } });
    const rows = await h.store.transaction(scopeOf(outsiderCaller), (tx) => tx.audit.latestCheckpoint());
    expect(rows).toMatchObject({ seq: 3, headHash: head.hash, location, keyId });
  });
});
