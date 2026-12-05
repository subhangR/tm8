import type { ActionPayload, ApprovalRequest, ApprovalView, FillPlan, Preview } from '../contract.js';
import type { IntentSnapshot } from '../approval.js';
import type { OutboundRequest } from '../egress.js';
import type { FormApprovalPort } from './index.js';
import { digest, equal, fail, newId, validateMoney, validateSnapshot, type FormSnapshot } from './model.js';

export type ApprovedDetails = Omit<ActionPayload, 'taskIntentRevision' | 'formFields' | 'form' | 'previewId' | 'previewDigest'>;
export type FormIntent = IntentSnapshot;
export interface FormIntentRegistrar { register(intent: FormIntent): string }
export interface GateRequest { request(input: ApprovalRequest): ApprovalView | Promise<ApprovalView> }

/** Exact supported POST template, compatible with B2 EgressPolicy.reserveAction. Never sends it. */
export function fixtureFormRequest(actual: FormSnapshot): OutboundRequest {
  validateSnapshot(actual);
  if (actual.method !== 'POST' || actual.enctype !== 'application/x-www-form-urlencoded') fail('unsupported');
  const body = new URLSearchParams();
  for (const field of actual.fields) {
    if (field.inputKind === 'checkbox' && field.value !== 'true') continue;
    body.append(field.name, field.inputKind === 'checkbox' ? field.checkboxValue! : field.value);
  }
  if (Buffer.byteLength(body.toString()) > 256 * 1024) fail('unsupported');
  return { url: actual.actionUrl, method: actual.method, body: body.toString(),
    contentType: 'application/x-www-form-urlencoded' };
}

/** Trusted executor composition, never constructed from model/DOM-provided commercial details. */
export class FormApprovalBridge implements FormApprovalPort {
  constructor(private readonly details: (plan: FillPlan) => ApprovedDetails,
    private readonly intents: FormIntentRegistrar, private readonly gate: GateRequest) {}
  request(plan: FillPlan, preview: Preview, actual: FormSnapshot): ApprovalView | Promise<ApprovalView> {
    const details = structuredClone(this.details(structuredClone(plan)));
    // Agent payments remain unsupported, even if a caller provides a fake approved template.
    if (details.kind === 'pay' || !actual.total || !equal(actual.total, preview.total)
      || !equal(actual.total, details.total) || details.merchant.origin !== preview.merchantOrigin) fail('approval_mismatch');
    validateMoney(details.total);
    const request = fixtureFormRequest(actual);
    const action: ActionPayload = {
      ...details, taskIntentRevision: plan.taskIntentRevision,
      formFields: actual.fields.filter(field => field.inputKind !== 'checkbox' || field.value === 'true')
        .map(field => ({ fieldRef: field.fieldRef, label: field.label,
          value: field.inputKind === 'checkbox' ? field.checkboxValue! : field.value })),
      form: { target: structuredClone(plan.target), actionUrl: plan.formActionUrl, method: plan.method,
        semanticPayloadDigest: digest(request.body), requestTemplateDigest: digest(request) },
      previewId: preview.previewId, previewDigest: preview.digest,
    };
    const intentId = this.intents.register({ action, observedAt: Date.parse(preview.observedAt),
      previewExpiresAt: Date.parse(preview.expiresAt), currentDocument: true });
    return this.gate.request({ operationId: plan.operationId, purpose: 'action', intentId, proposedOrigin: null });
  }
}

/** Task-local immutable fixture store for B2's injected intent lookup; close on browser cleanup. */
export class FixtureFormIntentStore implements FormIntentRegistrar {
  private readonly intents = new Map<string, FormIntent>();
  private readonly fingerprints = new Map<string, string>();
  register(intent: FormIntent): string {
    const fingerprint = digest(intent);
    const previous = this.fingerprints.get(fingerprint);
    if (previous) return previous;
    const id = newId(); this.intents.set(id, structuredClone(intent)); this.fingerprints.set(fingerprint, id); return id;
  }
  get(id: string): FormIntent { const intent = this.intents.get(id); if (!intent) fail('outside_task'); return structuredClone(intent); }
  clear(): void { this.intents.clear(); this.fingerprints.clear(); }
}
