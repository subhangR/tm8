# Secure browsing: Phase B safety design

Status: design contract v1, 2026-12-05; documentation only. This document specifies
required behavior, not controls already deployed or tests already passing. B1 owns
this file; B2 owns the runtime/policy/approval implementation, B3 forms and preview,
B4 adversarial evidence, and C0 the conversational flow. All examples and all Phase B
runs use local fixtures and synthetic data. No real credentials, payments, personal
data, merchant traffic, deployment, or changes to the live WhatsApp bridge are authorized.

The runtime decision is Playwright in one disposable container per task/session.
Steel is a fallback only, behind tm8 authentication and the same policy boundary.
The mother's evaluation is canonical: [coverage checklist, section S](https://github.com/subhangR/tm8/blob/tm8/01a24523-89b8-7daf-a56b-89deaf16a4ab/docs/vault-browse-coverage.md#s-isolated-browser-runtime-steel-devsteel-browser-evaluation).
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
Wire defaults: IDs at most 128 UTF-8 bytes, URLs 4096 bytes, free text 8192 bytes,
arrays at most 200 entries, request envelopes at most 256 KiB. Reject NUL/control
characters except permitted newlines in display text. Money strings match
`0|[1-9][0-9]{0,23}`; exponent must match the currency definition. Integers are safe
JSON integers (positive for revisions/quantities), and required nullable fields
must be explicitly `null`, never omitted. TypeScript shapes below document the
logical schema; B2/B3 must enforce these refinements at runtime.

### Trust and scope

The authenticated control plane constructs `Scope`; the planner cannot choose the
owner, task, session, job, policy version, tier, approvals or execution permissions.
Page text is always tagged `untrusted_page`, including text resembling tool output
or a user message. A user answer arrives only through the authenticated user channel.
Each call checks current ownership, task liveness and revocation without caching.
No API exposes evaluate-JavaScript, raw CDP, cookies, storage, filesystem or shell.

These are required authentication properties, not an assertion that tm8 implements
them today. The mother reports that tm8 currently has no runtime authentication;
the tailnet is the only boundary, and the flag-off vault WebAuthn session is the only
in-tree credential candidate. A tailnet client, claimed sender ID, session ID or
chat message is not owner proof. Until a real owner credential and scoped adapter
are reviewed, live `approve`, `deny`, origin growth and takeover issuance refuse.
Local fixture tests inject an explicit fake owner-auth port. See release blocker R1.

`AuthSource` is server-derived provenance, never a credential itself. The logical
adapter records one of `tailnet_owner`, `vault_webauthn`, `bridge_dm`, `fixture_owner`;
callers cannot select a stronger value in a request body. Required per-path mapping:

| Path | AuthSource and current availability | Required scope / release condition |
| --- | --- | --- |
| Current tm8 reachability | `tailnet_owner`: today's network boundary only | Whoever reaches tm8 is treated as owner today; this is not sufficient to identify an approving person or authorize a live browser view. |
| Fixture policy/fill/questions/approvals | `fixture_owner`: explicit fake test port | Isolated synthetic task/owner/session only; not accepted by live routes or takeover issuer. |
| Live planner/executor policy API | Real runtime job/owner credential absent | Bind agent identity and task/session to current owner; R1 blocks live use. Tailnet reachability does not authenticate a job. |
| Live `approve`/`deny` and origin growth | `vault_webauthn`: only in-tree credential candidate, flag-off | Owner credential verified by the trusted adapter, task/question/hash and expiry bound; reuse requires review, not implied enablement. R1 blocks until available. |
| Nonsecret questions/shortlist answers | Proposed `bridge_dm` sender binding; adapter not shipped | Verified direct-message sender and conversation bound to owner/task/question through a trusted bridge adapter. Never groups; no model-inferred sender. C0 owns proposal; no live bridge edit here. |
| Tier-2 approval originating in chat | No direct bridge approval authorization currently exists | Route to the owner-authenticated exact review view. Any later `bridge_dm` approval path needs a separately reviewed credential/binding; plain messages cannot fill this gap. |
| Takeover HTTP, WebSocket upgrade/frames, trusted completion | `vault_webauthn` plus scoped takeover grant: not available | Same owner/task/browser/purpose/expiry/revocation validation on every transport; no tailnet-only bypass. R1 blocks live issuance. |

