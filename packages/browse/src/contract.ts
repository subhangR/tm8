// Frozen B1 logical interfaces, 396319e85. Runtime validation is in schema.ts.
export type Id = string;
export type Instant = string;
export type Origin = string;
export type Digest = string; // "sha256:" + 64 lowercase hexadecimal digits
export type ActionTier = 0 | 1 | 2;
export type ActionKind =
  | "navigate"
  | "read"
  | "search"
  | "fill"
  | "select"
  | "preview"
  | "submit"
  | "book"
  | "pay";
export interface Scope {
  ownerId: Id;
  taskId: Id;
  sessionId: Id;
  jobId: Id;
  policyVersion: number;
}
export interface Target {
  documentId: Id;
  documentVersion: number;
  frameOrigin: Origin;
  elementRef: Id | null;
  formRef: Id | null;
}
export interface PolicyRequest {
  schemaVersion: 1;
  operationId: Id;
  kind: ActionKind;
  target: Target | null;
  destinationUrl: string | null;
  fillPlanId: Id | null;
  previewId: Id | null;
  intentId: Id | null;
}
export type ReasonCode =
  | "outside_task"
  | "origin_not_allowed"
  | "unsafe_origin"
  | "private_network"
  | "unsupported"
  | "sensitive_field"
  | "stale_preview"
  | "approval_required"
  | "approval_mismatch"
  | "approval_expired"
  | "approval_consumed"
  | "user_declined"
  | "revoked"
  | "audit_unavailable"
  | "handoff_required"
  | "rate_limited";
export type PolicyDecision =
  | {
      decision: "allow";
      tier: ActionTier;
      decisionId: Id;
      expiresAt: Instant;
    }
  | {
      decision: "ask";
      tier: ActionTier;
      reason: ReasonCode;
      questionId: Id;
    }
  | {
      decision: "deny";
      tier: ActionTier;
      reason: ReasonCode;
    }
  | {
      decision: "handoff";
      tier: ActionTier;
      questionId: Id;
    };
export interface Money {
  minorUnits: string;
  currency: string;
  exponent: number;
}
export interface Item {
  itemRef: Id;
  description: string;
  variant: string;
  quantity: number;
  unitPrice: Money;
  lineTotal: Money;
}
export interface Delivery {
  recipient: string;
  addressLines: string[];
  locality: string;
  region: string;
  postalCode: string;
  countryCode: string;
  method: string;
  expectedWindow: string;
}
export interface Traveller {
  travellerRef: Id;
  fullName: string;
  category: "adult" | "child" | "infant";
}
export interface Journey {
  serviceRef: string;
  from: string;
  to: string;
  startsAt: string;
  endsAt: string;
  timeZone: string;
  cabinOrRoom: string;
  fareOrRate: string;
  cancellationTerms: string;
}
export interface FormBinding {
  target: Target;
  actionUrl: string;
  method: "GET" | "POST";
  semanticPayloadDigest: Digest;
  requestTemplateDigest: Digest;
}
export interface ActionPayload {
  actionId: Id;
  actionRevision: number;
  taskIntentRevision: number;
  optionId: Id | null;
  kind: "submit" | "book" | "pay";
  merchant: {
    displayName: string;
    origin: Origin;
  };
  items: Item[];
  total: Money;
  subtotal: Money;
  taxes: Money;
  fees: Money;
  discounts: Money;
  delivery: Delivery | null;
  travellers: Traveller[];
  journeys: Journey[];
  contact: {
    name: string;
    email: string;
    phone: string;
  } | null;
  // Covers remaining approved nonsecret form fields, including recipients/destinations.
  formFields: {
    fieldRef: Id;
    label: string;
    value: string;
  }[];
  terms: string[];
  form: FormBinding;
  previewId: Id;
  previewDigest: Digest;
}
export interface OriginPayload {
  origin: Origin;
  purpose: string;
  role: "navigation" | "asset" | "api";
}
export interface ApprovalBinding {
  schemaVersion: 1;
  scope: Scope;
  approvalId: Id;
  operationId: Id;
  requestedBy: Id;
  createdAt: Instant;
  expiresAt: Instant;
  purpose: "action" | "origin";
  action: ActionPayload | null;
  origin: OriginPayload | null;
}
export type ApprovalState =
  | "pending"
  | "approved"
  | "denied"
  | "expired"
  | "consumed";
