import type { FillPlan, Preview } from '../contract.js';
import { digest, equal, fail, MAX_AGE_MS, secretShaped, validateSnapshot, type FormSnapshot } from '../forms/model.js';

/** Only this redacted value may be returned to a planner/chat/log renderer. */
export function buildPreview(plan: FillPlan, snapshot: FormSnapshot, previewId: string, now: number): Preview {
  validateSnapshot(snapshot);
  const withoutDigest: Omit<Preview, 'digest'> = {
    schemaVersion: 1, previewId, planId: plan.planId, scope: structuredClone(plan.scope),
    documentVersion: snapshot.target.documentVersion, observedAt: new Date(now).toISOString(),
    expiresAt: new Date(Math.min(Date.parse(plan.expiresAt), now + MAX_AGE_MS)).toISOString(),
    merchantOrigin: new URL(snapshot.actionUrl).origin,
    fields: snapshot.fields.map(field => {
      const planned = plan.fields.find(f => f.fieldRef === field.fieldRef);
      const value = planned?.value ?? field.value;
      const redacted = field.classification !== 'public' || field.inputKind === 'text' || secretShaped(value);
      return { fieldRef: field.fieldRef, label: field.label,
        displayValue: redacted ? '[masked]' : field.inputKind === 'checkbox'
          ? value === 'true' ? field.checkboxValue! : 'false (not submitted)' : value,
        redacted };
    }),
    // The frozen contract has no action/method properties: keep both in its summary.
    actionSummary: `${snapshot.method} ${snapshot.actionUrl}`,
    total: structuredClone(snapshot.total), mismatches: [], screenshotRef: null,
  };
  return { ...withoutDigest, digest: digest(withoutDigest) };
}
export function verifyPreview(preview: Preview, plan: FillPlan, now: number): void {
  const { digest: claimed, ...rest } = preview;
  if (claimed !== digest(rest) || preview.planId !== plan.planId || !equal(preview.scope, plan.scope)
    || preview.documentVersion !== plan.target.documentVersion
    || preview.mismatches.length || now >= Date.parse(preview.expiresAt)
    || now < Date.parse(preview.observedAt) || Date.parse(preview.expiresAt) - Date.parse(preview.observedAt) > MAX_AGE_MS
    || now >= Date.parse(plan.expiresAt)) fail('stale_preview');
}
