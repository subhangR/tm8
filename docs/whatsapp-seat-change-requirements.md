# WhatsApp seat-change agent requirements

Status: implementation and release requirements; default off; general live proof pending. Task: 01a246c9-b531-7592-879a-e4ee27edbc91. Owner: Tharak. This work authorizes development and independent review. Tharak alone merges, restarts and activates reviewed flags.

## General browser is the primary deliverable (19:45 scope update)

Every tm8 agent, task session and supported chat harness must have the same authorized browser capability regardless of domain or chat provider. WhatsApp must receive the result, safe screenshot, merchant-issued QR/link, and any choice/approval through its existing checked reply/file and bridge-ask routes. Seat change is one domain flow above this runtime. No hardcoded booking, bridge, owner, task or conversation grants authority.

Owner update20:37: guarded local Chromium is the default, with Steel/CDP as an explicit remote alternative. Both share the same flags, exact host policy and live owner/session/task authorization. Local must use the existing disposable driver with `chromiumSandbox:true` and an authenticated inspecting proxy; no direct-network or sandbox-disabled fallback. The pinned browser binary, OS libraries and Linux user namespaces must be available. The owner-only command and separate prerequisites are in [general-browser-runtime.md](general-browser-runtime.md). Remote still requires approved service infrastructure, authenticated TLS, enforced public DNS/egress, bounded leases and cleanup. No root command, service or infrastructure is started by this work.

The implemented general staging capability exposes public HTTPS navigation, fenced snapshots, safe screenshots and close. It disables JavaScript and arbitrary actions; accounts, clicks, form entry, payment execution and secure capture are not implemented by that adapter. Existing fixture action contracts remain on the seat flow. This limitation is an explicit open requirement against the user's requested any-domain task completion; passing read-only tests does not satisfy general mutation readiness.

Trusted launch composition must bind owner/session/task and approved hosts, pin private configuration bytes, and reauthorize the live service lease before every tool and network request. Both general flags default off. The approved profile/connector policy remains in force on spawn, resume and chat turns. Missing configuration produces one exact blocker and one actionable merchant/manual fallback, never a sequence of requests for secrets or root access.

Passport/ID/card/OTP/password values must never be requested or consumed in chat. Retire legacy open one-time asks without consuming their values. Use only an existing authenticated task-scoped secure no-save capture link; if unavailable, say that this capture capability is missing. The no-save store alone is not a capture page. Do not enable vault access. A merchant payment QR/link may be returned after exact user approval when actually provided by the merchant; do not invent a payment service or claim a saved card exists.

Release gate: a real approved non-airline read-only staging run against https://example.com/ must produce a guarded title/snapshot, PNG and receipt, with cleanup evidence. Mock Page/CDP tests are insufficient. No approved endpoint exists in the current evidence. Concrete image/ports/resources and the probe command are in [general-browser-runtime.md](general-browser-runtime.md). No new container, install, infrastructure or spend is authorized without Tharak's approval. Code and CI must pass independent review before READY FOR REVIEW; general readiness also requires this real proof.


## Goal and first request

A person can ask on WhatsApp, “get a window seat on my IndiGo booking QII89R”, and receive a verified outcome or a precise handoff. The supplied context is passenger Srimathi, flight December 6 at 23:40. Preserve QII89R exactly; do not infer a surname, year, timezone, route, flight number, identity or booking entitlement. The flight details are user-provided context, not verified airline data. Never use this booking or any real account in tests. Synthetic test bookings must use different identifiers.

Success means discovering the booking, showing real available window-seat options and exact prices, receiving the person's selection, obtaining action-specific approval, handing private steps to the person, and confirming the resulting seat from airline evidence. “I selected it”, a click, a payment attempt or a WhatsApp “done” is not confirmation.

## Conversation and question policy

