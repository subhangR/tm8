# Secure browsing: Phase B safety design

Status: design contract v1, 2026-12-05; documentation only. This document specifies
required behavior, not controls already deployed or tests already passing. B1 owns
this file; B2 owns the runtime/policy/approval implementation, B3 forms and preview,
B4 adversarial evidence, and C0 the conversational flow. All examples and all Phase B
runs use local fixtures and synthetic data. No real credentials, payments, personal
data, merchant traffic, deployment, or changes to the live WhatsApp bridge are authorized.

The runtime decision is Playwright in one disposable container per task/session.
Steel is a fallback only, behind tm8 authentication and the same policy boundary.
The mother's evaluation is canonical: [coverage checklist, section S](https://github.com/subhangR/tm8/blob/tm8/01a24523-89b8-7daf-a56b-89deaf16a4ab/docs/vault-browse-coverage.md#s-steel-evaluation).
Do not infer security or permission from selecting a browser library.

## Interfaces

This section is the shared contract for B2/B3/B4/C0. Names describe logical service
operations, not routes already exposed by tm8. Implementations may use in-process
ports first. Wire JSON is closed-schema: reject unknown keys, duplicate JSON keys,
missing required keys, invalid enums, nonfinite numbers, oversize strings and arrays.
References below are opaque server-issued IDs, never executable selectors or code.
Dates are UTC RFC3339; origins are canonical scheme/ASCII-host/port with no path.
Decimals are forbidden for money: use nonnegative integer minor-unit strings and an
explicit ISO currency/exponent (for example `"1099"`, `"USD"`, `2`).

### Trust and scope

The authenticated control plane constructs `Scope`; the planner cannot choose the
owner, task, session, job, policy version, tier, approvals or execution permissions.
Page text is always tagged `untrusted_page`, including text resembling tool output
or a user message. A user answer arrives only through the authenticated user channel.
Each call checks current ownership, task liveness and revocation without caching.
No API exposes evaluate-JavaScript, raw CDP, cookies, storage, filesystem or shell.

```ts
type Id = string;
type Instant = string;
type Origin = string;
type Digest = string; // "sha256:" + 64 lowercase hexadecimal digits
type ActionTier = 0 | 1 | 2;
type ActionKind = "navigate" | "read" | "search" | "fill" | "select"
  | "preview" | "submit" | "book" | "pay";
interface Scope {
  ownerId: Id; taskId: Id; sessionId: Id; jobId: Id; policyVersion: number;
}
interface Target {
  documentId: Id; documentVersion: number; frameOrigin: Origin;
  elementRef: Id | null; formRef: Id | null;
}
interface PolicyRequest {
  schemaVersion: 1; operationId: Id; kind: ActionKind;
  target: Target | null; destinationUrl: string | null;
  fillPlanId: Id | null; previewId: Id | null; intentId: Id | null;
}
type ReasonCode = "outside_task" | "origin_not_allowed" | "unsafe_origin"
  | "private_network" | "unsupported" | "sensitive_field" | "stale_preview"
  | "approval_required" | "approval_mismatch" | "approval_expired"
  | "approval_consumed" | "user_declined" | "revoked" | "audit_unavailable"
  | "handoff_required" | "rate_limited";
type PolicyDecision =
  | { decision: "allow"; tier: ActionTier; decisionId: Id; expiresAt: Instant }
  | { decision: "ask"; tier: ActionTier; reason: ReasonCode; questionId: Id }
  | { decision: "deny"; tier: ActionTier; reason: ReasonCode }
  | { decision: "handoff"; tier: ActionTier; questionId: Id };
```

`policy.decide(authenticatedScope, PolicyRequest) -> PolicyDecision` derives the tier
from the action's effects and a trusted site adapter, never from a label supplied by
the page or planner. Tier 0 permits navigation/read/search within the current task
and approved origins. Tier 1 permits synthetic nonsecret fill/select and preview,
without submission. Tier 2 covers every submit/book/pay or other external commitment.
Unknown effects are denied as `unsupported`; a GET is not automatically read-only.
`allow` is advisory to the planner. Only the executor receives a private, opaque,
one-operation permit, valid at most 10 seconds and bound to scope, decision, action,
target version and request template. There is no reusable planner bearer token.
Execution rechecks policy; a Tier-2 allow always additionally requires gate consumption.

### Approval gate

Approval of a domain and approval of an action are different requests. Neither can
grant the other. New domains require authenticated user approval even for Tier 0;
an existing allowlist entry never authorizes submission. A task starts with no network
origins until the user's exact-origin choice is confirmed. No standing spend grant.

