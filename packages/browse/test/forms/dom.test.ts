import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';
import { captureFixtureForm, inspectFixtureForm, type FixtureFieldSpec } from '../../src/forms/dom-adapter.js';
import { validateSnapshot } from '../../src/forms/model.js';
import { target } from './helpers.js';

function domFixture() {
  const dom = new JSDOM(readFileSync(new URL('./fixtures/travel-declaration.html', import.meta.url), 'utf8'), { url: 'http://travel.test/form' });
  const doc = dom.window.document;
  const form = doc.querySelector('form')!;
  const fields: Record<string, FixtureFieldSpec> = {};
  const controls = Array.from(form.elements);
  for (const [index, element] of controls.entries()) {
    const input = element as HTMLInputElement;
    fields[input.name] = { label: input.name, classification: input.name === 'name' || input.name === 'note' ? 'synthetic_personal' : 'public' };
    input.getBoundingClientRect = () => ({ x: 0, y: index * 20, left: 0, top: index * 20, width: 100, height: 16,
      right: 100, bottom: index * 20 + 16, toJSON: () => ({}) });
  }
  doc.elementFromPoint = (_x, y) => controls[Math.floor(y / 20)] ?? null;
  const state = captureFixtureForm(form, { target, refPrefix: 'fake-ref', fields });
  return { dom, form, doc, state };
}
describe('supported fixture DOM detection and atomic setters (no browser launch)', () => {
  it('detects travel fields, action, method, submitters and totals', () => {
    const h = domFixture(); const snapshot = inspectFixtureForm(h.state, null); validateSnapshot(snapshot);
    expect(snapshot.fields.map(f => f.inputKind)).toEqual(['text', 'date', 'select', 'select', 'checkbox', 'text']);
    expect(snapshot.submitters).toEqual([{ actionUrl: 'http://travel.test/declaration', method: 'POST', name: '', value: '' }]);
    expect(snapshot.total).toEqual({ minorUnits: '0', currency: 'INR', exponent: 2 });
    h.dom.window.close();
  });
  it('sets values without input/change events, Enter, click, submit, beacon, fetch or navigation', () => {
    const h = domFixture(); const snapshot = inspectFixtureForm(h.state, null);
    const event = vi.fn(); const fetch = vi.fn(); const beacon = vi.fn();
    const submit = vi.spyOn(h.dom.window.HTMLFormElement.prototype, 'submit');
    const requestSubmit = vi.spyOn(h.dom.window.HTMLFormElement.prototype, 'requestSubmit');
    h.dom.window.fetch = fetch; Object.defineProperty(h.dom.window.navigator, 'sendBeacon', { value: beacon });
    for (const name of ['input', 'change', 'click', 'keydown', 'submit']) h.form.addEventListener(name, event);
    h.form.addEventListener('change', () => { fetch('/autosave'); beacon('/beacon'); h.form.submit(); });
    const before = h.dom.window.location.href;
    inspectFixtureForm(h.state, { expected: snapshot, fields: snapshot.fields.map(field => ({
      fieldRef: field.fieldRef, label: field.label, inputKind: field.inputKind,
      value: field.name === 'date' ? '2027-01-05' : field.name === 'seat' ? 'window' : field.name === 'size' ? 'large' : field.value,
      source: 'fake_profile', classification: field.classification,
    })) });
    expect((h.form.elements.namedItem('date') as HTMLInputElement).value).toBe('2027-01-05');
    expect(event).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled(); expect(beacon).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled(); expect(requestSubmit).not.toHaveBeenCalled(); expect(h.dom.window.location.href).toBe(before);
    h.dom.window.close();
  });
  it.each(['hidden', 'disabled', 'overlay', 'password', 'otp', 'passport', 'file', 'override', 'added', 'replaced', 'action', 'method'])('refuses %s mutations before setters', mutation => {
    const h = domFixture(); const before = inspectFixtureForm(h.state, null);
    const name = h.form.elements.namedItem('name') as HTMLInputElement;
    if (mutation === 'hidden') name.hidden = true;
    if (mutation === 'disabled') name.disabled = true;
    if (mutation === 'overlay') h.doc.elementFromPoint = () => h.doc.body;
    if (mutation === 'password') name.type = 'password';
    if (mutation === 'otp') name.autocomplete = 'one-time-code';
    if (mutation === 'passport') name.id = 'passport-number';
    if (mutation === 'file') name.type = 'file';
    if (mutation === 'override') h.form.querySelector('button')!.setAttribute('formaction', 'http://other.test/');
    if (mutation === 'added') h.form.appendChild(h.doc.createElement('input'));
    if (mutation === 'replaced') name.replaceWith(name.cloneNode(true));
    if (mutation === 'action') h.form.action = 'http://other.test/';
    if (mutation === 'method') h.form.method = 'get';
    const fields = before.fields.map(f => ({ fieldRef: f.fieldRef, label: f.label, inputKind: f.inputKind,
      value: 'FAKE-MUST-NOT-WRITE', source: 'fake_profile' as const, classification: f.classification }));
    expect(() => inspectFixtureForm(h.state, { expected: before, fields })).toThrow('unsupported');
    expect(name.value).not.toBe('FAKE-MUST-NOT-WRITE'); h.dom.window.close();
  });
});