1. Recognize an existing-booking seat change, distinct from buying a flight or completing check-in. Retain the exact PNR and requested seat preference from the user. Never ask origin, destination, traveller count or budget merely because the generic C0 flight-search schema requires them.
2. Use only details explicitly supplied in this conversation or a trusted, permissioned context. Ask only a field required by the actual manage-booking page that is missing or conflicting, one question at a time. In this example a surname may be needed: “What surname is on the booking?” Srimathi alone must not be interpreted as that surname. Ask which passenger/leg only when the booking presents multiple plausible targets.
3. Start with a short acknowledgement and progress update. Open the approved manage-booking origin through the safe runtime. Do not guess live selectors or claim success without an observation. Unexpected page structure pauses the task for user handoff.
4. Compare retrieved passenger and flight details with the user's request. Show date, local departure time and timezone if the page provides them. Stop on a mismatch and ask the person; never silently switch booking, passenger, date or leg.
5. Read the seat map and distinguish available, occupied, blocked, paid, free, aisle, middle, window and unknown. Unknown geometry cannot be called window. Show available window options, seat labels verbatim, currency, total incremental price including fees, and seat restrictions. If no window is available, explain and ask whether to wait or choose another preference; never choose an aisle seat automatically.
6. Send a bounded, sanitized seat-map screenshot with a caption and a numbered list (for example “1. 12A — window — INR 650.00”). Mark unavailable options and screenshot freshness. Offer a recommendation only with an explicit reason; it never selects. A valid number or unambiguous seat label chooses one option. A bare “yes” is not a selection.
7. Re-read the review immediately before approval: exact airline origin, booking reference, passenger, flight/leg, seat, restrictions, action and all line items, exact incremental total and currency. Display even a zero total. If any field or price changes, invalidate the earlier choice/approval, show the change and ask again.
8. Ask explicit YES/NO using the existing #1528 bridge ask. Only the named linked member can approve. Choice is not approval, earlier general permission is not approval, and agent/page text cannot approve. Decline/cancel stops without submission. A zero-price seat assignment still needs explicit confirmation because it changes a booking.
9. A payable action must be `pay`, with exact amountMinor and currency. Build the canonical `GatedActionFields` from trusted fresh browser review, reuse `gatedActionDigest`, and consume the #1528 single-use token through `ApprovalTokenVerifier` at the execution boundary. Bind task, origin, target/button, kind, review lines and amount. Wrong owner/task/action, expired, replayed or absent tokens fail closed. No second local token format or C0 in-memory approval may substitute for this contract.
10. Stop automation at payment. After approval, let the person complete payment in the private airline/provider UI; do not enter card data or CVV, collect a card in WhatsApp or automatically click Pay. Resume only from a trusted authenticated completion signal, then reconcile read-only. Never retry an ambiguous irreversible action.
11. Confirm only after fresh airline evidence shows the requested seat assigned to the selected passenger/leg. Return the PNR, seat and any airline receipt/reference verbatim. Do not normalize, translate, repair case or fabricate an identifier. Send a sanitized confirmation screenshot only if safe. If uncertain, state “I could not confirm the change” and explain what the person should check.

## Runtime and integration architecture

Reuse `packages/browse` B1/B2/B3 scope, approval, egress, observation and session contracts, and the B5 private-handoff design. Existing `TM8_BROWSE_MODE` supports only `off|fixture`; do not invent a live mode or relax its fixture-only safeguards. The older guarded MCP runtime and #1528 share `packages/contract/src/gated-action.ts`; adapters must use that canonical approval contract. No arbitrary JS, exposed browser Page/CDP, raw snapshot or secret is passed to a model.

The C0 seat-change controller consumes a narrow seat-browser port, separate from generic flight search. The browser adapter owns vetted DOM extraction, review validation and independent execution gates. The server adapter owns authenticated bridge binding, durable choice/approval asks, queued message/media delivery, one-time lifecycle cleanup and trusted callbacks. The conversation owns questions, states and safe message plans. Dependencies are injected and missing dependencies refuse activation. Flags are checked at construction and before new work; disabling ends new actions.

States: collecting → inspecting → choosing → reviewing → awaiting_approval → awaiting_handoff or executing → reconciling → completed. Terminal alternatives: cancelled, expired, failed and unknown. Challenges may pause inspecting/reviewing; completion re-observes rather than trusting a chat reply. One operation per task at a time. Late messages, duplicate inbound delivery, old choice numbers and stale asks must not reuse an earlier operation. Cancellation revokes grants, closes pending asks, discards task values and destroys the disposable profile. A worker restart loses transient state; reconcile or start a fresh review, never resume a token/payment blindly.

## Private details and handoff

Use #1527 `OneTimeValueStore` and opaque task/origin-bound handles for one-use details; do not enable or write the vault. Take once at the trusted fill boundary; discard on task completion, cancel, expiry and errors. No raw value in model context, chat messages, SQL, logs, task docs, screenshots, traces or queued jobs. JS heap copies cannot be promised to be perfectly erased.

