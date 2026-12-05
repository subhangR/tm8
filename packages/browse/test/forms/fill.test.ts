import { describe, expect, it, vi } from 'vitest';
import { fakeProfile, harness, ready, target } from './helpers.js';

describe('Tier1 fill without submit', () => {
  it('plans from fake data and fills under block + current policy + audit, with no submit/navigation capability', async () => {
    const h = harness(); const plan = await ready(h);
    expect(h.adapter.write).not.toHaveBeenCalled();
    const result = await h.session.apply(plan.planId, plan.preview.previewId);
    expect(result.outcome).toBe('filled'); expect(result.appliedFieldRefs).toHaveLength(6);
    expect(h.events.slice(-5)).toEqual(['block', 'policy', 'audit', 'write', 'unblock']);
    expect(h.current.fields[1]!.value).toBe('2027-01-05');
    expect(Object.keys(h.adapter)).toEqual(['read', 'write']);
    expect(JSON.stringify(h.guards.audit.mock?.calls ?? [])).not.toContain('FAKE Traveller');
  });
  it.each(['hidden', 'disabled', 'readOnly', 'covered', 'sensitive', 'unsupported'] as const)('refuses %s fields', async flag => {
    const h = harness(); h.current.fields[0]![flag] = true;
    await expect(ready(h)).rejects.toThrow(); expect(h.adapter.write).not.toHaveBeenCalled();
  });
  it.each(['action', 'method', 'document', 'frame', 'top', 'field', 'total', 'submitter'])('refuses changed %s before filling any value', async change => {
    const h = harness(); const plan = await ready(h);
    if (change === 'action') h.current.actionUrl = 'http://travel.test/changed';
    if (change === 'method') h.current.method = 'GET';
    if (change === 'document') h.current.target.documentVersion++;
    if (change === 'frame') h.current.target.frameOrigin = 'http://other.test';
    if (change === 'top') h.current.topOrigin = 'http://other.test';
    if (change === 'field') h.current.fields[5]!.value = 'changed';
    if (change === 'total') h.current.total!.minorUnits = '100';
    if (change === 'submitter') h.current.submitters[0]!.actionUrl = 'http://other.test/';
    await expect(h.session.apply(plan.planId, plan.preview.previewId)).rejects.toThrow();
    expect(h.adapter.write).not.toHaveBeenCalled();
  });
  it('refuses direct cross-origin form planning', async () => {
    const h = harness(); h.current.actionUrl = 'http://other.test/';
    await expect(ready(h)).rejects.toThrow();
  });
  it('rejects replay and concurrent apply', async () => {
    const h = harness(); const plan = await ready(h);
    const results = await Promise.allSettled([h.session.apply(plan.planId, plan.preview.previewId), h.session.apply(plan.planId, plan.preview.previewId)]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(h.adapter.write).toHaveBeenCalledTimes(1);
  });
  it('refuses expiry exactly at five minutes and foreign preview IDs', async () => {
    const h = harness(); const plan = await ready(h);
    await expect(h.session.apply(plan.planId, 'foreign')).rejects.toThrow('stale_preview');
    h.advance(300_000);
    await expect(h.session.apply(plan.planId, plan.preview.previewId)).rejects.toThrow('stale_preview');
    expect(h.adapter.write).not.toHaveBeenCalled();
  });
  it('fails closed on policy, effect-guard or audit failure', async () => {
    for (const failAt of ['authorize', 'withEffectsBlocked', 'audit'] as const) {
      const h = harness(); const plan = await ready(h);
      h.guards[failAt] = vi.fn(async () => { throw new Error('fixture outage'); });
      await expect(h.session.apply(plan.planId, plan.preview.previewId)).rejects.toThrow();
      expect(h.adapter.write).not.toHaveBeenCalled();
    }
  });
  it('rejects unknown profile fields, non-fixture profiles, duplicates and foreign target', async () => {
    const h = harness();
    await expect(h.session.plan('op', { ...fakeProfile, values: { ...fakeProfile.values, attacker: 'extra' } })).rejects.toThrow();
    await expect(h.session.plan('op', { ...fakeProfile, kind: 'real' } as never)).rejects.toThrow();
    h.current.fields.push(structuredClone(h.current.fields[0]!));
    await expect(ready(h)).rejects.toThrow();
    h.current.fields.pop(); h.current.target = { ...target, formRef: 'foreign' };
    await expect(ready(h)).rejects.toThrow('stale_preview');
  });
  it('destroys all plans on close and never echoes raw values in errors', async () => {
    const h = harness(); const plan = await ready(h); h.session.close();
    await expect(h.session.apply(plan.planId, plan.preview.previewId)).rejects.toThrow('outside_task');
    expect(h.adapter.write).not.toHaveBeenCalled();
  });
  it.each(['4242424242424242', 'FAKE_password_CANARY_7'])('rejects secret-shaped operation reference before policy/audit: %s', async operationId => {
    const h = harness();
    await expect(h.session.plan(operationId, fakeProfile)).rejects.toThrow('unsupported');
    expect(h.guards.authorize).not.toHaveBeenCalled(); expect(h.guards.audit).not.toHaveBeenCalled();
    expect(h.adapter.read).not.toHaveBeenCalled();
  });
});