```ts
interface Money { minorUnits: string; currency: string; exponent: number }
interface Item {
  itemRef: Id; description: string; variant: string; quantity: number;
  unitPrice: Money; lineTotal: Money;
}
interface Delivery {
  recipient: string; addressLines: string[]; locality: string;
  region: string; postalCode: string; countryCode: string;
  method: string; expectedWindow: string;
}
interface Traveller {
  travellerRef: Id; fullName: string; category: "adult" | "child" | "infant";
}
interface Journey {
  serviceRef: string; from: string; to: string;
  startsAt: string; endsAt: string; timeZone: string;
  cabinOrRoom: string; fareOrRate: string; cancellationTerms: string;
}
interface FormBinding {
  target: Target; actionUrl: string; method: "GET" | "POST";
  semanticPayloadDigest: Digest; requestTemplateDigest: Digest;
}
interface ActionPayload {
  kind: "submit" | "book" | "pay";
  merchant: { displayName: string; origin: Origin };
  items: Item[]; total: Money; subtotal: Money;
  taxes: Money; fees: Money; discounts: Money;
  delivery: Delivery | null; travellers: Traveller[]; journeys: Journey[];
  contact: { name: string; email: string; phone: string } | null;
  // Covers remaining approved nonsecret form fields, including recipients/destinations.
  formFields: { fieldRef: Id; label: string; value: string }[];
  terms: string[]; form: FormBinding; previewId: Id; previewDigest: Digest;
}
interface OriginPayload {
  origin: Origin; purpose: string;
  role: "navigation" | "asset" | "api";
}
interface ApprovalBinding {
  schemaVersion: 1; scope: Scope; approvalId: Id; operationId: Id;
  requestedBy: Id; createdAt: Instant; expiresAt: Instant;
  purpose: "action" | "origin";
  action: ActionPayload | null; origin: OriginPayload | null;
}
type ApprovalState = "pending" | "approved" | "denied" | "expired" | "consumed";
interface ApprovalRecord {
  binding: ApprovalBinding; intentHash: Digest; state: ApprovalState;
  decidedBy: Id | null; decidedAt: Instant | null; consumedAt: Instant | null;
  executionId: Id | null;
}
interface ApprovalRequest {
  operationId: Id; purpose: "action" | "origin";
  intentId: Id | null; proposedOrigin: OriginPayload | null;
}
interface ApprovalAnswer { approvalId: Id; intentHash: Digest; questionId: Id }
interface ApprovalConsume {
  approvalId: Id; operationId: Id; intentHash: Digest; decisionId: Id;
}
interface ExecutionResult {
  executionId: Id; operationId: Id;
  outcome: "reserved" | "succeeded" | "failed" | "unknown";
  resultRef: Id | null; reason: ReasonCode | null;
}
```

The gate hydrates the action from the executor's immutable intent/preview store;
the planner cannot post a cheaper replacement payload. `purpose=action` requires
`action != null, origin == null`; `purpose=origin` requires the reverse. A no-cost
form submission still has an exact zero total and explicit currency; absent or
unknown pricing cannot authorize a booking/payment. All money uses one currency
and exponent; quantities are positive integers; totals must reconcile exactly.
Merchant means the actual counterparty and its exact origin, not an ad title or
the parent domain. Different payment-processor origins require their own origin
approval and action review; Phase B has no real payment instrumentation.

| Logical operation | Caller and exact input | Result and enforcement |
| --- | --- | --- |
| `approval.request` | Planner via policy: `ApprovalRequest`; authenticated scope injected | Gate validates server intent, generates binding/ID/time, computes hash; returns `ApprovalRecord` and `questionId`. Same scope/operation returns existing record; changed payload conflicts. |
| `approval.approve` | Authenticated owner only: `ApprovalAnswer`; user identity injected | Checks question delivery, owner, hash, pending state, liveness and expiry; CAS pending → approved; returns redacted record/state. No model-originated approval. |
| `approval.deny` | Authenticated owner only: `ApprovalAnswer` | CAS pending → denied; returns state; cancels queued action. Denial never loops into another approval ask without a new user instruction. |
| `approval.expire` | Trusted timer or inline gate check: `{approvalId}` | Pending/approved → expired when `now >= expiresAt`; returns state. Terminal states cannot reopen. Inline check is authoritative if timer is late. |
| `approval.consume` | Executor only: `ApprovalConsume`; scope injected; actual binding independently rebuilt | Revalidates actual hash/current policy/owner, records audit and atomically reserves operation + changes approved → consumed. Returns `ExecutionResult`; only executor obtains the internal permit. |

