# Seat fixture browser adapter evidence

Open when integrating or reviewing the fixture seat browser adapter or checking its browser execution gate. This file records implementation boundaries, exact commands and observed limitations for task 01a246ce-0c01-7dde-9030-1d34fadb8d84.

## Implementation

`createSeatFixtureBrowser` in `packages/browse/src/seat-change/index.ts` returns the contract `SeatBrowserPort`. Its trusted constructor requires a `BrowserDriver`, current `ScopeAuthority`, scope, local fixture mapping, `ApprovalTokenVerifier`, and environment. All four seat flags must match the contract. No Page/control handle reaches the conversation. Parent integration owns package exports and dependency declarations.

It uses the existing `BrowserSessions` disposable lifecycle and mandatory authenticated fixture proxy. Only `http://seat-fixture.test/` GET and the exact `/commit` POST are supported. `FixtureTransport` accepts only a loopback mapping and never resolves an airline host. The proxy independently refuses external destinations, query leakage and unapproved effects. The driver and its required Chromium sandbox are unchanged.

Each inspection/review freshly navigates and extracts a bounded, schema-validated synthetic DOM document and validates the exact form action, method and button. It asks surname/passenger/leg only when missing, rejects date/time/identity mismatches, distinguishes geometry and availability, and refuses non-window or unavailable selections. No screenshot is returned: sanitization has not been established.

Confirmation independently obtains a fresh review, compares every returned review field, rebuilds the canonical action digest, refuses every payable action, and consumes the existing canonical approval token at the execution boundary. The trusted bridge verifier owns owner authentication and atomic task/action/expiry/replay verification; there is no second token format. A zero-price action uses `check_in` with exact zero amount and currency as required by parent integration. Canonical lines bind booking, passenger, leg, date/time, seat label/id, restrictions, total, POST target and fixture revision. The mandatory identity entries match the controller template exactly: `Booking: {pnr}`, `Passenger: {passenger}`, `Flight: {leg}`, `Departure: {date} {time}`, `Seat: {label}`, and one `Restriction: {restriction}` per restriction. Additional entries bind the seat ID, total, endpoint and revision. The bridge/controller must display these lines verbatim.

After successful consumption, one exact effect permit is reserved and burned through `EgressPolicy.authorize` before transport. The synthetic server independently checks booking, passenger, leg, available free window seat, and revision before applying one change. An attempted dispatch permanently prevents another attempt, including timeout; reconciliation uses fresh read-only assignment evidence. The fixture receipt `Fx-Receipt-aB09` is returned verbatim. Cancellation during verifier consumption prevents dispatch. Close revokes egress, closes the session/profile and proxy, and preserves any cleanup failure across repeated close calls.

## Commands and results (2026-12-05 UTC)

No install or download was performed. Existing dependency trees were linked into ignored `node_modules`; those links are not deliverables. Tests resolve the focused contract source facade because this worktree has no built monorepo contract dist.

```
node node_modules/vitest/vitest.mjs run --config packages/browse/test/seat-change/vitest.config.ts
```

Result: **27 passed, 1 skipped**, one test file. Mode: real local HTTP fixture + real authenticated proxy/transport/effects boundary + deliberate Page double. This is not Chromium execution evidence. Coverage includes missing fields, mismatch, mixed seats, exact price/currency, free canonical approval, all verifier refusal reasons, stale price/restriction/revision/passenger/leg/sold state, caller tampering, paid refusal, all four challenges, uncertain dispatch reconciliation, concurrent confirmation, cancellation during token consumption, closed/disabled behavior, unknown flags, off-list requests, and unapproved POST denial.

```
/home/tm8/tm8/node_modules/.bin/tsc -p packages/browse/test/seat-change/tsconfig.json
```

Result: exit 0; targeted source, fixture and test typecheck. This does not claim a full monorepo build.

```
TM8_BROWSE_BROWSER_TEST=1 \
TM8_BROWSE_EXECUTABLE=/home/tm8/.cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell \
node node_modules/vitest/vitest.mjs run \
  --config packages/browse/test/seat-change/vitest.config.ts \
  -t 'actual sandboxed Chromium'
```

Result: **1 failed at launch, 24 skipped** at the time of that attempt (three subsequent non-browser checks raised the default suite to 27). Existing `LocalDisposableDriver.launch` refused with `BrowseError: isolation_unavailable`, through `BrowserSessions.open`, before fixture DOM interaction. No `--no-sandbox`, sandbox relaxation, alternate launcher, external traffic or install was used. The driver intentionally does not expose Chromium launch details; this receipt cannot diagnose a more specific sandbox cause. **Actual browser execution acceptance remains open.** Re-run the opt-in test on an independently approved host that satisfies the existing driver isolation requirement.

## Limitations and integration handoff

This is a synthetic fixture adapter, not a live airline adapter. The only PNR accepted is `ZYX123`; surname `Finch`, passengers `Ada Finch`/`Ben Finch`, legs `FX100`/`FX200`, date `2030-12-06`, time `23:40` are synthetic. No live-site selectors, real booking lookup, WhatsApp delivery, authenticated private takeover, secret capture, no-save handle consumption, or payment execution is implemented here. Private input remains disabled. Challenges return a halt condition to the parent controller; chat “done” cannot produce a receipt.

