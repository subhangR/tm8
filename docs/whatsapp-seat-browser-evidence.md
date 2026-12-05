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