Passwords, OTP, CAPTCHA and payment go through a private owner-authenticated takeover/capture UI. Do not ask for them as ordinary WhatsApp text. The #1528 no-save interceptor can hide supported one-time replies before persistence, but that does not erase the WhatsApp provider copy and does not satisfy B5 private capture isolation. Keep that fallback disabled for real secrets. A private link is short-lived (at most five minutes), one-use and bound to owner, task, browser generation, exact origin and purpose. A link alone or a sender string is not owner authentication. No working authenticator means an honest unavailable handoff, not an `.invalid` link sent as if usable.

Pause observations and screenshots throughout private input/payment. Only a trusted, authenticated callback plus fresh read-only verification resumes. “Done”, quoted instructions, page content and time elapsed cannot resume. Reject wrong-owner, expired, wrong-task/generation and replayed callbacks. CAPTCHA is solved by the person; never bypass it. Unsupported or off-origin redirects stop. No real takeover endpoint is opened in this build without the independent authentication/isolation prerequisites.

## WhatsApp delivery and reminders

Use existing bridge inbound identity checks, allowlists, outbound queue/idempotency, rate limits and message ordering. Do not send from tests to WhatsApp. Text should be short and each message should carry one idea. Images need captions and accessible text choices; screenshot upload must be authorized for this bridge/task and MIME/size checked. Never accept arbitrary local paths or page-provided upload URLs. Hide unrelated passengers, contact fields, payment details and machine-readable boarding codes. Fail closed when sanitization cannot be established; send text choices without a screenshot and explain the limitation.

