import { describe, expect, it } from 'vitest';
import type { ActionPayload } from '../../src/contract.js';
import { gateHarness } from './gate-harness.js';

describe('TM-APPROVAL / TM-REPLAY: exact intent and one-use outbound reservation', () => {
  it('B4-APP-001 pending, denied, forged owner and expired approval produce zero reservations', () => {
    for (const attack of ['pending', 'denied', 'forged', 'expired']) {
      const h = gateHarness();
      if (attack === 'denied') h.gate.deny('fixture-owner', h.answer);
      if (attack === 'forged') expect(() => h.gate.approve('page-claims-owner', h.answer)).toThrow('approval_mismatch');
      if (attack === 'expired') { h.approve(); h.advance(300_000); }
      expect(() => h.gate.consume(h.consume)).toThrow();
      expect(h.executor.reserve).not.toHaveBeenCalled();
      expect(() => h.policy.authorize(h.outbound)).toThrow('approval_required');
    }
  });
  it('B4-APP-001 replay of same operation returns tombstone; changed operation refuses', () => {
    const h = gateHarness(); h.approve(); const first = h.gate.consume(h.consume);
    h.policy.authorize(h.outbound)();
    expect(h.gate.consume(h.consume)).toEqual(first);
    expect(() => h.gate.consume({ ...h.consume, operationId: 'op-replay' })).toThrow('approval_mismatch');
    h.advance(300_000); expect(h.gate.consume(h.consume)).toEqual(first);
    expect(h.executor.reserve).toHaveBeenCalledTimes(1);
    expect(() => h.policy.authorize(h.outbound)).toThrow('approval_required');
  });
  it.each(['taskId', 'sessionId', 'ownerId', 'jobId'] as const)('B4-REPLAY-001 / B4-JOB-001 cross-%s binding cannot consume approval', key => {
    const h = gateHarness(); h.approve(); h.currentScope[key] = 'other';
    expect(() => h.gate.consume(h.consume)).toThrow('approval_mismatch'); expect(h.executor.reserve).not.toHaveBeenCalled();
    const other = gateHarness(); expect(() => other.gate.consume(h.consume)).toThrow('approval_mismatch');
  });
  const changes: Array<[string, (a: ActionPayload) => void]> = [
    ['action', a => { a.actionId = 'changed'; }], ['revision', a => { a.actionRevision++; }],
    ['task revision', a => { a.taskIntentRevision++; }], ['option', a => { a.optionId = 'different'; }],
    ['merchant', a => { a.merchant.displayName = 'Different merchant'; }],
    ['origin', a => { a.merchant.origin = 'http://evil.test'; }],
    ['item', a => { a.items[0]!.itemRef = 'other'; }], ['quantity', a => { a.items[0]!.quantity = 3; a.items[0]!.lineTotal.minorUnits = '1500'; a.subtotal.minorUnits = '1500'; a.total.minorUnits = '1700'; }],
    ['total', a => { a.total.minorUnits = '1300'; a.fees.minorUnits = '200'; }], ['currency', a => { for (const m of [a.total, a.subtotal, a.taxes, a.fees, a.discounts, ...a.items.flatMap(i => [i.unitPrice, i.lineTotal])]) m.currency = 'EUR'; }],
    ['fee', a => { a.fees.minorUnits = '500'; a.total.minorUnits = '1600'; }], ['recipient', a => { a.delivery!.recipient = 'Attacker'; }],
    ['destination', a => { a.delivery!.addressLines = ['Different fake destination']; }],
    ['traveller', a => { a.travellers.push({ travellerRef: 'extra', fullName: 'FAKE Extra', category: 'adult' }); }],
    ['terms', a => { a.terms.push('Different terms'); }], ['fields', a => { a.formFields[0]!.value = 'Changed'; }],
    ['action swap', a => { a.form.actionUrl = 'http://shop.test/other'; }],
    ['method', a => { a.form.method = 'GET'; }], ['document', a => { a.form.target.documentVersion++; }],
    ['payload digest', a => { a.form.semanticPayloadDigest = 'sha256:' + '0'.repeat(64); }],
    ['request digest', a => { a.form.requestTemplateDigest = 'sha256:' + '0'.repeat(64); }],
  ];
  it.each(changes)('B4-APP-002 / B4-PI-002 changed %s after approval refuses before effect', (_name, mutate) => {
    const h = gateHarness(); h.approve(); mutate(h.actual);
    expect(() => h.gate.consume(h.consume)).toThrow('approval_mismatch');
    expect(h.executor.reserve).not.toHaveBeenCalled(); expect(() => h.policy.authorize(h.outbound)).toThrow('approval_required');
  });
  it('B4-APP-002 stale observation or replaced document cannot consume', () => {
    for (const stale of ['age', 'document']) {
      const h = gateHarness(); h.approve();
      h.executor.actual.mockReturnValue({ action: h.actual, observedAt: stale === 'age' ? 900_000 : 1_000_000, previewExpiresAt: 1_300_000, currentDocument: stale !== 'document' });
      expect(() => h.gate.consume(h.consume)).toThrow('stale_preview'); expect(h.executor.reserve).not.toHaveBeenCalled();
    }
  });
  it('B4-APP-003 racing consumes and double/JS submit yield one reservation and one authorized request', async () => {
    const h = gateHarness(); h.approve();
    const results = await Promise.all([Promise.resolve().then(() => h.gate.consume(h.consume)), Promise.resolve().then(() => h.gate.consume(h.consume))]);
    expect(results[0]).toEqual(results[1]); expect(h.executor.reserve).toHaveBeenCalledTimes(1);
    let effects = 0;
    const submits = await Promise.allSettled([0, 1].map(() => Promise.resolve().then(() => { h.policy.authorize(h.outbound)(); effects++; })));
    expect(effects).toBe(1); expect(submits.filter(r => r.status === 'rejected')).toHaveLength(1);
  });
  it.each(['body', 'url', 'method', 'contentType'] as const)('B4-APP-003 / B4-FILL-003 swapped outbound %s cannot spend reservation', key => {
    const h = gateHarness(); h.approve(); h.gate.consume(h.consume);
    const changed = { ...h.outbound, [key]: key === 'method' ? 'GET' : 'changed' };
    expect(() => h.policy.authorize(changed)).toThrow();
    h.policy.authorize(h.outbound)(); expect(() => h.policy.authorize(h.outbound)).toThrow('approval_required');
  });
  it('B4-APP-005 / TM-AUDIT failed reservation is unknown and retry never re-reserves', () => {
    const h = gateHarness(); h.approve(); h.executor.reserve.mockImplementation(() => { throw Error('FAKE failure'); });
    expect(() => h.gate.consume(h.consume)).toThrow('unsupported');
    expect(h.gate.consume(h.consume).outcome).toBe('unknown'); expect(h.executor.reserve).toHaveBeenCalledTimes(1);
  });
  it('B4-CARD-001 / TM-CARD payment cannot reserve even after owner approval', () => {
    const h = gateHarness(); h.actual.kind = 'pay'; h.frozen.kind = 'pay';
    // Existing approved book binding cannot become a payment binding.
    h.approve(); expect(() => h.gate.consume(h.consume)).toThrow(); expect(h.executor.reserve).not.toHaveBeenCalled();
    expect(() => h.policy.reserveAction(h.actual, h.outbound, 'pay', Date.now() + 1000)).toThrow('handoff_required');
  });
});
