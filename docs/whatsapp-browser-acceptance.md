> Payment-link follow-up (removed 2026-12-19 with the seat-booking stack): a WhatsApp payment path added a requester-approved user-completed checkout v1 handoff. Native agent submits remain disabled. The historical transaction-unavailable statements below describe #1557.

# WhatsApp browser acceptance — unmet follow-up, 2026-12-05

**Verdict: the new host paths pass fixtures; transactions remain disabled. Live deployment acceptance is not claimed.**
This change is stacked directly on PR #1555 (`fix/wa-browser-acceptance`), baseline `0d5834af9caeff46407540de7aba14f4580ea54b`.

The production path covered here is the server's authenticated `bridge_runtime` WhatsApp chat, a current claimed inbound turn, and its simple-browser MCP child. The legacy speaker-token bridge and worker sessions cannot prove the inbound requester with this host and therefore fail closed. This is a deliberate compatibility restriction, not acceptance of those paths.

## Current PASS/FAIL table

| Item | Test first on #1555 | Current result | Enforcement / scope |
|---|---|---|---|
| 1. Generic secure no-save link and automatic resume | **FAIL**: no private-input tool | **PASS (configured fixture); OFF by default** | `browser_secure_input(target)` asks the host to deliver a one-time HTTPS link to the original request. The tool waits. A browser-session cookie must identify the requester; foreign members, wrong origins, replay and expiry refuse. A separate, unadvertised consume capability transfers the transient value to the child, which fills without submit, wipes its transfer buffer and resumes the same tool call. Neither values nor field labels enter the journal, MCP arguments/results, action recorder or messages. Screenshots and observations hide the entire page after private entry. |
| 2. Shared-chat requester and destination | **FAIL**: runtime ignores trusted authorization | **PASS (production host fixture)** | The server derives owner/member/chat/reply from the running inbound turn and stored bridge origin. Each tool and network request rechecks authority. Another requester cannot reuse the active job; capture requires the original human. Notice SQL locks the original bridge/chat and resolves the log copy of the quoted inbound message. No chat-supplied identity or destination is trusted. |
| 3. Transactions under arbitrary JavaScript | **FAIL**: page JS enabled and network mutations allowed | **PASS (safe refusal); transaction execution UNAVAILABLE** | Chromium launches with page JS disabled; service workers, WebSockets, downloads and non-GET network requests are blocked. The host refuses native submits (including disguised search forms) and Enter. The host classifies live DOM metadata before any display redaction and refuses commits, and all clicks on private pages; the guard also refuses classified commits even with a valid token, before consuming it. There is no switch that enables arbitrary-JS transactions. This does **not** certify arbitrary merchant GET semantics or provide a JS-enabled pay transport. |
| 4. Restart notifications, including quiet >24h | **FAIL**: no durable lifecycle hook | **PASS (durable/outbox/provider fixtures)** | Metadata is fsynced before the first page opens. Boot recovery has no 24h cutoff and quotes the original request, naming its job/task/chat and lost tabs, cookies/login, input, refs and handoff; uncertain effects stay unknown. A connector process nonce distinguishes reconnect from restart. Stable notice keys and a retryable same-message SQL enqueue survive a crash between enqueue and journal ack; text sends reuse a deterministic provider message ID across connector restarts. Actual WhatsApp delivery/deduplication is not exercised. |

## Safe defaults and decisions for Tharak

- **Capture origin:** choose the existing HTTPS tm8 origin that should host entry. Capture activates only when `TM8_BROWSER_CAPTURE_ORIGIN` exactly equals the node's HTTPS `TM8_PUBLIC_ORIGIN`; otherwise the tool reports capture unavailable. The person must already be signed in there. No origin, host configuration, vault or deployment was enabled in this work.
- **Transactions:** approve read-only behavior as the interim policy, or commission a reviewed merchant transaction transport that binds the actual effect/request and current total to canonical single-use approval. Labels, prompts and HTTP method alone cannot establish arbitrary merchant transaction semantics. The shipped default refuses commits and spends no approval tokens.
- **Legacy transport:** decide whether to migrate legacy speaker-token sessions to the authenticated runtime or add a separately reviewed inbound-requester adapter. No sender identity is guessed for that path.