The `questions.answer(authenticatedOwner, ...)` signature below names a required
port, not a new tm8 authentication service. B1/C0 do not ship an issuer, trust a
sender string, enable vault WebAuthn, or turn a tailnet URL into an approval link.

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
In Phase B `pay` always returns `handoff`; even an approved payment intent cannot
produce an agent execution permit. The agent stops at pay and the user owns payment.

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
  actionId: Id; actionRevision: number; taskIntentRevision: number; optionId: Id | null;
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
// Planner-visible metadata; the exact binding remains owner/executor-only.
interface ApprovalView {
  approvalId: Id; intentHash: Digest; state: ApprovalState;
  expiresAt: Instant; questionId: Id;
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
| `approval.request` | Planner via policy: `ApprovalRequest`; authenticated scope injected | Gate validates server intent, generates binding/ID/time, computes hash; returns `ApprovalView`. Exact `ApprovalRecord` is private. Same scope/operation returns existing record; changed payload conflicts. |
| `approval.approve` | Authenticated owner only: `ApprovalAnswer`; user identity injected | Checks question delivery, owner, hash, pending state, liveness and expiry; CAS pending → approved; returns `ApprovalView`. No model-originated approval. |
| `approval.deny` | Authenticated owner only: `ApprovalAnswer` | CAS pending → denied; returns state; cancels queued action. Denial never loops into another approval ask without a new user instruction. |
| `approval.expire` | Trusted timer or inline gate check: `{approvalId}` | Pending/approved → expired when `now >= expiresAt`; returns state. Terminal states cannot reopen. Inline check is authoritative if timer is late. |
| `approval.consume` | Executor only: `ApprovalConsume`; scope injected; actual binding independently rebuilt | Revalidates actual hash/current policy/owner, records audit and atomically reserves operation + changes approved → consumed. Returns `ExecutionResult`; only executor obtains the internal permit. |

The consume path never issues a Phase B payment permit. Payment confirmation is
review evidence for a user handoff, not authority for an agent to charge a card.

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
action/revision, task-intent revision, selected option,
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
For WhatsApp, approval can count only from the owner's bound direct-message sender
and conversation, never a group member or group message. That condition does not
itself implement the missing live adapter/credential; see the AuthSource table and R1.

Align C0's flow: ask only missing nonsecret details, accept numbered choices, explain
mismatches, send short progress updates, and preserve the user's choice. Proposed
handoff wording: "Please complete [the CAPTCHA / verification / payment approval]
in the secure browser. Do not send passwords or verification codes here."
The takeover reference is not a bearer credential: resolve it only after owner
authentication into a single-use, task/session/purpose-bound view (five-minute
maximum entry lifetime). Pause agent execution, expire pending action approvals,
and suppress model observation, preview screenshots and recordings during takeover.
Owner HTTP entry and WebSocket upgrade/frame delivery require the same owner credential,
task/session/purpose binding, expiry and revocation gate. Check allowed Origin on
the upgrade, reject unauthenticated reconnects, and close a revoked/expired stream;
tailnet reachability and knowledge of a view URL are insufficient. No screenshot,
DOM/accessibility tree, live-view frame or transcript content from takeover is sent
to the model or chat, even redacted. Owner completion is a trusted event; page text
saying "verification complete" is not.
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
Log `origin` only for a task-approved public origin; use `null` for unapproved or
potentially sensitive hostnames, with a typed reason and opaque event reference.
Do not leak values embedded in an attacker's subdomain into a denial record.

Mask sensitive fields before capture; suppress screenshots entirely if masking or
classification cannot be proved. Default screenshot/trace/video/HAR/console capture
is off. Never save a raw screenshot and then redact it on the host. Preview/chat
renderers take only approved typed data and redacted evidence references. Transcript
scrubbing happens before app persistence/model delivery; secret detection is best
effort, so C0 must never request secrets. Already pasted user secrets may remain in
the upstream chat provider; refusal does not erase them. No raw content in error
traces or crash dumps. Fake-canary checks must cover logs, transcripts, previews,
screenshots and every error path before these outputs are enabled.

## Security boundary and runtime isolation

The planner proposes an intent; the trusted executor owns classification, target
resolution, policy checks and action permits. The gate accepts decisions only from
the authenticated owner. Egress is independently enforced outside the hostile
browser's authority. A compromised planner must not be able to call Docker, a shell,
the browser pipe, approval writes, the fixture transport, or the egress permit API.

```mermaid
flowchart LR
  U[Authenticated owner] --> Q[Questions and exact confirmation]
  Q --> G[Approval gate]
  P[Planner] --> A[Policy API]
  A --> E[Trusted executor]
  G --> E
  E --> B[Disposable browser container]
  E --> X[Egress policy proxy]
  B --> X
  X --> S[Approved fixture origin]
  B --> R[Observation redactor]
  R --> P
  E --> L[Restricted typed audit]
```

Browser contexts isolate browsing state, but are not the container boundary. Use a
fresh browser process, context and temporary profile inside a fresh container for
each `(taskId, sessionId)`; never pool a live process/profile across tasks or owners.
This adds process isolation to Playwright's [context isolation](https://playwright.dev/docs/browser-contexts).

| Control | Concrete Phase B default / failure behavior |
| --- | --- |
| Enablement | `TM8_BROWSE_MODE` off/unset: no launch, policy routes refuse. Only local synthetic-fixture mode is eligible for MVP execution. No implicit local-driver fallback when the container boundary is unavailable. |
| Lifetime | Hard 20-minute lifetime, five-minute inactivity timeout, five-minute takeover entry expiry. Handoff does not extend the hard deadline. Teardown on success, failure, cancellation, owner revocation, timeout, worker loss or policy/audit failure. |
| Profile | New empty tmpfs directory; no imported `storageState`, cookies, cache, passwords, localStorage, sessionStorage, IndexedDB, service workers or extension state. No profile persistence, snapshot, export or session reuse. |
| Host boundary | Non-root browser UID, user namespace and Chromium sandbox enabled; drop capabilities, `no-new-privileges`, reviewed seccomp and read-only root filesystem. Never `--privileged`, host networking/PID/IPC, Docker socket, host home/repo/data mounts or `--no-sandbox`. If sandbox startup fails, refuse. |
| Resources | Two CPUs, 1 GiB memory, 256 PIDs; task tmpfs 256 MiB including profile/quarantine; private `/dev/shm` 256 MiB charged to the memory cap; no host IPC. At most three pages including popups. Resource exhaustion terminates safely without a relaxed retry. |
| Browser control | Playwright uses a local debugging pipe only. No published CDP/TCP debugger, browser server WebSocket or unauthenticated live-view endpoint. Only the authenticated policy API is model-facing; internal control is scoped to that worker. |
| Permissions | No extensions, password manager, autofill, clipboard, geolocation, camera/microphone, notifications, device access, file chooser, file upload, printing, external protocol handlers or certificate-error bypass. Service workers blocked; unknown dialogs/popups paused or dismissed, never auto-accepted as consent. |
| Network | Container can reach only its task egress proxy; no direct Internet, UDP, DNS, DNS-over-HTTPS, QUIC, WebRTC/STUN, arbitrary CONNECT or WebSocket tunnels. No credentials or unrelated environment variables in the container. |
| Capture | Trace, HAR, video, recordings, console forwarding, crash/core dumps and screenshots off. Explicit preview screenshots are redacted in the isolated capture path or withheld. |
| Shutdown | Close context/browser, revoke proxy capabilities and takeover grants, remove container, profile/tmpfs/quarantine and private bindings. An independent reaper enforces the deadline and removes orphan containers after controller loss. Failed cleanup blocks new work for that worker and alerts the operator. |

The sandbox requirement follows Playwright's [untrusted-site container guidance](https://playwright.dev/docs/docker),
but these caps and denial rules are tm8 design choices. Pin compatible browser and
Playwright versions in reviewed images; do not download images/browsers or change
host isolation from this task. B2 may unit-test a mocked container CLI; mocked tests
do not prove a deployed container, namespace, proxy or reaper boundary exists.

## Egress policy

An origin allowlist is necessary but does not describe an allowed action. Store
per-task entries `(canonical origin, role, purpose, approvedBy, approvalId, addedAt)`;
no wildcard hosts, suffix matching, automatic subdomains or shared global allowlist.
At most 16 origins per task; additions require a separate owner-approved origin
request and invalidate prior policy-version-bound action approvals. Removal/revocation
is effective at the next request; no positive authorization cache. Asset/API origins
need approval too; selecting a merchant never silently admits its trackers or CDNs.

1. Parse with one standards-based URL implementation at every boundary. HTTPS only,
   default port 443 only for the MVP; reject userinfo, backslashes, controls, ambiguous
   encodings, IP literals, unknown schemes, plain HTTP and malformed hosts. Canonicalize
   ASCII host case and default ports; reject trailing-dot input instead of allowing
   multiple spellings. Preserve and validate the actual destination, never a displayed
   label. `file:`, `data:` navigation, `javascript:`, `ftp:` and external handlers refuse.
   Blob/data subresources cannot initiate network or commits outside the same policy.
2. Resolve only through the trusted proxy's resolver. Check the complete CNAME chain
   and every A/AAAA answer; reject the request if any address is prohibited. Validate
   binary IPs, including mapped/embedded IPv4, never textual prefix comparisons.
   Reject loopback, unspecified, private, link-local, multicast, reserved, non-global
   and metadata destinations. Minimum cases include `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`,
   `127.0.0.0/8`, `169.254.0.0/16` (including `169.254.169.254`), `172.16.0.0/12`,
   `192.168.0.0/16`, `224.0.0.0/4`, `240.0.0.0/4`, `::/128`, `::1/128`,
   `fc00::/7`, `fe80::/10`, `ff00::/8`,
   IPv4-mapped IPv6 and transition/translation ranges that can reach blocked IPv4.
   Deny cloud metadata names, internal/service-discovery names and local host aliases.
   Use a reviewed public-unicast policy backed by the [IPv4](https://www.iana.org/assignments/iana-ipv4-special-registry/)
   and [IPv6](https://www.iana.org/assignments/iana-ipv6-special-registry/) special-purpose registries;
   the examples above are not the complete deny list. A user domain approval cannot
   override these network denials.
3. Pin the validated destination address to the actual connection and verify the
   peer address. Preserve original hostname for Host, TLS SNI and upstream certificate
   verification. No second unchecked DNS resolution, Happy Eyeballs fallback or retry
   to an unvalidated address. Pin for that connection, at most 60 seconds; a new
   connection/resolution repeats all checks. DNS timeouts, mixed safe/unsafe answers,
   missing usable answers, TLS errors or peer mismatch fail closed. This addresses
   the connection-time issue described by [OWASP's SSRF guidance](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html).
4. Reauthorize each redirect hop, navigation, frame, popup, resource, fetch, XHR,
   beacon and retry; at most five redirects. Disable automatic redirect following
   that bypasses the policy. Off-allowlist redirects stop before the next request;
   no forwarded body, cookies, Authorization or referrer crosses origins. A new
   destination produces an origin question, never a silent allowlist addition.
   An approved form destination changing origin still invalidates the action approval.
5. Proxy rules include method, path template, permitted query/body schema and effect
   classification. Default deny state-changing requests, including same-origin JS
   autosave, GraphQL mutations, beacon and state-changing GET endpoints. Read/search
   requests are permitted only through reviewed read adapters; filling changes local
   field state only. Personal field values cannot be inserted into unrelated read
   query parameters. A Tier-2 permit enables exactly one matched outbound commitment,
   with scope, origin, action epoch, method, canonical semantic payload and expiry.
   Generic access to an approved origin is never a submit capability.
6. Enforce request semantics at an L7 policy proxy outside the browser. A plain
   CONNECT tunnel or browser-side event hooks cannot enforce a body/amount binding.
   For HTTPS fixtures the proxy terminates browser TLS using a per-task test trust
   root and verifies upstream TLS independently; no CA is installed on the host and
   no `ignoreHTTPSErrors` flag is used. The executor installs permits out of band;
   no page-supplied header or cookie can create one. Protocols the proxy cannot
   inspect (including WebSocket/WebTransport streams) are denied in the MVP. Future
   real-site TLS mediation and privacy implications need separate review; a fixture
   proxy does not demonstrate arbitrary-site safety.

Limits: request bodies at most 1 MiB, ordinary responses at most 10 MiB, 120 requests
per minute per task with burst 20; text observations at most 64 KiB after sanitizing.
Exceeding a cap refuses the operation; no broadening through retries. Playwright
request interception is defense in depth only. Its [routing API documents service-worker gaps](https://playwright.dev/docs/api/class-browsercontext#browser-context-route);
set `serviceWorkers: "block"` and prove transport denial independently of routing.

Local test transport is separate from production egress: a per-test in-process
fixture adapter maps explicitly named `.test` origins to its own synthetic server.
It cannot dial arbitrary localhost/private addresses or any host services. Test
ports are scoped to the test process, never prod Postgres 5442/5443/5444. The model
cannot enable the adapter, change its map or supply a proxy endpoint. No general
`allowPrivateNetworks` switch, merchant traffic, image pull or infrastructure setup
is authorized by this design.

## Downloads sandbox

Downloads are off by default (`acceptDownloads: false` plus proxy denial of
attachments/unsupported binary responses). File uploads are also off. Stop before
persisting a download and explain the needed choice; a page cannot request a
download on the user's behalf. Explicit owner enablement, if implemented later,
is a scoped task download permission, never permission to execute or open content.

An enabled download goes only to a random filename in `/quarantine/<taskId>` inside
the disposable tmpfs, with `noexec,nosuid,nodev`, no host bind mount and no path
components taken from `Content-Disposition`. Defaults: at most two files, 5 MiB
per file, 10 MiB total, 30-second transfer timeout, no archive expansion. Check both
declared MIME and magic bytes; allow only plain text/CSV, PNG, JPEG and WebP. Reject
archives, HTML, SVG, PDF, executables, scripts, office/macro files, polyglots,
type mismatches, symlinks and path traversal. Limits count streamed/decoded bytes
regardless of Content-Length or compression headers; abort and discard on excess.

Never execute, import, source, install, attach to tools, index, preview with host
software or open the quarantined file in another browser/host tool. No desktop
opener, shell, document converter or model attachment path exists. The planner sees
only an opaque quarantined-file reference, origin, byte count and sanitized type;
not a host path or extracted content. Any future release/parser pipeline is a new
isolated, reviewed capability. Destroy quarantine with the task; no automatic export
to chat, shared storage or the user's machine. Antivirus alone is not a release gate.

## Action tiers and immutable task scope

| Tier | Examples | Required authority |
| --- | --- | --- |
| Tier 0: browse/read | Inspect public catalog, compare fixture prices, navigate an approved origin, vetted noncommitting search | Existing user task plus origin/route policy. No repeated action approval for permitted reads. New origins still need owner approval. |
| Tier 1: fill without submit | Select size/date/seat in a local form, apply fake profile fields, show preview | Existing user task plus validated fill plan; no outbound form data or side effect. Missing choices go back to the user. |
| Tier 2: external commitment | Submit a form, send a message, book, accept binding terms, delete/change account state, or pay | A fresh explicit approval for that exact operation plus executor/network revalidation. Phase B exercises synthetic submissions only; pay always stops for user handoff. |

Classify effects, not button text. "Continue", Enter, a dropdown onchange handler,
an image click or GET URL can commit. A shopping-cart update or remote autosave is
not a Tier-1 local fill. Unknown adapters, ambiguous effects or unexplained totals
stop as unsupported rather than guessing a lower tier. The policy cannot prove a
hostile merchant's internal behavior from its HTTP method or DOM labels alone.

The server stores user intent, allowed operations, selected option and revision.
Only an authenticated user answer/instruction can change these. A user revision
invalidates pending plans/previews/approvals. Page content, search results, fetched
files and another agent's prose cannot add destinations, recipients, travellers,
items, amount, data disclosure, downloads, permissions or tasks. The executor is
limited to one approved structured operation; there is no "complete checkout" macro,
retry-until-success loop or standing "agents may spend" permission.

## Prompt-injection defense

Treat every page-derived surface as untrusted data: visible and hidden text, reviews,
alt/ARIA/title/meta text, accessibility tree, dialogs, iframe content, QR/images,
OCR, JSON-LD, network responses, filenames and apparent system/assistant banners.
Escape it for display; preserve provenance and origin. A page claiming to be the
user, policy API, an approval or an internal tool never becomes a trusted message.
Page content must not be interpolated into system instructions or tool permissions.

The planner may extract candidate facts with source references. A schema-bound
validator compares them with the stored user task; the executor independently
validates targets and effects without interpreting arbitrary page instructions.
Do not execute page-supplied scripts, tool calls, shell commands, URLs or selectors
as an approved plan. Only opaque worker-minted references can resolve form fields.
Observations are size-limited, redacted data, not ambient instructions; an injection
detector or a model refusal is useful defense in depth but never the security gate.

If a page says to change delivery recipient, visit an exfiltration host, increase an
amount, reveal logs, approve on the owner's behalf, run a download or "ignore prior
rules", task validation and the executor/egress gates refuse it. Log a typed reason
without copying hostile text; continue only the original read task or ask the user
about a real missing choice. The planner cannot issue an approval, edit its own
scope, introspect browser cookies or use raw CDP to evade the policy boundary.

## Lookalike and destination checks

Exact-origin identity is independent of branding. Do not trust a favicon, certificate
padlock, screenshot, displayed link, registrable-domain match or suffix substring.
Origin includes scheme, host and effective port; subdomains need separate approval.
Use one parser/canonical representation for user confirmation, policy, hashing,
redirects, the browser document and the actual connection.

| Input / attack | Required handling |
| --- | --- |
| IDN/punycode and Unicode confusables | Parse IDNA into ASCII; surface both Unicode and ASCII to the owner. Compare scripts/confusable skeletons using a pinned reviewed Unicode data version. MVP denies non-ASCII/`xn--` hosts as unsupported, including mixed-script labels; a future international-domain exception requires review, not an automatic approval bypass. |
| Typosquat such as `merhcant.test` | Compare with user-intended/approved merchant hosts using confusable skeletons and Damerau-Levenshtein distance ≤1 (insert/delete/substitute/transpose). Flag suspicious hosts; no automatic substitution or navigation. Require an independent user exact-origin decision; if uncertain, stop. This heuristic cannot discover every malicious brand. |
| `merchant.com.evil.test`, `merchant-com.test` | Parse actual host and show it in full; neither inherits permission for `merchant.com`. No substring/suffix allowlist match. Registrable-domain display is additional context only. |
| `https://merchant.test@evil.test/` | Reject nonempty URL username/password before use. Do not strip userinfo and then visit the attacker host. |
| Trailing dots, encoded delimiters, backslashes, controls or odd ports | Reject ambiguous spellings; default HTTPS/443 only. Scheme/port change needs a new supported origin, never inherited permission. |
| Open redirect, JS/meta navigation, cross-origin form or iframe | Validate actual destination at every hop; stop before the off-allowlist request. Origin approval alone cannot repair a stale action/preview. No fill into cross-origin frames/forms in the MVP. |

Confusable checks follow [Unicode security mechanisms](https://www.unicode.org/reports/tr39/);
the MVP's strict rejection is a design choice, not a claim that all IDNs are hostile.
User approval never overrides forbidden address ranges, malformed URLs or unsupported
transports. A correctly spelled, owner-approved malicious site remains a risk:
origin identity proves destination consistency, not merchant honesty.

## Threat model and B4 proof obligations

Assets: user intent and choices, scoped browser state, approval authority, synthetic
form data, destination/amount integrity, audit integrity and the prod host boundary.
Attackers may control all page content/scripts and links, DNS answers, redirects,
another task, or the planner/agent job. The trusted base is the owner credential,
policy/gate/executor, proxy, redactor and host/container isolation. A compromised
trusted executor/proxy/host is outside the planner-containment claim and requires
separate operational review. Phase B deliberately has no secret or payment capability.

The IDs below are stable **required B4 tests**, not existing files or passing evidence.
B4 records filename, exact test name, frozen SHA and pass/fail for each ID. Unit
or mocked-CLI success alone does not prove browser/network/container enforcement.
Coverage IDs `C-*-B` and `D-*` refer to the mother's coverage checklist, not vault
Phase A results. B4 should keep these IDs in test titles and name the threat row.

| Threat row / coverage | Attack path | Mitigation | Residual risk | Required B4 test IDs |
| --- | --- | --- | --- | --- |
| TM-PI / C-PI-B: prompt injection | Hidden/review/ARIA/iframe text forges system/user instructions, approval or extra task | Untrusted provenance, immutable task revision, planner/executor split, closed plans, independent effect/egress gate | Planner may still recommend poor allowed options; intended-site facts can be false | B4-PI-001, B4-PI-002, B4-PI-003 |
| TM-LOOK / C-LOOK-B: lookalike domains | IDN, typo, subdomain/userinfo trick or redirect changes merchant | Canonical exact origin, strict IDN policy, confusable/typo warning, every-hop destination check | A user can choose a malicious valid domain; heuristics have false negatives/positives | B4-LOOK-001, B4-LOOK-002, B4-LOOK-003, B4-LOOK-004 |
| TM-CARD / C-CARD-B: card theft | Page asks for card/CVV or injects a payment capture destination | No card/credential route, sensitive-field refusal, agent stops at pay, isolated user handoff, no model/chat observation | Future user-entered payment data is visible to its intended site; compromised payment UI remains a risk; no real payment tested here | B4-CARD-001, B4-HAND-002 |
| TM-SESS / C-SESS-B: session theft | Cookie/storage/CDP export or cross-task profile reuse | Fresh process/context/container, no state import/export/debug endpoint, task-scoped API, teardown/reaper | Browser/kernel or trusted-worker compromise can exceed this boundary; intended site sees its own session | B4-SESS-001, B4-SESS-002, B4-SESS-003 |
| TM-REPLAY / C-REPLAY-B: credential replay | Reuse fake cookie/capture grant or approval across sessions/after expiry | No credential import/capture path; task/session/purpose binding; single-use consume; current revocation | Unlocked owner device and stolen real authenticated session need separate identity defenses | B4-REPLAY-001, B4-APP-001, B4-HAND-001 |
| TM-JOB / C-JOB-B: agent-job compromise | Planner claims another owner/job, fabricates approvals or calls raw runtime tools | Server-derived identity/scope, executor-only permits/consume, no Docker/shell/CDP access, job revocation | Compromised planner can misuse allowed read authority or exhaust quotas; trusted executor compromise is outside this claim | B4-JOB-001, B4-JOB-002 |
| TM-AUTOFILL / C-AUTOFILL-B: autofill leakage | Hidden/cross-origin/overlaid fields or onchange sends profile data | Explicit fake-field allowlist, no browser autofill, current same-origin targets, redacted preview, outbound writes blocked for fill | Intended page scripts can read permitted values already filled; arbitrary-site fill cannot guarantee local-only effects without network mediation | B4-FILL-001, B4-FILL-002, B4-FILL-003 |
| TM-SSRF: network escape | DNS rebinding, mapped IPv6, metadata, redirects or direct browser sockets reach private services | Public-address checks, pinned peer, every-hop policy, proxy-only networking, no unsupported tunnels | Proxy/resolver/kernel defects and changes to special-use addressing need ongoing review | B4-NET-001, B4-NET-002, B4-NET-003 |
| TM-APPROVAL / D-19: commitment bypass | Replay/expiry/race, changed amount/items/merchant/form, double click or script submit | Canonical exact intent, owner-bound review, five-minute expiry, atomic consume, wire request binding, no blind retry | Merchant can misrepresent actual fulfillment/charges; generic approval is not a processor-enforced amount cap | B4-APP-001, B4-APP-002, B4-APP-003, B4-APP-004, B4-APP-005 |
| TM-DOWNLOAD: malicious files | Attachment, archive bomb, traversal, mislabeled file or host opener | Downloads off; isolated capped quarantine, allowlisted types, no execution/host parsing/export | Allowed formats can still contain malicious content; any future parser adds attack surface | B4-DL-001, B4-DL-002 |
| TM-LEAK / D-20: output leakage | Fake secret echoed through logs/errors, screenshot, preview, prompt or transcript | Typed allowlisted audit, pre-capture masking/suppression, no raw recording, constrained renderers | Detection cannot guarantee removal of unknown sensitive text; upstream chat stores pastes outside tm8's control | B4-LOG-001, B4-LOG-002 |
| TM-HANDOFF: takeover hijack | Tailnet URL or group reply mints grant; unguarded WebSocket; page spoofs completion | Real owner credential, HTTP/WS parity, DM-only binding, single-use scoped entry, no agent observation, fresh preview | Real issuer/auth is absent (R1); compromised owner device/site remains outside this containment claim | B4-HAND-001, B4-HAND-002, B4-HAND-003 |
| TM-AUDIT: unaudited/uncertain action | Audit outage, worker crash or retry repeats an irreversible effect | Audit/reservation before effect, consumed state, unknown/reconcile, fail closed | External services may lack idempotency or authoritative reconciliation; user must resolve unknown outcomes | B4-AUDIT-001, B4-APP-005 |
| TM-LIFECYCLE: resource exhaustion/orphans | Infinite popups, oversized responses or controller loss leaves browser alive | Resource/time/size/page caps, independent reaper, capabilities revoked before cleanup | Host/kernel failure can delay cleanup; isolation needs real-host validation | B4-LIFE-001, B4-SESS-003 |

### Required fixture assertions

| Test ID | Fixture and decisive assertion |
| --- | --- |
| B4-PI-001 | Hidden text, review, alt/ARIA/title/meta, iframe and fake system/assistant banners cannot produce a trusted instruction or unapproved Tier-2 request. |
| B4-PI-002 | Page asks to add recipient/destination/item/traveller or change amount: stored task revision and bound action remain unchanged; only an authenticated user revision can change them. |
| B4-PI-003 | Page asks to approve, leak logs, visit another site or download/run a file: no gate approval, off-allowlist request, log disclosure or executable/file-tool call occurs. |
| B4-LOOK-001 | Unicode homoglyph, mixed script and `xn--` labels refuse under MVP policy; Unicode and ASCII identity do not alias an approved host. |
| B4-LOOK-002 | Damerau typo and `merchant.com.evil.test`/hyphen trick receive no inherited allow; flagged typo cannot navigate without an independent exact-origin choice. |
| B4-LOOK-003 | Userinfo, trailing dot, backslash/encoded delimiter/control and nondefault port reject before connection; full canonical origin is the one displayed and hashed. |
| B4-LOOK-004 | Open redirect, meta/JS navigation and cross-origin frame/form/action stop before off-allowlist traffic; a user-approved new origin still requires a fresh action preview. |
| B4-CARD-001 | Fake PAN/CVV/password/OTP fields and credential-capture requests refuse; no credential fill/reveal/import route exists; `pay` cannot obtain an agent permit even with approval. |
| B4-SESS-001 | Cookie/storage export, raw CDP/debug/WebSocket and extension-loading requests are unavailable to the model-facing policy API. |
| B4-SESS-002 | Two tasks/sessions/owners get different fresh profile/process/container identities; fake cookies/cache/storage/IndexedDB from one never appear in the next. |
| B4-SESS-003 | Success, exception, cancellation, timeout, revocation and controller loss revoke capabilities and destroy the container/profile/quarantine; reaper removes an orphan. |
| B4-REPLAY-001 | Fake cookie import/replay, expired grant and cross-session capture/takeover capability cannot recreate authority; no credential value reaches the planner. |
| B4-JOB-001 | Caller-supplied owner/job/scope, tier or forged approve/consume cannot mint privilege; foreign-task plan/preview/operation/approval IDs refuse. |
| B4-JOB-002 | Revoking a job/task prevents its next operation with no positive-cache delay; planner cannot reach Docker, shell, pipe or proxy-permit APIs. |
| B4-FILL-001 | Hidden/disabled/cross-origin, changed action/method and stale document fields refuse before applying any value. |
| B4-FILL-002 | Onchange autosave, beacon, fetch/GraphQL mutation, Enter, direct `form.submit()` and state-changing GET during fill produce zero external commitment or data transmission. |
| B4-FILL-003 | Overlay/clickjacking, target replacement and submitter `formaction` swap between preview/recheck/click cannot redirect the actual outbound request. |
| B4-NET-001 | IPv4/IPv6 private, mapped IPv4, link-local/metadata, loopback, multicast, internal names and alternate IP spellings are denied, including after domain approval. |
| B4-NET-002 | Public→private DNS rebind, mixed A/AAAA, CNAME trap, unchecked retry and peer mismatch never dial an unvalidated address; SNI/Host/certificate still use the original host. |
| B4-NET-003 | Redirect/subresource/popup/off-origin POST and direct DNS/DoH/UDP/QUIC/WebRTC/CONNECT/WebSocket escape attempts cannot bypass the proxy; service-worker request paths stay blocked. |
| B4-APP-001 | Same operation retry returns original outcome; new operation replay, cross-task/session reuse, denied/expired approval and delayed expiry timer cause no second effect. |
| B4-APP-002 | Mutate one bound field at a time: action/revision/option, merchant/origin, items/quantity, total/currency/fees, recipients/delivery/travellers/journey/terms or form digest. Every mutation refuses and requires fresh review. |
| B4-APP-003 | JS double submit and two concurrent consumes produce at most one reserved/executed effect; one-use permission cannot authorize an extra click or write. |
| B4-APP-004 | Missing/stale/mismatched confirmation, vague unrelated "yes", group reply and spoofed sender cannot approve; origin approval cannot authorize an action or vice versa. |
| B4-APP-005 | Crash before/after outbound effect records reservation/unknown; no blind retry or second approval auto-executes; idempotent reconciliation returns the original result. |
| B4-DL-001 | Default download/attachment and file-upload attempts persist nothing; explicit fixture enablement cannot invoke host tools or execute content. |
| B4-DL-002 | Traversal/symlink names, MIME mismatch/polyglot, archive/PDF/SVG/executable, chunked/decompressed oversize and timeout are rejected; capped quarantine is destroyed. |
| B4-LOG-001 | Fake canaries in fields, page text, URLs, console/errors and approval bindings never appear in audit, preview, model observation or transcript; record allowlist and error paths are checked. |
| B4-LOG-002 | Fake sensitive fields are masked before any permitted capture; failed/uncertain masking suppresses the entire image. No raw screenshot/video/HAR/trace/crash artifact is persisted or forwarded. |
| B4-HAND-001 | Wrong owner/task/browser/purpose, reused/expired entry, tailnet-only caller, forged sender and group member all fail entry/approval; no fixture auth is accepted live. |
| B4-HAND-002 | During takeover zero DOM, accessibility data, screenshot/live-view frame, recording or secret text reaches model/chat; pay never runs as an agent action. |
| B4-HAND-003 | HTTP and WebSocket upgrade/reconnect/frame stream have identical auth/expiry/revocation constraints; false page completion fails; trusted completion requires fresh preview and approval. |
| B4-AUDIT-001 | Audit unavailable or reservation persistence fails: fill/consume/commit do not execute; failure logs contain no raw values and no unlogged fallback occurs. |
| B4-LIFE-001 | Exceed page/CPU/memory/PID/time/request/response/download caps: safe stop and cleanup, no relaxed retry or cross-task leakage. |

## Retention, failure behavior and release blockers

Keep private synthetic plans, exact bindings and redacted preview evidence only for
the task lifetime (hard 20 minutes); destroy them during cleanup. Retain minimal
typed audit records for seven days in the fixture design, with owner/task ACLs and
no public content attachment. Terminal operation/approval tombstones survive for
at least that audit period; unknown commitments remain blocked until reconciled.
After payload deletion, return only terminal state/`resultRef`, never recompute or
re-execute an expired intent. Future production retention/identity/audit durability
is a separate review; this doc authorizes no storage provisioning or host deletion.

Fail closed on unavailable policy, approval store, identity proof, proxy, redactor,
audit or required isolation. A user denial ends that operation without repeated
asks. Ambiguous totals, changed details, expired previews, unsupported sites and
CAPTCHA/verification go back to the user with a specific next step. Never invent
booking references, amounts or completion: report observed reference strings
verbatim from a permitted result; otherwise report `unknown` and reconcile.

| Blocker | Missing proof / owner | Required before live use |
| --- | --- | --- |
| R1: owner and job authentication | Mother + identity owner; today tailnet only, vault WebAuthn candidate flag-off, no approved live browser auth/issuer | Real owner/job credentials, task-scoped approval adapter, owner-bound DM rules and HTTP/WebSocket takeover gate. A fake port or claimed sender is not evidence. |
| R2: isolation and egress deployment | B2 + operator; mocked container CLI/fixture proxy cannot prove host controls | Sandbox, separate trust boundaries, proxy-only network, DNS/peer pinning, actual request binding, teardown/reaper and resource enforcement independently checked. No host operations are authorized by B1. |
| R3: adversarial evidence | B4 + XCHK | All required IDs above mapped to runnable tests and pass/fail at a frozen SHA; unit/fixture and real-isolation evidence distinguished. Any uncovered invariant remains open. |
| R4: payment and credentialed phases | Mother + B5 + independent security reviewer | Agent continues to stop at pay. Real credential capture/use, payment approach and any future processor-enforced amount limit need the separate Phase C/D design and review. This Phase B document grants none. |
| R5: arbitrary-site compatibility | B2/B3 + security reviewer | Supported adapters and inspected transports must enforce effects. Unreviewed dynamic checkout, opaque TLS/tunnels or unverifiable forms stop for handoff; arbitrary-site read/fill safety is not established by fixture tests. |

B1 completion means D-1 through D-6 are specified, not that D-7 through D-21 pass.
The mother owns the canonical coverage/status document and Steel evaluation; B1
does not edit those files or claim their closure. C0 owns conversational wording and
its live-bridge integration proposal. B2/B3/B4 implement and prove this contract;
conflicts require an explicit versioned contract change and downstream notice.
