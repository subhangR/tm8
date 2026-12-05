import type { ElementHandle, JSHandle } from 'playwright-core';
import type { FillField, Target } from '../contract.js';
import { equal, fail, newId, validateSnapshot, type FormAdapter, type FormSnapshot } from './model.js';

export interface FixtureFieldSpec { label: string; classification: FillField['classification'] }
interface CaptureOptions { target: Target; refPrefix: string; fields: Record<string, FixtureFieldSpec> }
export interface CapturedForm {
  form: HTMLFormElement; controls: Element[]; options: CaptureOptions;
}
/** @internal Runs in the fixture browser. Keep self-contained for Playwright serialization. */
export function captureFixtureForm(form: HTMLFormElement, options: CaptureOptions): CapturedForm {
  return { form, controls: Array.from(form.elements), options };
}
/** @internal Runs atomically in the browser; no events, focus, keys, click or submit. */
export function inspectFixtureForm(state: CapturedForm, write: { expected: FormSnapshot; fields: FillField[] } | null): FormSnapshot {
  const { form, controls, options } = state;
  const refuse = (): never => { throw new Error('unsupported'); };
  const win = form.ownerDocument.defaultView;
  if (!win || !form.isConnected || Array.from(form.elements).length !== controls.length
    || Array.from(form.elements).some((element, index) => element !== controls[index])) refuse();
  const snapshot: FormSnapshot = {
    target: options.target, topOrigin: win!.location.origin, actionUrl: form.action,
    method: form.method.toUpperCase() as 'GET' | 'POST', enctype: form.enctype, fields: [], submitters: [], total: null,
  };
  // The MVP never fills an iframe, including same-origin nested frames.
  if (win!.top !== win) refuse();
  const total = form.querySelector<HTMLElement>('[data-fixture-total]');
  if (total) snapshot.total = { minorUnits: total.dataset.fixtureTotal ?? '',
    currency: total.dataset.currency ?? '', exponent: Number(total.dataset.exponent) };
  for (const [index, element] of controls.entries()) {
    if (element.tagName === 'OUTPUT' || element.tagName === 'FIELDSET') continue;
    if (!['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(element.tagName)) refuse();
    const control = element as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement;
    const type = control.type.toLowerCase();
    if (type === 'submit' || type === 'image') {
      snapshot.submitters.push({ actionUrl: control.getAttribute('formaction') === null ? form.action
        : (control as HTMLButtonElement).formAction,
      method: control.getAttribute('formmethod') === null ? snapshot.method
        : (control as HTMLButtonElement).formMethod.toUpperCase(), name: control.name, value: control.value });
      continue;
    }
    if (element.tagName === 'BUTTON' || type === 'button' || type === 'reset') continue;
    const spec = Object.hasOwn(options.fields, control.name) ? options.fields[control.name] : undefined;
    const hints = [control.name, control.id, control.getAttribute('autocomplete') ?? '',
      control.getAttribute('aria-label') ?? '', ...(Array.from((control as HTMLInputElement).labels ?? []).map(l => l.textContent ?? ''))].join(' ');
    const sensitive = type === 'password' || type === 'file'
      || /password|passcode|otp|one.time|credit|card|cc-|cvv|cvc|api.?key|secret|token|passport|document|national.?id|ssn/i.test(hints);
    const style = win!.getComputedStyle(control);
    const rect = control.getBoundingClientRect();
    const hit = form.ownerDocument.elementFromPoint?.(rect.left + rect.width / 2, rect.top + rect.height / 2);
    const hidden = type === 'hidden' || control.hidden || !!control.closest('[hidden],[inert],[aria-hidden="true"]')
      || style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity || '1') === 0
      || rect.width <= 0 || rect.height <= 0;
    const inputKind = element.tagName === 'SELECT' ? 'select' : type === 'checkbox' ? 'checkbox' : type === 'date' ? 'date' : 'text';
    snapshot.fields.push({ fieldRef: `${options.refPrefix}.${index}`, name: control.name,
      label: spec?.label ?? 'Unsupported field', inputKind,
      value: type === 'checkbox' ? String((control as HTMLInputElement).checked) : control.value,
      checkboxValue: type === 'checkbox' ? control.value : null,
      required: 'required' in control && control.required,
      classification: spec?.classification ?? 'synthetic_personal',
      options: element.tagName === 'SELECT' ? Array.from((control as HTMLSelectElement).options)
        .filter(option => !option.disabled && !(option.parentElement?.tagName === 'OPTGROUP' && (option.parentElement as HTMLOptGroupElement).disabled))
        .map(option => ({ value: option.value, label: option.label })) : [],
      hidden, disabled: control.matches(':disabled'), readOnly: 'readOnly' in control && control.readOnly,
      covered: !hit || !(hit === control || control.contains(hit)), sensitive,
      unsupported: !spec || !control.name || (element.tagName === 'SELECT' && (control as HTMLSelectElement).multiple)
        || (element.tagName === 'INPUT' && !['text', 'email', 'tel', 'date', 'checkbox'].includes(type)),
    });
  }
  if (write) {
    // Reject every mismatch before touching any field. Object order comes from this same function.
    if (JSON.stringify(snapshot) !== JSON.stringify(write.expected)
      || write.fields.length !== snapshot.fields.length) refuse();
    const setters: (() => void)[] = [];
    for (const field of write.fields) {
      const detected = snapshot.fields.find(f => f.fieldRef === field.fieldRef);
      if (!detected || detected.hidden || detected.disabled || detected.covered || detected.readOnly || detected.sensitive || detected.unsupported) refuse();
      const index = Number(field.fieldRef.slice(field.fieldRef.lastIndexOf('.') + 1));
      const control = controls[index] as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
      const property = field.inputKind === 'checkbox' ? 'checked' : 'value';
      const prototype = control.tagName === 'SELECT' ? win!.HTMLSelectElement.prototype
        : control.tagName === 'TEXTAREA' ? win!.HTMLTextAreaElement.prototype : win!.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(prototype, property)?.set;
      if (!setter) refuse();
      setters.push(() => setter!.call(control, property === 'checked' ? field.value === 'true' : field.value));
    }
    for (const set of setters) set();
  }
  return snapshot;
}

/** Explicitly supported synthetic fixture DOM only; not an arbitrary-site adapter. */
export class FixtureDomAdapter implements FormAdapter {
  private constructor(private readonly handle: JSHandle<CapturedForm>) {}
  static async attach(form: ElementHandle<HTMLFormElement>, target: Target, fields: Record<string, FixtureFieldSpec>): Promise<FixtureDomAdapter> {
    const handle = await form.evaluateHandle(captureFixtureForm, { target: structuredClone(target),
      refPrefix: newId(), fields: structuredClone(fields) });
    return new FixtureDomAdapter(handle);
  }
  async read(): Promise<FormSnapshot> {
    try {
      const snapshot = await this.handle.evaluate(inspectFixtureForm, null);
      validateSnapshot(snapshot);
      return snapshot;
    } catch { return fail('unsupported'); }
  }
  async write(expected: FormSnapshot, fields: FillField[]): Promise<void> {
    try {
      const snapshot = await this.handle.evaluate(inspectFixtureForm, { expected, fields });
      if (!equal(snapshot, expected)) fail('stale_preview');
    } catch { fail('stale_preview'); }
  }
  async close(): Promise<void> { await this.handle.dispose(); }
}
