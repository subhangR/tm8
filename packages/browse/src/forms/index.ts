import type { ApprovalView, FillPlan, Preview, Scope, Target, UserAnswer, UserQuestion } from '../contract.js';
import { ChoiceLoop, type FixtureOwner, type QuestionCopy } from '../interaction/index.js';
import { buildPreview, verifyPreview } from '../preview/index.js';
import { digest, equal, fail, FormError, MAX_AGE_MS, newId, reference, text, validateScope, validateSnapshot, validateValue,
  type FillGuards, type FormAdapter, type FormSnapshot } from './model.js';

export type { FormAdapter, FormSnapshot, DetectedField, FillGuards } from './model.js';
export { FormError } from './model.js';
export interface SyntheticProfile { kind: 'synthetic_fixture'; values: Record<string, string> }
export type PlanResult = { state: 'needs_input'; questions: UserQuestion[] }
  | { state: 'ready'; planId: string; preview: Preview };
interface StoredPlan { plan: FillPlan; snapshot: FormSnapshot; preview: Preview; applied: boolean }
/** Executor-injected bridge registers an exact intent, then requests B2's gate. No submit operation. */
export interface FormApprovalPort {
  request(plan: FillPlan, preview: Preview, actual: FormSnapshot): ApprovalView | Promise<ApprovalView>;
}