Default approval lifetime: five minutes from creation, never sliding. Consume also
requires an unchanged preview observed within 30 seconds and a current document.
Pending → approved/denied/expired; approved → consumed/expired; terminal states are
immutable. Owner cancellation revokes the task/operation separately and is checked
even for approved records. Same logical operation ID returns the previous outcome;
a consumed approval cannot authorize another operation ID or a different scope.
An origin approval is consumed once to atomically add only that exact origin/role
to that task/session allowlist, with an incremented policy version. Outstanding
action approvals under the previous policy version are invalidated.

`intentHash = "sha256:" + hex(SHA-256(UTF8("tm8.browse.approval.v1\n") ||
UTF8(JCS(ApprovalBinding))))`, where JCS is [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785).
The literal prefix has one LF byte. Hash every field, including scope, IDs, expiry,
action kind, merchant, items/variants/quantities, total/currency/fees, delivery,
travellers/journeys, recipients/contact, terms, form destination and semantic request
digests. Do not hash just a screenshot or the agent's prose. IDs, clocks and hashes
are server generated/verified; hash possession is not authorization. Normalize URLs
before binding; preserve user-visible values exactly, reject ambiguous Unicode or
unrepresentable input rather than silently changing it. Array order is significant.

At execution, the worker re-reads the actual form, merchant, amounts and details,
checks target identity/visibility and constructs the actual outbound request. Any
change refuses with `approval_mismatch` or `stale_preview`; build a new preview and
ask again. Dynamic CSRF/nonces may be excluded only by a vetted adapter's explicit
nonsemantic field list, never a generic wildcard; they cannot change destinations,
items, amount or authority. Freeze the operation and authorize its actual request
at the network boundary, so a DOM mutation between recheck and click cannot bypass
the gate. Browser callbacks and disabled buttons alone do not establish this.

Commit audit/reservation before the external effect; audit failure refuses it.
Only one concurrent consume wins. A crash after reservation or uncertain response
records `unknown`: reconcile using a destination idempotency key/result query when
supported, otherwise hand off. Never blindly retry, assume failure, or issue a fresh
approval to repeat an unknown commitment. A second click or script-triggered duplicate
has no permit. An origin consume has no external merchant side effect.

### Fill plan and preview

```ts
interface FillField {
  fieldRef: Id; label: string;
  inputKind: "text" | "select" | "checkbox" | "date";
  value: string; source: "user" | "fake_profile";
  classification: "public" | "synthetic_personal";
}
interface FillPlan {
  schemaVersion: 1; planId: Id; scope: Scope; operationId: Id;
  taskIntentRevision: number; target: Target; formActionUrl: string;
  method: "GET" | "POST"; fields: FillField[];
  submit: false; createdAt: Instant; expiresAt: Instant;
}
interface Preview {
  schemaVersion: 1; previewId: Id; planId: Id; scope: Scope;
  documentVersion: number; observedAt: Instant; expiresAt: Instant;
  merchantOrigin: Origin;
  fields: { fieldRef: Id; label: string; displayValue: string; redacted: boolean }[];
  actionSummary: string; total: Money | null;
  mismatches: { code: string; fieldRef: Id | null; expected: string; actual: string }[];
  screenshotRef: Id | null; digest: Digest;
}
```

`forms.plan -> FillPlan`, `forms.preview(planId) -> Preview`, and
`forms.apply(planId, previewId) -> {planId, appliedFieldRefs, outcome}` are Tier 1.
The planner never supplies arbitrary JS, DOM patches, keystroke scripts or a submit
flag. B3 checks missing required data and mismatches before apply; refuses hidden,
disabled, stale, cross-origin, overlay-covered or secret-bearing fields. Targets
are worker-minted references bound to the document/form version. Apply checks
top-frame origin, frame origin and resolved form action against the preview. Only
same-origin forms are filled in the MVP. Submitters' `formaction`/method overrides
are part of the binding. Secret fields (password, OTP, card, CVV, API key, document
upload/ID) trigger handoff/refusal; Phase B does not exercise real secret capture.

Preview text is generated from typed approved fields, not page HTML. Personal and
secret-shaped values are replaced before any model/chat/log rendering; exact fake
details can appear in the authenticated owner's confirmation view. The private
server binding retains the exact synthetic values for hashing, not general logs.
Preview digest covers every preview field except `digest`, after redaction; it is
evidence alongside the independently hashed exact action, not the authorization.
Preview lifetime is at most five minutes; execution also imposes the 30-second
observation limit. Changes invalidate both preview and intent. No Enter key,
submit click, onchange autosave, beacon or hidden request is authorized by fill.

### User questions and handoff

