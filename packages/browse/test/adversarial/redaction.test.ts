import { describe, expect, it } from 'vitest';
import { auditEvent, ActionLog, MemoryAuditSink } from '../../src/audit.js';
import { PolicyEngine } from '../../src/policy.js';
import { scope, origin, request } from '../helpers.js';
import { fakeProfile, harness, ready } from '../forms/helpers.js';
import { gateHarness } from './gate-harness.js';

const pan = '4242424242424242';
const fakePassword = 'FAKE_password_CANARY_7';
describe('TM-LEAK: synthetic secret output canaries', () => {
  it.each([pan, fakePassword])('B4-LOG-001 preview masks fake field value %s', async canary => {
    const h = harness(); h.current.fields.find(f => f.name === 'note')!.value = canary;
    const p = await ready(h);
    expect(JSON.stringify(p)).not.toContain(canary); expect(p.preview.fields.find(f => f.label === 'Optional note')?.displayValue).toBe('[masked]');
  });
  it.each([pan, fakePassword])('B4-LOG-001 page labels cannot leak fake canary %s through preview', async canary => {
    const h = harness(); h.current.fields[0]!.label = canary;
    let output: unknown;
    try { output = await h.session.plan('fake-operation', fakeProfile); } catch (error) { output = String(error); }
    expect(JSON.stringify(output)).not.toContain(canary);
  });
  it.each([pan, fakePassword])('B4-LOG-001 secret-shaped action URL path %s cannot leak through preview', async canary => {
    const h = harness(); h.current.actionUrl = 'http://travel.test/' + canary;
    for (const button of h.current.submitters) button.actionUrl = h.current.actionUrl;
    let output: unknown;
    try { output = await h.session.plan('fake-operation', fakeProfile); } catch (error) { output = String(error); }
    expect(JSON.stringify(output)).not.toContain(canary);
  });
  it('B4-LOG-001 fake values in approval binding never reach typed action logs', () => {
    const h = gateHarness(); h.actual.formFields[0]!.value = fakePassword; h.actual.delivery!.recipient = pan;
    // Only frozen trusted binding metadata is audited; actual mismatch refuses without copying values/errors.
    h.approve(); expect(() => h.gate.consume(h.consume)).toThrow();
    const output = JSON.stringify(h.sink.records()); expect(output).not.toContain(pan); expect(output).not.toContain(fakePassword);
  });
  it('B4-LOG-001 unknown raw page/error fields refuse and unapproved URL origin is withheld', () => {
    const sink = new MemoryAuditSink(); const log = new ActionLog(scope, sink, o => o === origin);
    expect(() => log.append({ ...auditEvent('op', 'read', 'failed'), error: fakePassword } as never)).toThrow('audit_unavailable');
    log.append({ ...auditEvent('op', 'read', 'failed'), origin: 'https://' + fakePassword + '.test/' + pan });
    expect(sink.records()).toHaveLength(1); expect(sink.records()[0]!.origin).toBeNull();
    expect(JSON.stringify(sink.records())).not.toContain(pan); expect(JSON.stringify(sink.records())).not.toContain(fakePassword);
  });
  it.each([pan, fakePassword])('B4-LOG-001 secret-shaped identifier %s is refused or withheld from action log', canary => {
    const sink = new MemoryAuditSink(); const log = new ActionLog(scope, sink, () => false);
    try { log.append(auditEvent(canary, 'read', 'failed')); } catch (error) { expect(String(error)).not.toContain(canary); }
    expect(JSON.stringify(sink.records())).not.toContain(canary);
  });
  it.each(['decisionId', 'approvalId', 'bindingRef', 'fieldRefs', 'evidenceRefs', 'intentCorrelation'] as const)('B4-LOG-001 fake PAN cannot escape in typed %s metadata', key => {
    const sink = new MemoryAuditSink(); const log = new ActionLog(scope, sink, () => false);
    const value = key === 'fieldRefs' || key === 'evidenceRefs' ? [pan] : key === 'intentCorrelation' ? pan + '0'.repeat(48) : pan;
    try { log.append({ ...auditEvent('op', 'read', 'failed'), [key]: value }); } catch (error) { expect(String(error)).not.toContain(pan); }
    expect(JSON.stringify(sink.records())).not.toContain(pan);
  });
  it('B4-LOG-002 screenshot/video/HAR/trace observation commands refuse; preview image is suppressed', async () => {
    const p = await ready(harness()); expect(p.preview.screenshotRef).toBeNull();
    const engine = new PolicyEngine(scope, { current: () => scope }, { inspect: () => ({ effect: 'read', origin, currentTarget: true, sensitive: false }) }, o => o === origin, new ActionLog(scope, new MemoryAuditSink(), () => false));
    for (const kind of ['screenshot', 'video', 'trace', 'har', 'accessibility', 'console', 'logs']) expect(() => engine.decide({ ...request(), kind })).toThrow('invalid_input');
    // No capture/redactor is shipped. Suppression at API/preview boundary is the tested behavior.
  });
});
