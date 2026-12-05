import { describe, expect, it, vi } from 'vitest';
import { gateHarness } from './gate-harness.js';
import { harness, ready } from '../forms/helpers.js';

describe('TM-AUDIT: fail closed before setters and reservation', () => {
  it('B4-AUDIT-001 gate audit failure prevents a reservation', () => {
    const h = gateHarness(); h.approve();
    vi.spyOn(h.sink, 'append').mockImplementation(() => { throw Error('FAKE_password_CANARY_sink'); });
    expect(() => h.gate.consume(h.consume)).toThrow('audit_unavailable');
    expect(h.executor.reserve).not.toHaveBeenCalled(); expect(() => h.policy.authorize(h.outbound)).toThrow('approval_required');
  });
  it('B4-AUDIT-001 form audit failure prevents every setter and hides raw sink errors', async () => {
    const h = harness(); const p = await ready(h);
    vi.mocked(h.guards.audit).mockRejectedValue(Error('FAKE_password_CANARY_sink'));
    await expect(h.session.apply(p.planId, p.preview.previewId)).rejects.toThrow('audit_unavailable');
    expect(h.adapter.write).not.toHaveBeenCalled();
  });
});
