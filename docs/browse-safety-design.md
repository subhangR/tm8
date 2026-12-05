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

Align C0's flow: ask only missing nonsecret details, accept numbered choices, explain
mismatches, send short progress updates, and preserve the user's choice. Proposed
handoff wording: "Please complete [the CAPTCHA / verification / payment approval]
in the secure browser. Do not send passwords or verification codes here."
The takeover reference is not a bearer credential: resolve it only after owner
authentication into a single-use, task/session/purpose-bound view (five-minute
maximum entry lifetime). Pause agent execution, expire pending action approvals,
and suppress model observation, screenshots and recordings during takeover. Owner
HTTP entry and WebSocket upgrade/frame delivery require the same owner credential,
task/session/purpose binding, expiry and revocation gate. Check allowed Origin on
the upgrade, reject unauthenticated reconnects, and close a revoked/expired stream;
tailnet reachability and knowledge of a view URL are insufficient. No screenshot,
DOM/accessibility tree, live-view frame or transcript content from takeover is sent
to the model or chat, even redacted. Owner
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
   and metadata destinations. Minimum cases include `0.0.0.0/8`, `10/8`, `100.64/10`,
   `127/8`, `169.254/16` (including `169.254.169.254`), `172.16/12`, `192.168/16`,
   `224/4`, `240/4`, `::/128`, `::1/128`, `fc00::/7`, `fe80::/10`, `ff00::/8`,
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