```ts
type QuestionKind = "missing_detail" | "choice" | "origin_approval"
  | "action_approval" | "handoff";
interface UserQuestion {
  schemaVersion: 1; questionId: Id; scope: Scope; kind: QuestionKind;
  prompt: string; requiredFields: string[];
  options: { optionId: Id; label: string }[];
  approvalId: Id | null; intentHash: Digest | null; previewId: Id | null;
  handoff: { reason: "captcha" | "verification" | "payment" | "unsupported";
    takeoverRef: Id; expiresAt: Instant } | null;
  createdAt: Instant; expiresAt: Instant;
}
interface UserAnswer {
  questionId: Id; optionId: Id | null; text: string | null;
}
```

`questions.ask` is policy-mediated and returns the owner-safe `UserQuestion`.
`questions.answer(authenticatedOwner, UserAnswer)` validates scope, question,
expiry and allowed fields. A free-text or numbered choice can resolve a shortlist;
it never silently approves a different action. A Tier-2 confirmation explicitly
names the action and renders the exact origin, all items/variants/quantities, exact
total + currency, fee/tax breakdown, delivery or traveller/journey details, material
terms and expiry from the gate's binding. In chat, send a short redacted summary
plus an owner-authenticated review reference; the owner view must show every bound
detail before approval. Approval answers invoke the owner-only gate operation via
a trusted adapter, never a model interpretation of a vague earlier "yes". A plain
chat reply is sufficient only if the adapter can bind the authenticated sender and
explicit reply to that exact unexpired question; otherwise require the owner view.

Align C0's flow: ask only missing nonsecret details, accept numbered choices, explain
mismatches, send short progress updates, and preserve the user's choice. Proposed
handoff wording: "Please complete [the CAPTCHA / verification / payment approval]
in the secure browser. Do not send passwords or verification codes here."
The takeover reference is not a bearer credential: resolve it only after owner
authentication into a single-use, task/session/purpose-bound view (five-minute
maximum entry lifetime). Pause agent execution, expire pending action approvals,
and suppress model observation, screenshots and recordings during takeover. Owner
completion is a trusted event; page text saying "verification complete" is not.
Resume only after current policy/origin checks and a fresh preview/approval. A user
payment completed in takeover is reconciled as a user action, never retried by the
agent. Phase B implements fake handoff events; real credential entry is out of scope.

### Action log and redaction

```ts
interface ActionLogRecord {
  schemaVersion: 1; eventId: Id; sequence: number; timestamp: Instant;
  scope: Scope; actor: "planner" | "executor" | "owner" | "system";
  operationId: Id; kind: ActionKind | "approval" | "origin" | "handoff" | "cleanup";
  tier: ActionTier | null; decisionId: Id | null; approvalId: Id | null;
  // Keyed audit correlation; do not publish raw digests of personal field values.
  bindingRef: Id | null; intentCorrelation: string | null;
  origin: Origin | null; fieldRefs: Id[];
  outcome: "requested" | "allowed" | "denied" | "consumed"
    | "succeeded" | "failed" | "unknown" | "expired";
  reason: ReasonCode | null; evidenceRefs: Id[];
  redaction: { version: 1; applied: true; withheld: boolean };
}
```

Append only to the task/owner-scoped audit sink before fill, approval consumption
and commitments. Typed allowlisted records only: no arbitrary `details`, request
body, raw URL path/query/fragment, headers, cookies, page text, form values, console
output, access tokens, approval bearer material, full names/addresses or raw errors.
`intentCorrelation` is a keyed audit-only HMAC of the intent hash; private bindings
and exact confirmation details have separate owner/executor ACLs and short retention.
Logs cannot be used as an endpoint to retrieve those bindings by the planner.
Sanitize origin and reason through the parser/enums before logging, including failures.

Mask sensitive fields before capture; suppress screenshots entirely if masking or
classification cannot be proved. Default screenshot/trace/video/HAR/console capture
is off. Never save a raw screenshot and then redact it on the host. Preview/chat
renderers take only approved typed data and redacted evidence references. Transcript
scrubbing happens before app persistence/model delivery; secret detection is best
effort, so C0 must never request secrets. Already pasted user secrets may remain in
the upstream chat provider; refusal does not erase them. No raw content in error
traces or crash dumps. Fake-canary checks must cover logs, transcripts, previews,
screenshots and every error path before these outputs are enabled.

## Implementation boundary

This first Interfaces milestone is ready for downstream implementation. Concrete
runtime defaults, domain rules, the threat/test matrix and rollout limits follow in
the next documentation commit. B4 IDs will be normative test requirements, not a
claim that implementation evidence already exists.
