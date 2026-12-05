import { describe, expect, it } from 'vitest';
import { digest } from '../../src/forms/model.js';
import { harness, ready } from '../forms/helpers.js';

describe('what will be submitted preview', () => {
  it('covers every field including untouched fields, full destination/action/method and exact total', async () => {
    const h = harness(); const { preview } = await ready(h);
    expect(preview.fields.map(f => f.fieldRef)).toEqual(h.current.fields.map(f => f.fieldRef));
    expect(preview.merchantOrigin).toBe('http://travel.test');
    expect(preview.actionSummary).toBe('POST http://travel.test/declaration');
    expect(preview.total).toEqual({ minorUnits: '0', currency: 'INR', exponent: 2 });
    expect(Date.parse(preview.expiresAt) - Date.parse(preview.observedAt)).toBe(300_000);
    const { digest: claimed, ...rest } = preview; expect(claimed).toBe(digest(rest));
    expect(preview.screenshotRef).toBeNull();
  });
  it('masks fake personal canaries before returning a preview; public choices remain visible', async () => {
    const h = harness(); h.current.fields[0]!.value = 'FAKE-CANARY-NAME-483';
    h.current.fields[5]!.value = 'FAKE-CANARY-NOTE-937';
    const { preview } = await ready(h); const wire = JSON.stringify(preview);
    expect(wire).not.toContain('FAKE-CANARY'); expect(preview.fields[0]!.displayValue).toBe('[masked]');
    expect(preview.fields[2]!.displayValue).toBe('window');
    expect(preview.fields[5]!.redacted).toBe(true);
  });
  it('returns independent copies that cannot change the private preview/binding', async () => {
    const h = harness(); const plan = await ready(h);
    plan.preview.fields[0]!.displayValue = 'modified'; plan.preview.total!.minorUnits = '999';
    await expect(h.session.apply(plan.planId, plan.preview.previewId)).resolves.toHaveProperty('outcome', 'filled');
    expect(h.current.total!.minorUnits).toBe('0');
  });
  it('does not invent absent totals, and rejects ambiguous currencies or decimal money', async () => {
    const h = harness(); h.current.total = null;
    expect((await ready(h)).preview.total).toBeNull();
    for (const total of [{ minorUnits: '1.5', currency: 'USD', exponent: 2 }, { minorUnits: '5', currency: 'XXX', exponent: 2 }]) {
      const h2 = harness(); h2.current.total = total; await expect(ready(h2)).rejects.toThrow();
    }
  });
  it('refuses secret-shaped option labels/values before preview or question rendering', async () => {
    const h = harness(); h.current.fields[2]!.options[0]!.label = 'FAKE_SECRET_CANARY';
    await expect(ready(h)).rejects.toThrow('sensitive_field');
  });
  it('shows the successful checkbox value and explicitly marks unchecked controls as not submitted', async () => {
    const h = harness(); expect((await ready(h)).preview.fields[4]!.displayValue).toBe('on');
    h.current.fields[4]!.required = false; h.current.fields[4]!.value = 'false';
    expect((await ready(h)).preview.fields[4]!.displayValue).toBe('false (not submitted)');
  });
  it.each(['4242424242424242', 'FAKE_password_CANARY_7', '%34%32%34%32%34%32%34%32%34%32%34%32%34%32%34%32',
    'FAKE%5Fpassword%5FCANARY%5F7'])('refuses sensitive or encoded action paths before preview: %s', async path => {
    const h = harness(); h.current.actionUrl = `http://travel.test/${path}`;
    h.current.submitters[0]!.actionUrl = h.current.actionUrl;
    await expect(ready(h)).rejects.toThrow();
    expect(h.adapter.write).not.toHaveBeenCalled(); expect(h.guards.audit).not.toHaveBeenCalled();
  });
});
