# WhatsApp seat bridge adapter evidence

Open when wiring or reviewing the fixture seat-agent bridge session. This records the adapter hook, fake test evidence and remaining integration responsibilities.

The adapter is `packages/server/src/bridges/seat-agent/index.ts`. It exposes `createSeatBridgeSession(deps): Promise<SeatBridgeSession | null>`. `SeatBridgeSession` implements the contract's `SeatBridgePort` and adds `close()`.

## Integration hook

After the existing authenticated inbound transaction commits, the parent can construct a session with:

- `env()` returning current environment values. All four flags must match exactly: `TM8_BROWSE_CHAT=1`, `TM8_WHATSAPP_SEAT_AGENT=1`, `TM8_BROWSE_MODE=fixture`, `TM8_BRIDGE_ASKS=1`. No config changes are included.
- A trusted `binding` containing `identityId`, `bridgeId`, `taskId`, and the named linked `approverMemberId`. These are server-established values, never parsed from page/model instructions.
- `authorize(binding)` rechecking existing access, allowlist and linked-member authority before each new effect. Missing dependencies or failed authorization refuse construction; loss of authority terminates pending decisions.
- The existing `createBridgeAsks(...)` instance as `asks`, and the existing server `Db`. Text uses `postBridgeNotice` with its checked, rate-limited, idempotent outbox path. The optional notice injection exists for tests.
- `discardTask: taskId => oneTimeValueStore.discardTask(taskId)`. No private input asks, vault, or reminder scheduler are introduced.
- Optional `evidence.publish(...)`: an authorized task/bridge-bound resolver and checked outbox publisher for opaque sanitized evidence. It must independently enforce sanitization, MIME, size, authorization, ordering and delivery checks. The adapter accepts only a conservative opaque identifier, never a path or URL. Without this capability it sends a short text fallback; it does not upload anything.

Pass the returned session as `bridge` to the parent's `SeatChangeFlow`. Pass the existing canonical `ApprovalTokenVerifier` separately to the independent execution boundary; this adapter does not consume, mint or replace approval tokens. Call `await session.close()` in the controller/integration `finally` block on every outcome. On cancellation also close the browser profile and revoke handoff grants in the controller. Cleanup failures surface and `close()` can be retried.

Choice and approval waits use existing open/get/cancel state, bounded to at most 15 minutes (default polling 250 ms). Only one decision can be outstanding on a session. Asks are bound to the task, bridge, kind and named member; approval reviews are snapshotted and hashed with `gatedActionDigest`. Zero-price reviews must include an explicit amount and currency. Nonzero reviews require `pay`; payment execution remains the parent's private-handoff responsibility. Unspent grants remain tracked until close so cancellation revokes them. Decline, expiry, invalid replies/grants, lost authorization and cancellation close the decision session and discard task values. A terminal notice after closure must use the parent's checked notice path.

The parent owns one flow per task, inbound replay deduplication, routing and restart reconciliation. The adapter's per-session outbox keys prevent queue retries from duplicating a notice; they do not claim durable flow recovery across worker restarts. No main, routes, runtime, controller, contract or shared configuration files were changed in this lane.

## Actual verification

Run from `packages/server`:

```sh
./node_modules/.bin/vitest run --config test/bridges/seat-agent/vitest.config.ts
./node_modules/.bin/tsc -p test/bridges/seat-agent/tsconfig.check.json
```

Vitest 4.1.11: **1 file, 28 tests passed**, fixture flags, fake asks, fake checked notice and fake evidence publisher. Coverage includes all four missing/unknown flags, forbidden live mode, absent cleanup, unauthorized binding, canonical review snapshot/digest/grant, named-member choice, concurrent decisions, decline/expiry/cancel, local timeout, cancellation during open, flag disablement, wrong ask id/bridge/task/kind, wrong/expired/spent grant, priced action validation, ordered notices, raw path/URL rejection, media fallback/refusal, read failure and cleanup retry. Source aliases ensure tests use this branch's contract rather than stale built output.

Targeted TypeScript check: passed with no emission. `git diff --check`: passed. Existing dependencies were reused through ignored symlinks; no install or download occurred.

This is fake port evidence, not browser or database execution evidence. There were no WhatsApp sends, external airline requests, real bookings, payment, deployment, restart or flag activation. Live mode and authenticated private capture remain outside this fixture build.

Private handoff capability: `sendPrivate` is absent unless `privateDm` is injected. Its `authorize(binding)` must independently establish an authenticated owner DM, and its `send` must use checked queued delivery to that owner. It accepts text only, checks current flags and bridge authority, and refuses on failed DM authorization or delivery. It never falls back to the ordinary conversation notice or evidence path. The controller must refuse private handoff when the capability is absent. A fake test verifies capability absence, authorized delivery and denied-owner refusal without fallback.

Existing ask limits: bridge asks accept 2–9 options. For one available seat the adapter adds an explicit “Do not change the seat” alternative; that answer returns null. More than nine choices are refused so the controller must paginate or offer a bounded shortlist explicitly. A fake test verifies the single-seat alternative and oversized-list refusal.
