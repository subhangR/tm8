import { createHash, randomUUID } from 'node:crypto';
import type { FillField, Money, Scope, Target } from '../contract.js';

export class FormError extends Error {
  constructor(readonly code: 'unsupported' | 'sensitive_field' | 'stale_preview' | 'approval_mismatch' | 'missing_detail' | 'outside_task' | 'audit_unavailable') {
    // Errors never contain page text or values.
    super(code);
  }
}
export function fail(code: FormError['code']): never { throw new FormError(code); }
export const newId = (): string => randomUUID();
export const MAX_AGE_MS = 300_000;
export function secretShaped(value: string): boolean {
  return /password|passcode|one.time.code|api.?key|secret|token|canary|\b(?:otp|cvv|cvc)\b/i.test(value)
    || /(?:\d[ -]?){13,19}/.test(value);
}
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(',')}}`;
  }
  const encoded = JSON.stringify(value);
  if (encoded === undefined) return fail('unsupported');
  return encoded;
}
export const digest = (value: unknown): string => `sha256:${createHash('sha256').update(canonical(value)).digest('hex')}`;
export const equal = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b);
export function text(value: unknown, max = 8192): asserts value is string {
  if (typeof value !== 'string' || Buffer.byteLength(value) > max || /[\u0000-\u001f\u007f\ud800-\udfff]/u.test(value)) fail('unsupported');
}
export function reference(value: unknown): asserts value is string {
  text(value, 128);
  if (!/^[A-Za-z0-9_:.-]+$/.test(value) || secretShaped(value)) fail('unsupported');
}
export function fixtureUrl(value: string): URL {
  text(value, 4096);
  let url: URL;
  try { url = new URL(value); } catch { return fail('unsupported'); }
  // Action paths are displayed verbatim in detailed previews. Only static ASCII
  // fixture paths are supported; refuse secret-shaped values and encoded aliases.
  if (secretShaped(url.hostname) || secretShaped(url.pathname)) fail('sensitive_field');
  if (url.protocol !== 'http:' || url.port || url.username || url.password || url.search || url.hash
    || !/^[a-z0-9-]+\.test$/.test(url.hostname) || url.hostname.includes('xn--')
    || !/^\/[A-Za-z0-9/_.-]*$/.test(url.pathname)
    || value !== url.href) fail('unsupported');
  return url;
}
export function validateScope(scope: Scope): void {
  if (Object.keys(scope).sort().join(',') !== 'jobId,ownerId,policyVersion,sessionId,taskId') fail('outside_task');
  for (const key of ['ownerId', 'taskId', 'sessionId', 'jobId'] as const) {
    reference(scope[key]);
  }
  if (!Number.isSafeInteger(scope.policyVersion) || scope.policyVersion < 1) fail('outside_task');
}
export interface DetectedField {
  fieldRef: string; name: string; label: string;
  inputKind: FillField['inputKind']; value: string; required: boolean;
  classification: FillField['classification'];
  options: { value: string; label: string }[];
  checkboxValue: string | null;
  hidden: boolean; disabled: boolean; readOnly: boolean; covered: boolean;
  sensitive: boolean; unsupported: boolean;
}
export interface FormSnapshot {
  target: Target; topOrigin: string; actionUrl: string; method: 'GET' | 'POST'; enctype: string;
  fields: DetectedField[];
  /** Includes all submitters and their overrides, even though fill never clicks one. */
  submitters: { actionUrl: string; method: string; name: string; value: string }[];
  total: Money | null;
}
/** Executor-only adapter. Neither this port nor browser handles reach the planner. */
export interface FormAdapter {
  read(): Promise<FormSnapshot>;
  /** Must compare identity and snapshot again in the same DOM turn as the setters. */
  write(expected: FormSnapshot, fields: FillField[]): Promise<void>;
}
export interface FillGuards {
  /** Independent trusted transport denies ALL requests (including GET/beacon/socket/navigation), for the entire callback. */
  withEffectsBlocked<T>(operation: () => Promise<T>): Promise<T>;
  authorize(scope: Scope, operationId: string, target: Target): Promise<void>;
  /** Must persist before any setter. Contains references only. Failure denies fill. */
  audit(event: { scope: Scope; operationId: string; kind: 'fill'; tier: 1; fieldRefs: string[] }): Promise<void>;
}
export function validateSnapshot(snapshot: FormSnapshot): void {
  const origin = fixtureUrl(snapshot.actionUrl).origin;
  reference(snapshot.target.documentId);
  if (snapshot.target.formRef !== null) reference(snapshot.target.formRef);
  if (snapshot.target.elementRef !== null) reference(snapshot.target.elementRef);
  if (origin !== snapshot.topOrigin || origin !== snapshot.target.frameOrigin || !snapshot.target.formRef
    || !snapshot.target.documentId || !Number.isSafeInteger(snapshot.target.documentVersion)
    || snapshot.target.documentVersion < 1) fail('unsupported');
  if (!['GET', 'POST'].includes(snapshot.method) || snapshot.enctype !== 'application/x-www-form-urlencoded'
    || snapshot.fields.length > 200) fail('unsupported');
  const refs = new Set<string>();
  const names = new Set<string>();
  for (const field of snapshot.fields) {
    reference(field.fieldRef); text(field.name, 128); text(field.label, 256); text(field.value);
    if (!field.fieldRef || !field.name || refs.has(field.fieldRef) || names.has(field.name)) fail('unsupported');
    refs.add(field.fieldRef); names.add(field.name);
    if (field.sensitive) fail('sensitive_field');
    if (secretShaped(field.label)) fail('sensitive_field');
    if (field.inputKind === 'checkbox' && !['on', 'true', 'yes', '1'].includes(field.checkboxValue ?? '')) fail('unsupported');
    if (field.hidden || field.disabled || field.readOnly || field.covered || field.unsupported) fail('unsupported');
    if (!['text', 'select', 'checkbox', 'date'].includes(field.inputKind)
      || !['public', 'synthetic_personal'].includes(field.classification) || field.options.length > 200) fail('unsupported');
    for (const option of field.options) {
      text(option.value); text(option.label, 256);
      if (secretShaped(option.value) || secretShaped(option.label)) fail('sensitive_field');
    }
    if (new Set(field.options.map(o => o.value)).size !== field.options.length) fail('unsupported');
  }
  for (const button of snapshot.submitters) {
    // Override/name-bearing submit buttons need a dedicated reviewed adapter.
    if (button.actionUrl !== snapshot.actionUrl || button.method !== snapshot.method || button.name) fail('unsupported');
  }
  if (snapshot.total) validateMoney(snapshot.total);
}
export function validateMoney(money: Money): void {
  // Fixture currencies supported by this adapter. No implicit currency or zero-price default.
  const exponents: Record<string, number> = { USD: 2, INR: 2, EUR: 2, GBP: 2, JPY: 0 };
  if (!/^(0|[1-9][0-9]{0,23})$/.test(money.minorUnits) || !Object.hasOwn(exponents, money.currency)
    || exponents[money.currency] !== money.exponent) fail('unsupported');
}
export function validateValue(field: DetectedField, value: string): void {
  text(value);
  if (field.required && (!value || (field.inputKind === 'checkbox' && value !== 'true'))) fail('missing_detail');
  if (field.inputKind === 'select' && !field.options.some(o => o.value === value)) fail('missing_detail');
  if (field.inputKind === 'checkbox' && !['true', 'false'].includes(value)) fail('missing_detail');
  if (field.inputKind === 'date' && value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value))
      || new Date(value).toISOString().slice(0, 10) !== value) fail('missing_detail');
  }
}