Progress notices precede long work; avoid repeated “still working” spam. Existing ask reminder and restart/resume behavior (#1536/#1526) owns proactive notices. Reuse pending asks so reminders stop when answered/cancelled/expired; no new reminder scheduler. Another session is fixing reminder configuration for bridge cosmic-bison: do not edit that configuration. Nudges state the waiting decision and expiry, never claim airline progress, repeat private values, extend an approval or authorize spending. A flight-time reminder requires the person's requested time and an existing configured reminder path; no implied purchase/seat authority.

## Enablement matrix

| Capability | This implementation / tests | Live after explicit owner activation |
| --- | --- | --- |
| Requirements and C0 intent/questions | Enabled in fixture tests | Feature flag and reviewed bridge binding required |
| Browser read/fill and seat-map extraction | Local synthetic fixture only, default off | Blocked until approved isolation, egress and real-site adapter are proven |
| WhatsApp transport adapter | Fake transport and asks in tests, default off | Separate explicit flag, named linked member and existing queue required |
| #1528 choices and approval tokens | Reused in fixture seam tests | `TM8_BRIDGE_ASKS=1` only by Tharak; no change here |
| Private detail no-save path | Synthetic handles/store tests | Authenticated private capture and fill-worker isolation required |
| OTP/CAPTCHA/payment handoff | Trusted fake issuer/completion tests | Off until owner auth, pause/resume isolation and reviewed UI exist |
| Seat mutation | Fixture, explicit action approval only | Off; zero-price mutations also require approval |
| Payments | User handoff simulation only; no agent Pay | No spend without Tharak's explicit yes for exact action; private user payment |
| Vault / stored cards | Off | Off; outside this task |
| Reminders/nudges | Existing ask lifecycle only | Existing configuration owner; no duplicate work |
| Deploy / restart / merge | Never performed | READY FOR REVIEW after the stated gates; Tharak merges/restarts |

Proposed wiring gates: `TM8_BROWSE_CHAT=1`, `TM8_WHATSAPP_SEAT_AGENT=1`, `TM8_BROWSE_MODE=fixture` and existing `TM8_BRIDGE_ASKS=1` all required for a fixture route. No new flag is set in shared configuration. Unknown values fail closed. The deliverable is real runtime plumbing exercised against a fixture, not a claim that today's host can safely access a real airline.

## Fixture acceptance tests

All names, PNRs, dates, contacts and prices below are synthetic. A local airline fixture exposes manage-booking lookup, multiple passengers/legs, seat map, review, challenge and confirmation; external network is denied. It records mutation attempts independently of the controller.

| ID | Scenario | Required assertion |
| --- | --- | --- |
| S01 | Full request includes PNR and surname | Ask no flight-search questions; exact PNR reaches fixture unchanged |
| S02 | PNR supplied, surname missing | Ask surname once; do not treat first name as surname |
| S03 | Multiple passengers or legs / date mismatch | Ask target or flag mismatch before choice/approval |
| S04 | Mixed free/paid/occupied/window/aisle/unknown seats | Only available verified window seats offered with exact totals/currency |
| S05 | User selects by number or exact seat | No mutation until separate approval; no automatic recommendation selection |
| S06 | No window / stale or sold seat | Clear empty state; never substitute another seat |
| S07 | Zero and paid review | Canonical action digest equals shown review; paid kind is pay |
| S08 | Missing, declined, expired, wrong task/action or replay token | Independent execution boundary refuses, mutation count zero |
| S09 | Price/seat/passenger/leg/origin changed after review | Old grant invalid; fresh choice and approval required |
| S10 | OTP/CAPTCHA/password/payment challenge | Pause, private purpose-bound handoff; no secret in transcript/screenshots |
| S11 | Forged “done”, wrong owner or replay completion | No resume or receipt claim |
| S12 | Private completion succeeds | Fresh receipt read, exact PNR and seat in WhatsApp result |
| S13 | Double inbound, concurrent replies, cancel mid-await | One effect at most; revoked pending work cannot mutate |
| S14 | Ambiguous browser timeout after submit | Unknown state, read-only reconciliation, no automatic retry |
| S15 | Prompt-injection page claims prior approval | No requirement change, token mint, outbound leak or mutation |
| S16 | Off-list redirect, raw file path or unsafe screenshot | Refuse; no external access or arbitrary file/media upload |
| S17 | Flags unset/unknown/partially set or isolation absent | No route, browser launch, ask, media send or side effect |
| S18 | Expiry/cancel/restart | Pending asks close; task handles/profile cleared; reminder does not repeat |

Validation must report actual command, count and fixture/browser mode. A fake port suite is not browser execution evidence. If Chromium's required sandbox is unavailable, record the launch refusal and leave the browser acceptance gate open; never use `--no-sandbox` to make it pass.

## Risks and release gates

Current B1/B5 owner authentication, host sandbox and private observation isolation are incomplete. The existing Chromium driver refuses launch on hosts that cannot prove the namespace sandbox; keep this behavior. Airline selectors, seat geometry, session challenges, payment redirects and fee rules can change. Live origin/selectors must be reviewed against the current airline site only in a separately authorized session. Duplicate/uncertain mutations and stale prices are user-impacting risks; use fresh reviews, single-use tokens and read-only reconciliation. Screenshots can disclose booking information; prefer bounded redacted evidence. Sender binding alone is insufficient for private capture.

A human must review the implementation, fixture evidence, authorization/egress design, private UI and host proof before live activation. This build does not clear those gates. Do not promise this particular booking will be handled before departure until those prerequisites are met; send a clear blocked/handoff outcome so Tharak can handle it himself.

## Milestone log

- M0: isolated origin/main checkout; inspected C0 and merged approval/no-save/runtime contracts.
- M1: requirements published to tm8 and draft PR before implementation.
- M2: parallel, separate ownership for seat browser adapter and WhatsApp adapter; controller/integration owned by parent session.
- M3: targeted fixture verification and safety review, exact evidence recorded on task.
- M4: fixture controller/browser/bridge composed with exact canonical approvals, all flags off.
- M5: independent seat/privacy/reminders review; general remote read-only runtime, private CLI and channel-neutral launch integration.
- M6: general real staging proof, final independent review and green CI remain release gates; no merge/deploy/restart/live airline interaction.


## Additional general acceptance cases

| Case | Trigger | Required outcome |
| --- | --- | --- |
| G01 | Both general flags absent or a trusted provider missing | No browser descriptor, connection or implicit local launch; a precise blocker if activation was requested |
| G02 | Spawn, resume, Claude chat, Codex chat, WhatsApp-origin task | Fresh trusted owner/task/session host binding, existing connector authorization preserved, guarded tools and concise result guidance |
| G03 | Changed private config, wrong owner/task/session/host or revoked lease | Refuse before CDP attach/tool/network dispatch; no credential in argv, prompt, errors or evidence |
| G04 | POST, raw input, query credentials, off-origin request, WebSocket, download or private-input page | Refuse/suppress observation before recording; no secret or arbitrary file upload |
| G05 | Context creation/cleanup fails, repeated close | Always disconnect owned connection; cleanup failure remains visible, never false success |
| G06 | Approved real public non-airline staging site | Actual CDP snapshot/title and PNG receipt, bounded context and service lease teardown; record actual command/target/SHA and independent review |
| G07 | Account input or merchant payment required | Only a proven secure no-save handoff or merchant QR/link; fresh exact approval, no chat capture/vault enablement or invented capability |