No screenshots, secrets, external pages, shared flags/configuration, vault writes, deploys, restarts or merges were performed. All flags remain default off. Parent integration must wire the narrow factory through trusted services, display the canonical action verbatim and preserve the open browser/isolation gate. Tests use a deliberately synthetic verifier and do not prove production bridge owner authentication; production must inject the established bridge verifier.

## Remote CDP follow-up (2026-12-05 UTC)

Task `01a246da-5c17-75df-8e08-53fefa7d64c1` adds `RemoteCdpDriver` in `packages/browse/src/remote-cdp.ts`. The client uses `playwright-core.chromium.connectOverCDP`; it never launches or downloads Chromium, installs libraries, requests root, or falls back to a local browser. The original local browser execution gate above remains open: the owner reports missing host Chromium libraries and forbids dependency installation without approval.

Only trusted executor composition may supply the broker, service-origin allowlist, environment and proxy. All four existing flags must exactly match (`TM8_BROWSE_MODE=fixture`, `TM8_BROWSE_CHAT=1`, `TM8_WHATSAPP_SEAT_AGENT=1`, `TM8_BRIDGE_ASKS=1`). No endpoint or credentials are accepted from chat/model. HTTPS/WSS endpoints must match the trusted origin allowlist; URL credentials/query/hash are rejected. Authentication travels in headers. Provider errors are replaced with fixed error codes and never logged by this driver.

Before CDP attach, a lease must match owner/task/session/job/policy version and a fresh random generation. The broker must attest a dedicated sandboxed browser, fresh nonpersistent profile, the exact authenticated policy proxy, blocked direct egress, and `seat-fixture-v1` policy. Lease/profile identifiers cannot repeat on the same driver. Expiry is bounded to 20 minutes; the broker MUST enforce expiry and orphan cleanup server-side even after client death. The local client also closes on expiry. Proxy enforcement is an external broker/service responsibility, not established by trusting browser launch arguments. A remote service cannot simply use the host's loopback fixture proxy: a reviewed fixture-network arrangement is still required.

The driver refuses all existing/default CDP contexts and creates a new context with downloads disabled and service workers blocked. Browser WebSockets are denied; extra pages close; dialogs/downloads are dismissed/cancelled; file chooser triggers cleanup. Closing attempts context close, browser disconnect/close and broker revoke independently, including after setup/transport errors and partially failed acquisition. Broker revoke must terminate the remote browser, erase its profile and revoke credentials, not merely disconnect CDP. Any cleanup failure persists across close calls and poisons later launches on that driver.

Comparison selected **Steel Browser**, with Browserless a fallback pending licence review. This code is a vendor-neutral lease contract, not a deployed Steel API broker. A stock Steel endpoint may expose a default CDP context and will be refused. Service adaptation and review must establish exclusive disposable instances, authenticated TLS gateway, sandbox isolation, bounded expiry, fixture-only network enforcement and profile destruction before any real connection. No service was started, deployed or contacted. Real remote execution and live-site/account acceptance remain **unproven**.

Canonical seat-review lines match the parent's integrated fix (`db4e89d45`/`bb1abd995`): exact `Booking:`, `Passenger:`, `Flight:`, `Departure:`, `Seat:` and separate `Restriction:` entries, plus seat ID, total, endpoint and revision. Parent integration is raising the bridge ceiling from eight to sixteen lines with existing 300-character line bounds; reviews exceeding that ceiling must fail closed. This supersedes the initial eight-line aggregation in commit f9009a678; no restriction text is combined or omitted.

Focused fixture commands (existing ignored dependency symlink only; no installation):

```
node node_modules/vitest/vitest.mjs run --config packages/browse/test/remote-cdp/vitest.config.ts
node node_modules/vitest/vitest.mjs run --config packages/browse/test/seat-change/vitest.config.ts
/home/tm8/tm8/node_modules/.bin/tsc -p packages/browse/test/seat-change/tsconfig.json
```

Observed: remote suite **32 passed**, fake broker and fake CDP transport only; seat suite **27 passed, 1 skipped**, real local synthetic HTTP fixture/proxy with Page double. Seat focused typecheck exit 0. Remote focused typecheck exit 0 using the parent-owned `BrowserDriver.kind` union (`remote-cdp`) from `feat/whatsapp-seat-agent`; the union change belongs to parent integration. These checks prove refusal/lifecycle behavior against doubles, not remote service isolation or Chromium DOM execution. No live flags, sites, accounts, vault, payment, deploy, install, root workaround or merge were used.

## Local general-runtime follow-up (2026-12-05)

Tharak requested guarded local Chromium as the default, with remote CDP retained explicitly. The existing local launcher remains sandboxed (`chromiumSandbox:true`), fresh-profile-only and authenticated-proxy-only. Its separate public-readonly mode checks both general flags and disables JavaScript. The shared general guard still refuses input, accounts and mutation calls.

A second actual launch attempt before any navigation returned `isolation_unavailable`; no sandbox bypass or install was attempted. Pinned Playwright1.58.2 expects a missing `chromium-1208` binary. An existing `chromium-1234` cache entry is a different browser revision; `ldd` reports missing ATK/AT-SPI, CUPS, ALSA, GBM, Cairo/Pango and X11 libraries. Successful local browser execution and version compatibility are unproven. The one owner command and separate user-namespace prerequisite are in general-browser-runtime.md. No real booking or payment was touched.