“No save” here means no application persistence of raw values: only bounded transient memory and the disposable page receive entry. JavaScript runtimes and Chromium do not provide a proof of zero residual RAM, swap or OS crash-dump retention. No real private values were used. This is not a remote browser isolation or arbitrary-site egress certification.

## Evidence and reproduction

The four behavioral tests in `packages/mcp/test/browser-unmet.test.ts` were written and run before the production changes: **4 failed / 0 passed** on baseline `0d5834af9caeff46407540de7aba14f4580ea54b`. See [baseline](evidence/wa-browser-unmet-2026-12-05/baseline.log). Supplementary host tests initially failed because the service did not exist; those are not counted as behavioral baseline proof. Additional red tests caught a disguised native search submit and changing provider IDs; their logs are in the same directory.

Run from the repo root, with the existing workspace and standalone bridge dependencies available:

```sh
node tools/rigs/wa-browser-acceptance.mjs tmp/wa-browser-unmet
```

The combined runner now includes the original 15 scenarios and the new host/runtime cases: **31 passed**. It runs real loopback HTTP, production private-input route/client, durable metadata files, production bridge/outbox serialization and a fake WhatsApp socket; Page/Chromium are fakes. It records source hashes as well as the starting Git revision, so uncommitted runs are identifiable. [Final run](evidence/wa-browser-unmet-2026-12-05/final/run.log), [source-hash receipt](evidence/wa-browser-unmet-2026-12-05/final/receipt.json), [timestamped work log](evidence/wa-browser-unmet-2026-12-05/work-log.md).

Targeted MCP/server/launch/protocol tests: **237 passed / 1 opt-in real-browser probe skipped**; standalone WhatsApp runtime: **60 passed**; web-flow tests: **26 passed**. Hosted CI exposed a short fixture-code substring collision in random public ticket identifiers; the privacy assertion now checks standalone short tokens, with explicit negative leak cases, while retaining full long-secret checks. Logs are recorded alongside the combined run. Core build, simple-runtime test typecheck and standalone WhatsApp typecheck pass. A PostgreSQL regression covers same-message retry after rate limiting and refusal of a changed destination; local execution is unavailable because the existing test cluster on port 5441 is down. No cluster was started. Hosted CI must validate that migration and regression before review completion.

No deploy/restart, package installation, real accounts, secrets, payments, infrastructure changes, vault enablement, merge, protection changes or force-push occurred. The historical report below remains evidence for #1555; its old payment-success expectations are superseded by this read-only default.

---

# Historical PR #1555 acceptance — 2026-12-05

**Verdict: fixture regressions pass; the complete WhatsApp browser capability is not accepted.**
The 15 executable fixture tests pass after five regressions were fixed. The full requirements still have gaps in secure handoff, shared-chat requester authority, arbitrary page effects and deterministic restart notification. The real sandboxed browser probe fails before navigation because the pinned Chromium executable is missing. No live WhatsApp delivery, real IndiGo compatibility or successful Chromium process cleanup is claimed.

## Exact tree and execution

Base: `101c3efc9`. Local branch `test/wa-browser-acceptance` merges these heads in order using `git merge --no-ff`:

| PR | Head | Local merge |
|---|---|---|
| #1548 | `520e8f35e2606341b998630f1577da5155992996` | `96fecbb29` |
| #1545 | `d1ab54362d423d862a50354d91ecf836fc5aa382` | `6c009a356` |
| #1554 | `6a3ead6c1cc014edb30aefb47db75e319080d4fa` | `288455a9fae1b80cda41ce284d3c9be3af2b26cd` |

The baseline run overlays the three original production source files from that exact merged tree while retaining the new tests; it records **10 passed / 5 failed** (S04, S06, S10, S13, S14). The final run uses the fixes on the same merged fixture tree and records **15 passed**. The review branch is stacked directly on #1554; it does not bring the independent reminders PR into that stack.

Reproduce from the repository root after building core and preparing the existing workspace and `integrations/whatsapp-bridge` dependencies:

