import { vi } from 'vitest';
import type { Scope, Target } from '../../src/contract.js';
import { FormSession, type FormSnapshot, type FillGuards } from '../../src/forms/index.js';
import { questionCopy } from '../../src/interaction/index.js';

export const scope: Scope = { ownerId: 'fake-owner', taskId: 'fake-task', sessionId: 'fake-session', jobId: 'fake-job', policyVersion: 1 };
export const target: Target = { documentId: 'fake-document', documentVersion: 1,
  frameOrigin: 'http://travel.test', elementRef: null, formRef: 'fake-declaration' };
export const owner = { source: 'fixture' as const, ownerId: scope.ownerId, scope };
export function fixture(): FormSnapshot {
  const fields: FormSnapshot['fields'] = [
    ['name', 'Full name', 'text', 'FAKE Traveller', 'synthetic_personal', []],
    ['date', 'Departure date', 'date', '', 'public', []],
    ['seat', 'Seat', 'select', '', 'public', [{ value: 'window', label: 'Window' }, { value: 'aisle', label: 'Aisle' }]],
    ['size', 'Size', 'select', '', 'public', [{ value: 'small', label: 'Small' }, { value: 'large', label: 'Large' }]],
    ['declaration', 'Declaration', 'checkbox', 'true', 'public', []],
    ['note', 'Optional note', 'text', 'FAKE unchanged note', 'synthetic_personal', []],
  ].map(([name, label, inputKind, value, classification, options], index) => ({
    fieldRef: `fake-field-${index}`, name, label, inputKind, value, classification, options,
    required: name !== 'note', hidden: false, disabled: false, covered: false,
    checkboxValue: inputKind === 'checkbox' ? 'on' : null,
    readOnly: false, sensitive: false, unsupported: false,
  })) as FormSnapshot['fields'];
  return { target: structuredClone(target), topOrigin: target.frameOrigin, actionUrl: 'http://travel.test/declaration',
    method: 'POST', enctype: 'application/x-www-form-urlencoded', fields, submitters: [{ actionUrl: 'http://travel.test/declaration', method: 'POST', name: '', value: '' }],
    total: { minorUnits: '0', currency: 'INR', exponent: 2 } };
}
export const fakeProfile = { kind: 'synthetic_fixture' as const, values: { date: '2027-01-05', seat: 'window', size: 'large' } };
export function harness() {
  const current = fixture();
  let time = Date.parse('2026-12-05T10:00:00Z');
  let blocked = false;
  const events: string[] = [];
  const guards: FillGuards = {
    authorize: vi.fn(async () => { events.push('policy'); }),
    withEffectsBlocked: vi.fn(async work => { blocked = true; events.push('block');
      try { return await work(); } finally { blocked = false; events.push('unblock'); } }),
    audit: vi.fn(async () => { events.push('audit'); }),
  };
  const adapter = {
    read: vi.fn(async () => structuredClone(current)),
    write: vi.fn(async (_expected, fields) => {
      if (!blocked) throw new Error('effects guard missing');
      events.push('write');
      for (const field of fields) current.fields.find(f => f.fieldRef === field.fieldRef)!.value = field.value;
    }),
  };
  const session = new FormSession(scope, target, adapter, guards, questionCopy, () => time);
  return { session, current, adapter, guards, events, advance: (ms: number) => { time += ms; }, now: () => time };
}
export async function ready(h: ReturnType<typeof harness>) {
  const result = await h.session.plan('fake-operation', fakeProfile);
  if (result.state !== 'ready') throw new Error('fixture not ready');
  return result;
}
