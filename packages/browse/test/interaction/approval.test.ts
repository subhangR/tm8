import { describe, expect, it, vi } from 'vitest';
import { ApprovalGate, type ApprovalExecutor } from '../../src/approval.js';
import { ActionLog, MemoryAuditSink } from '../../src/audit.js';
import { FixtureFormIntentStore, FormApprovalBridge, fixtureFormRequest, type ApprovedDetails } from '../../src/forms/approval.js';
import { EgressPolicy } from '../../src/egress.js';
import { harness, ready, scope } from '../forms/helpers.js';

function approvalHarness(h: ReturnType<typeof harness>, edit: (details: ApprovedDetails) => void = () => {}) {
  const store = new FixtureFormIntentStore(); const reserve = vi.fn();
  const sink = new MemoryAuditSink();
  const money = () => ({ minorUnits: '0', currency: 'INR', exponent: 2 });
  const details: ApprovedDetails = { actionId: 'fake-action', actionRevision: 1, optionId: null, kind: 'submit',
    merchant: { displayName: 'FAKE travel fixture', origin: 'http://travel.test' }, items: [],
    total: money(), subtotal: money(), taxes: money(), fees: money(), discounts: money(), delivery: null,
    travellers: [], journeys: [], contact: null, terms: ['FAKE declaration only'] };
  edit(details);
  const executor: ApprovalExecutor = {
    intent: id => store.get(id), actual: () => { throw new Error('B3 must never consume'); },
    reserve, allowOrigin: vi.fn(), policyAllows: () => true,
  };
  const gate = new ApprovalGate(scope, { current: () => scope },
    { verify: credential => credential === 'fake-owner-proof', questionDelivered: () => true }, executor,
    new ActionLog(scope, sink, () => true, h.now), h.now, true);
  const request = vi.spyOn(gate, 'request'); const approve = vi.spyOn(gate, 'approve'); const consume = vi.spyOn(gate, 'consume');
  const bridge = new FormApprovalBridge(() => details, store, gate);
  return { store, gate, bridge, reserve, request, approve, consume, sink };
}
describe('B2 approval-gate-only confirmation', () => {
  it('registers an exact private intent and requests pending Tier2 approval without approve/consume/submit', async () => {
    const h = harness(); const plan = await ready(h); const g = approvalHarness(h);
    await h.session.apply(plan.planId, plan.preview.previewId);
    const result = await h.session.requestApproval(plan.planId, plan.preview.previewId, g.bridge);
    expect(result.state).toBe('pending'); expect(g.request).toHaveBeenCalledTimes(1);
    expect(g.request.mock.calls[0]![0]).toMatchObject({ operationId: 'fake-operation', purpose: 'action', proposedOrigin: null });
    expect(g.approve).not.toHaveBeenCalled(); expect(g.consume).not.toHaveBeenCalled(); expect(g.reserve).not.toHaveBeenCalled();
    const binding = g.gate.review('fake-owner-proof', { approvalId: result.approvalId,
      questionId: result.questionId, intentHash: result.intentHash });
    expect(binding.action!.formFields.map(f => f.value)).toEqual(h.current.fields.map(f => f.inputKind === 'checkbox' ? f.checkboxValue : f.value));
    expect(binding.action!.form.actionUrl).toBe('http://travel.test/declaration');
    expect(binding.action!.form.method).toBe('POST'); expect(binding.action!.previewDigest).toBe(plan.preview.digest);
    expect(binding.action!.total).toEqual(plan.preview.total);
    expect(JSON.stringify(g.sink.records())).not.toContain('FAKE Traveller');
    expect(JSON.stringify(result)).not.toContain('FAKE Traveller');
    const policy = new EgressPolicy([{ origin: 'http://travel.test', path: '/declaration', method: 'POST', effect: 'commit',
      validateQuery: query => !query.size, validateBody: () => true }], true, h.now);
    policy.addOrigin({ origin: 'http://travel.test', role: 'navigation', purpose: 'fake fixture', approvedBy: 'fake-owner',
      approvalId: 'fake-origin-approval', addedAt: new Date(h.now()).toISOString() });
    const request = fixtureFormRequest(h.current);
    expect(request.body).toContain('declaration=on');
    // Independent egress still rejects the request while B3 leaves approval pending.
    expect(() => policy.authorize(request)).toThrow('approval_required');
    // A future executor can bind these exact digests; B3 never calls reserve or sends a request.
    expect(() => policy.reserveAction(binding.action!, request, 'fake-test-only-reservation', h.now() + 1000)).not.toThrow();
  });
  it('same exact request is idempotent through B2 and the store never returns mutable bindings', async () => {
    const h = harness(); const plan = await ready(h); const g = approvalHarness(h);
    await h.session.apply(plan.planId, plan.preview.previewId);
    const first = await h.session.requestApproval(plan.planId, plan.preview.previewId, g.bridge);
    const second = await h.session.requestApproval(plan.planId, plan.preview.previewId, g.bridge);
    expect(second).toEqual(first);
    const id = (g.request.mock.calls[0]![0] as { intentId: string }).intentId;
    g.store.get(id).action.formFields[0]!.value = 'forged';
    expect(g.store.get(id).action.formFields[0]!.value).toBe('FAKE Traveller');
    g.store.clear(); expect(() => g.store.get(id)).toThrow('outside_task');
  });
  it.each(['not-filled', 'expired-observation', 'changed-value', 'changed-action', 'unknown-total'])('refuses %s before requesting approval', async failure => {
    const h = harness(); if (failure === 'unknown-total') h.current.total = null;
    const plan = await ready(h); const g = approvalHarness(h);
    if (failure !== 'not-filled') await h.session.apply(plan.planId, plan.preview.previewId);
    if (failure === 'expired-observation') h.advance(30_001);
    if (failure === 'changed-value') h.current.fields[2]!.value = 'aisle';
    if (failure === 'changed-action') h.current.actionUrl = 'http://travel.test/other';
    await expect(h.session.requestApproval(plan.planId, plan.preview.previewId, g.bridge)).rejects.toThrow();
    expect(g.request).not.toHaveBeenCalled(); expect(g.reserve).not.toHaveBeenCalled();
  });
  it.each(['pay', 'different-origin', 'different-total'])('refuses %s approved-detail templates', async failure => {
    const h = harness(); const plan = await ready(h); const g = approvalHarness(h, details => {
      if (failure === 'pay') details.kind = 'pay';
      if (failure === 'different-origin') details.merchant.origin = 'http://other.test';
      if (failure === 'different-total') details.total.minorUnits = '100';
    });
    await h.session.apply(plan.planId, plan.preview.previewId);
    await expect(h.session.requestApproval(plan.planId, plan.preview.previewId, g.bridge)).rejects.toThrow('approval_mismatch');
    expect(g.request).not.toHaveBeenCalled();
  });
  it('a newer plan invalidates older preview/intent references', async () => {
    const h = harness(); const first = await ready(h); await ready(h);
    await expect(h.session.apply(first.planId, first.preview.previewId)).rejects.toThrow('stale_preview');
  });
  it('GET fills can be previewed but cannot obtain this POST adapter approval', async () => {
    const h = harness(); h.current.method = 'GET'; h.current.submitters[0]!.method = 'GET';
    const plan = await ready(h); const g = approvalHarness(h);
    await h.session.apply(plan.planId, plan.preview.previewId);
    await expect(h.session.requestApproval(plan.planId, plan.preview.previewId, g.bridge)).rejects.toThrow('unsupported');
    expect(g.request).not.toHaveBeenCalled();
  });
});