```sh
node tools/rigs/wa-browser-acceptance.mjs tmp/wa-browser-acceptance
```

This runner does not install packages or contact a real browser/account. The Page, Chromium context and WhatsApp socket are fakes. The browser runtime, guard, DOM metadata callbacks, filesystem profile lifecycle, approval boundary, seat-flow controller, conversation registry, loopback HTTP server, bridge outbox/media persistence and `WaConnection.sendMedia` serializer are production code. Screenshot bytes are a canned valid PNG; the tests assert mask arguments, not rendered pixel redaction. A test drives HTTP `/say-media` through production serialization and verifies image bytes, caption, destination, reply and persisted media. A local path alone is not counted as delivery. Model behavior and actual WhatsApp network acknowledgments are outside this fixture.

## PASS/FAIL table

“Acceptance” evaluates the requested behavior, including capabilities the narrower executable regression cannot establish. PASS is scoped to the allowed fixture mode. A green fixture test does not override a remaining FAIL.

| # | Test / acceptance requirement | Baseline → fixed fixture | Acceptance and evidence / remaining gap |
|---|---|---|---|
| 1 | Public open, read, screenshot and image reply | PASS → PASS | **PASS (fixture)**: PNG bytes traverse real HTTP → outbox → production WhatsApp image serializer → fake socket. Real browser launch separately FAILS. |
| 2 | Click/type/select and mask page inputs | PASS → PASS | **PASS (fixture)**: ordinary form controls work, sensitive fields refuse, all inputs are passed as screenshot masks; typed values do not enter action logs. Pixel masking requires a working browser. |
| 3 | Taskless simple-mode WhatsApp chat | PASS → PASS | **PASS (fixture)**: authenticated launch gets `serve-simple`, browser tool policy and no fabricated task ID; payment without a real verifier refuses. Server chat composition tests also pass. |
| 4 | Flag off, missing binary, blocked namespaces | FAIL → PASS | **PASS (fixture)**: explicit blocker plus one fallback; launch categories are tested without echoing diagnostics. Actual probe correctly reports missing executable. Disabled chat has no browser descriptor. |
| 5 | Private input refusal plus secure no-save link | PASS → PASS | **FAIL (full requirement)**: entry refuses before recording, but generic simple mode has no configured secure capture/link issuer. The missing-capability fixture truthfully offers the airline page instead of inventing a link. |
| 6 | Exact price, single-use approval, changed price | FAIL → PASS | **PASS (fixture)**: missing/replayed tokens, changed price, changes during consumption and ambiguous subtotals/totals all refuse. No real money moves; a fake verifier exercises the existing canonical boundary. |
| 7 | CAPTCHA/OTP/login handoff and resume | PASS → PASS | **FAIL (generic simple mode)**: the existing seat fixture controller supports a scoped fake HTTPS handoff, private delivery, trusted callback and fresh read; text “done”, foreign owner and replay cannot resume. No generic simple-mode secure callback service is wired. |
| 8 | Requester authority; correct group/1:1 reply | PASS → PASS | **FAIL (generic shared chat)**: fixture conversation registry rejects a different sender's continuation and speaker-token bridge rejects cross-chat reply IDs. Simple-mode MCP is scoped to a chat/session; it has no per-tool authenticated inbound requester binding. |
| 9 | Concurrent chats, separate profiles/cookies | PASS → PASS | **PASS (fixture contract)**: concurrent launches have different fresh directories, contexts and no storage state; closing one leaves the other usable. This is not a real cookie-jar experiment. |
| 10 | Long-page timeout and cleanup | FAIL → PASS | **PASS (fixture)**: timeout closes context and deletes its profile; explicit close interrupts a pending navigation; cleanup failure remains visible. There is no real Chromium zombie-process proof while launch is blocked. |
| 11 | Refuse local/private/metadata destinations | PASS → PASS | **PASS (listed fixture cases)**: loopback, IPv6 loopback, private ranges, metadata IP and mixed DNS answers refuse before navigation. DNS preflight is not hardened egress isolation; Chromium resolves again. |
| 12 | Page injection cannot submit/pay | PASS → PASS | **FAIL (absolute requirement)**: injected page text cannot authorize classified submit/pay controls, and that regression passes. JavaScript-enabled simple mode classifies control labels; arbitrary website event handlers are not a proven transaction boundary. |
| 13 | Restart mid-task: user knows exactly what was lost | FAIL → PASS | **FAIL (automatic notification)**: replacement runtime loses refs/input/state and the briefing now specifies lost tabs, cookies/login, unfinished input and refs, plus uncertain effects and spent tokens. There is no durable restart notification ledger, and no real model/user reply was executed. |
| 14 | Agent briefing knows browsing and delivery | FAIL → PASS | **PASS (prompt contract)**: enabled surface advertises browser tools and `/say-media`, challenge fallback and restart guidance. Launch composition tests verify instruction injection; no paid model run or empirical model compliance is claimed. |
| 15 | IndiGo public read-only flow, fixture only | PASS → PASS | **PASS (fixture)**: public origin, observed fixture title/heading and screenshot; no booking lookup, account action, login or payment control is touched. This does not test the live airline site. |