/** Executor-owned lifetime store. Exact fake values remain private; return redacted previews + opaque IDs only. */
export class FormSession {
  private readonly plans = new Map<string, StoredPlan>();
  private readonly answers = new Map<string, string>();
  private readonly questions: ChoiceLoop;
  private observation: string | null = null;
  private closed = false;
  private readonly scope: Scope;
  private readonly target: Target;
  constructor(scope: Scope, target: Target, private readonly adapter: FormAdapter,
    private readonly guards: FillGuards, copy: QuestionCopy,
    private readonly now: () => number = Date.now, private readonly id: () => string = newId) {
    validateScope(scope);
    this.scope = structuredClone(scope); this.target = structuredClone(target);
    this.questions = new ChoiceLoop(this.scope, copy, now, id);
  }
  private async read(operationId: string): Promise<FormSnapshot> {
    if (this.closed) fail('outside_task');
    reference(operationId);
    let snapshot: FormSnapshot;
    try {
      await this.guards.authorize(this.scope, operationId, this.target);
      snapshot = await this.adapter.read();
    } catch (error) { if (error instanceof FormError) throw error; return fail('unsupported'); }
    validateSnapshot(snapshot);
    if (!equal(snapshot.target, this.target)) fail('stale_preview');
    return structuredClone(snapshot);
  }
  async plan(operationId: string, profile: SyntheticProfile, taskIntentRevision = 1): Promise<PlanResult> {
    this.plans.clear();
    reference(operationId);
    if (!operationId || Object.keys(profile).sort().join(',') !== 'kind,values'
      || profile.kind !== 'synthetic_fixture' || !profile.values || Array.isArray(profile.values)
      || typeof profile.values !== 'object' || Object.keys(profile.values).length > 200
      || !Number.isSafeInteger(taskIntentRevision) || taskIntentRevision < 1) fail('unsupported');
    if (Buffer.byteLength(JSON.stringify(profile)) > 256 * 1024) fail('unsupported');
    const snapshot = await this.read(operationId);
    const observation = digest(snapshot);
    if (this.observation !== observation) { this.questions.clear(); this.answers.clear(); }
    this.observation = observation;
    for (const [name, value] of Object.entries(profile.values)) {
      if (!snapshot.fields.some(field => field.name === name)) fail('unsupported');
      text(value);
    }
    const missing: UserQuestion[] = [];
    const fields = snapshot.fields.map(field => {
      const answer = this.answers.get(field.fieldRef);
      const value = answer ?? (Object.hasOwn(profile.values, field.name) ? profile.values[field.name]! : field.value);
      // Missing user choices stay explicit; no invented dates, seats, sizes or options.
      if (field.required && (!value || (field.inputKind === 'checkbox' && value !== 'true'))) {
        missing.push(this.questions.ask(field, observation));
      } else validateValue(field, value);
      return { fieldRef: field.fieldRef, label: field.label, inputKind: field.inputKind, value,
        source: answer === undefined ? 'fake_profile' as const : 'user' as const, classification: field.classification };
    });
    if (missing.length) return { state: 'needs_input', questions: missing.slice(0, 1) };
    const now = this.now();
    const plan: FillPlan = { schemaVersion: 1, planId: this.id(), scope: structuredClone(this.scope), operationId,
      taskIntentRevision, target: structuredClone(this.target), formActionUrl: snapshot.actionUrl,
      method: snapshot.method, fields, submit: false,
      createdAt: new Date(now).toISOString(), expiresAt: new Date(now + MAX_AGE_MS).toISOString() };
    const preview = buildPreview(plan, snapshot, this.id(), now);
    this.plans.set(plan.planId, { plan, snapshot, preview, applied: false });
    return { state: 'ready', planId: plan.planId, preview: structuredClone(preview) };
  }
  async answer(owner: FixtureOwner, answer: UserAnswer, operationId: string): Promise<void> {
    const snapshot = await this.read(operationId);
    const observation = digest(snapshot);
    if (this.observation !== observation) fail('stale_preview');
    const resolved = this.questions.answer(owner, answer, observation);
    this.answers.set(resolved.fieldRef, resolved.value);
    // A changed user choice can never reuse an existing preview/approval intent.
    this.plans.clear();
  }
  private stored(planId: string, previewId: string): StoredPlan {
    if (this.closed) fail('outside_task');
    const stored = this.plans.get(planId);
    if (!stored || stored.preview.previewId !== previewId) fail('stale_preview');
    verifyPreview(stored.preview, stored.plan, this.now());
    return stored;
  }
  async apply(planId: string, previewId: string): Promise<{ planId: string; appliedFieldRefs: string[]; outcome: 'filled' }> {
    const stored = this.stored(planId, previewId);
    if (stored.applied) fail('stale_preview');
    try { return await this.guards.withEffectsBlocked(async () => {
      const snapshot = await this.read(stored.plan.operationId);
      this.stored(planId, previewId);
      if (!equal(snapshot, stored.snapshot)) fail('stale_preview');
      try { await this.guards.audit({ scope: structuredClone(this.scope), operationId: stored.plan.operationId,
        kind: 'fill', tier: 1, fieldRefs: stored.plan.fields.map(field => field.fieldRef) }); }
      catch { return fail('audit_unavailable'); }
      // Prevent concurrent/retried applies from producing a second write, including after an uncertain failure.
      if (stored.applied) fail('stale_preview');
      stored.applied = true;
      await this.adapter.write(snapshot, stored.plan.fields);
      return { planId, appliedFieldRefs: stored.plan.fields.map(field => field.fieldRef), outcome: 'filled' };
    }); } catch (error) { if (error instanceof FormError) throw error; return fail('unsupported'); }
  }
  /** B2 first registers the exact immutable intent; this method only requests its Tier-2 review. */
  async requestApproval(planId: string, previewId: string, bridge: FormApprovalPort): Promise<ApprovalView> {
    const stored = this.stored(planId, previewId);
    if (!stored.applied || this.now() - Date.parse(stored.preview.observedAt) > 30_000) fail('stale_preview');
    const actual = await this.read(stored.plan.operationId);
    const expected = structuredClone(stored.snapshot);
    for (const field of expected.fields) field.value = stored.plan.fields.find(f => f.fieldRef === field.fieldRef)!.value;
    if (!equal(actual, expected)) fail('approval_mismatch');
    this.stored(planId, previewId);
    return bridge.request(structuredClone(stored.plan), structuredClone(stored.preview), actual);
  }
  close(): void { this.closed = true; this.plans.clear(); this.answers.clear(); this.questions.clear(); this.observation = null; }
}