export interface ApprovalRecord {
  binding: ApprovalBinding;
  intentHash: Digest;
  state: ApprovalState;
  decidedBy: Id | null;
  decidedAt: Instant | null;
  consumedAt: Instant | null;
  executionId: Id | null;
}
// Planner-visible metadata; the exact binding remains owner/executor-only.
export interface ApprovalView {
  approvalId: Id;
  intentHash: Digest;
  state: ApprovalState;
  expiresAt: Instant;
  questionId: Id;
}
export interface ApprovalRequest {
  operationId: Id;
  purpose: "action" | "origin";
  intentId: Id | null;
  proposedOrigin: OriginPayload | null;
}
export interface ApprovalAnswer {
  approvalId: Id;
  intentHash: Digest;
  questionId: Id;
}
export interface ApprovalConsume {
  approvalId: Id;
  operationId: Id;
  intentHash: Digest;
  decisionId: Id;
}
export interface ExecutionResult {
  executionId: Id;
  operationId: Id;
  outcome: "reserved" | "succeeded" | "failed" | "unknown";
  resultRef: Id | null;
  reason: ReasonCode | null;
}
export interface FillField {
  fieldRef: Id;
  label: string;
  inputKind: "text" | "select" | "checkbox" | "date";
  value: string;
  source: "user" | "fake_profile";
  classification: "public" | "synthetic_personal";
}
export interface FillPlan {
  schemaVersion: 1;
  planId: Id;
  scope: Scope;
  operationId: Id;
  taskIntentRevision: number;
  target: Target;
  formActionUrl: string;
  method: "GET" | "POST";
  fields: FillField[];
  submit: false;
  createdAt: Instant;
  expiresAt: Instant;
}
export interface Preview {
  schemaVersion: 1;
  previewId: Id;
  planId: Id;
  scope: Scope;
  documentVersion: number;
  observedAt: Instant;
  expiresAt: Instant;
  merchantOrigin: Origin;
  fields: {
    fieldRef: Id;
    label: string;
    displayValue: string;
    redacted: boolean;
  }[];
  actionSummary: string;
  total: Money | null;
  mismatches: {
    code: string;
    fieldRef: Id | null;
    expected: string;
    actual: string;
  }[];
  screenshotRef: Id | null;
  digest: Digest;
}
export type QuestionKind =
  | "missing_detail"
  | "choice"
  | "origin_approval"
  | "action_approval"
  | "handoff";
export interface UserQuestion {
  schemaVersion: 1;
  questionId: Id;
  scope: Scope;
  kind: QuestionKind;
  prompt: string;
  requiredFields: string[];
  options: {
    optionId: Id;
    label: string;
  }[];
  approvalId: Id | null;
  intentHash: Digest | null;
  previewId: Id | null;
  handoff: {
    reason: "captcha" | "verification" | "payment" | "unsupported";
    takeoverRef: Id;
    expiresAt: Instant;
  } | null;
  createdAt: Instant;
  expiresAt: Instant;
}
export interface UserAnswer {
  questionId: Id;
  optionId: Id | null;
  text: string | null;
}
export interface ActionLogRecord {
  schemaVersion: 1;
  eventId: Id;
  sequence: number;
  timestamp: Instant;
  scope: Scope;
  actor: "planner" | "executor" | "owner" | "system";
  operationId: Id;
  kind: ActionKind | "approval" | "origin" | "handoff" | "cleanup";
  tier: ActionTier | null;
  decisionId: Id | null;
  approvalId: Id | null;
  // Keyed audit correlation; do not publish raw digests of personal field values.
  bindingRef: Id | null;
  intentCorrelation: string | null;
  origin: Origin | null;
  fieldRefs: Id[];
  outcome:
    | "requested"
    | "allowed"
    | "denied"
    | "consumed"
    | "succeeded"
    | "failed"
    | "unknown"
    | "expired";
  reason: ReasonCode | null;
  evidenceRefs: Id[];
  redaction: {
    version: 1;
    applied: true;
    withheld: boolean;
  };
}