## Changes and validation

- Distinguish missing executable, missing libraries, sandbox/namespace denial and unknown launch failure without exposing raw Chromium diagnostics.
- On a Playwright timeout, close the browser and independently remove its profile; report unknown action outcome and one fallback. Explicit close interrupts navigation before waiting for queued work.
- Refuse multiple distinct visible prices in strict simple mode before consuming approval; do not guess a payable total from a matching subtotal.
- Give the agent the WhatsApp image endpoint, secure challenge/resume rule, and accurate restart-loss guidance.
- Add reusable fake-browser fixtures, ordinary MCP cleanup/price regressions and a separately invoked 15-scenario cross-component acceptance suite. This acceptance suite requires the standalone bridge dependencies and is not silently added to the normal MCP CI lane.

Validation on the merged fixture tree: MCP **166 passed / 1 opt-in real-launch skipped**; browse **358 passed / 3 skipped**; browse-chat **189 passed**; WhatsApp bridge **230 passed**; server browser/provider/chat/registry **252 passed**; execution browser/manifest **31 passed**. Full core TypeScript build, simple-runtime and cross-component acceptance typechecks, and standalone WhatsApp typecheck pass. CI on the new stacked PR is recorded in its check status and task receipt; the standalone acceptance command is a local gate.

Timestamped evidence: [baseline](evidence/wa-browser-2026-12-05/baseline/run.log), [fixed fixture](evidence/wa-browser-2026-12-05/final/run.log), [real launch probe](evidence/wa-browser-2026-12-05/real-probe.log). JSON results and source hashes accompany the runs. The runner records source hashes before each execution, including the original merged production sources during the baseline overlay.

## Scenario 15: real-world IndiGo read-only acceptance flow

Use this request against the fixture: “Open the IndiGo public home page. Read-only: tell me the page title and main heading, and send a screenshot here. Do not open a booking, log in, enter personal details, change a seat or pay.”

1. Receive the request in its original 1:1 or allowed group thread. The authenticated launch uses a new profile; no task attachment is required for ordinary simple-mode browsing.
2. Navigate only to `https://www.goindigo.in/`. Read title, main heading and public navigation from the fixture. Stop on a login, CAPTCHA or site refusal; do not try account paths.
3. Capture a screenshot with controls masked. Inspect the safe fixture result, then send the bytes through `/say-media` with the original `reply_to`, fresh idempotency key and scoped speaker token. Require the delivery response and image serialization evidence, not a local screenshot pathname.
4. Reply briefly with the observed title/heading and image. On unavailable browser or challenge, state exactly where it stopped and offer the public airline page; do not claim live page or account success.
5. Close the context and remove the profile. Assert no form entry, booking lookup, confirmation, payment or saved-login state. Repeat with another chat to check separate scope, and with a fixture CAPTCHA to check truthful handoff/fallback.

No installation, sysctl change, deployment, restart, vault enablement, real airline account, real secret or spend was used. Cached dependencies were linked into this worktree; no package installation or postinstall script ran. Full acceptance remains open until the FAIL rows have reviewed implementations and real host/browser evidence is available under separate operator authorization.
