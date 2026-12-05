# Timestamped work log (UTC)

- 2026-12-05 20:20 — Read assigned scope and PR #1555; branched `fix/wa-browser-unmet` directly from `fix/wa-browser-acceptance`. No live services were changed.
- 20:25 — Wrote four runtime boundary tests before production edits. Baseline run: 4 failed (missing secure-input tool, ignored requester authorization, page JS enabled, no durable lifecycle hook). `baseline.log` records the failures and start time.
- 20:27 — Added supplementary host tests before the host service existed; `host-baseline.log` records missing-module failures, not behavioral acceptance proof.
- 20:29 — First runtime/host implementation: 8 new tests pass. Added metadata journal, authenticated capture/consume, requester and destination checks. Capture origin remains unconfigured.
- 20:31 — Connector restart test fails before the process-nonce hook; implemented nonce-based invalidation and retained notification retries without a 24h age limit.
- 20:34 — Recorded progress on tm8 task 01a247dd-b0ed-7706-9920-7e3e65169a97. Identified persistent outbox-refusal replay; added migration 452 to retry the same notice/message through canonical policy checks, with a matching PostgreSQL regression. Existing test Postgres on 5441 is unavailable; no cluster started.
- 20:35 — Real loopback host/client route tests pass: foreign requester, wrong origin, runtime instead of human, replay and model-visible capture-token consumption all refuse. Raw fixture value is absent from the journal and notices.
- 20:38 — Targeted suite: 234 passed / 1 opt-in real-browser probe skipped. Standalone WhatsApp runtime: 59 passed.
- 20:41 — Wrote provider-replay regression before changing send IDs; baseline fails (`provider-replay-baseline.log`). Stable text message IDs implemented; standalone runtime now 60 passed.
- 20:43 — Combined runner initially lacked a cached root Vitest link; linked the existing dependency, without install. Combined original/new fixtures pass. Core and standalone typechecks pass.
- 20:45 — Added a disguised-search-form regression; it fails before the fix (`submit-bypass-red.log`). Native submits and Enter now refuse independently of labels or search roles. Combined runner passes 29 cases after this fix.

Decisions shipped: scripts disabled and transactions refused; no raw entry in MCP; capture off unless the trusted HTTPS origin is explicitly configured; legacy sessions without verified inbound requester authority fail closed. Open choices for Tharak are in the PR body and acceptance report. Source hashes and exact execution times are in `final/receipt.json` and `final/run.log`.

- 20:47 — Review found child cleanup could acknowledge an interrupted job before enqueue succeeded. Added a failing race regression (`cleanup-race-red.log`); cleanup now retains interrupted metadata until the stable notice is queued. Final combined coverage is 30 cases.

- 2026-12-05T20:52:17+00:00 — Opened ready-for-review PR #1557 stacked directly on #1555. Final targeted suite: 236 passed / 1 opt-in probe skipped. Refreshed source-hash receipt; core build passes. First hosted migration application passed. Full CI is pending.

- 2026-12-05T20:56:23+00:00 — Review found display redaction could hide a payment label from the guard after ordinary typing or private entry. Both regressions fail first (`typed-redaction-red.log`, `private-redaction-red.log`). The host now checks original live metadata before redaction and refuses all private-page clicks. Combined coverage increases to 31 cases.

- 2026-12-05T21:00:42+00:00 — Hosted CI exposed a pre-existing short-code/public-ticket substring collision in the web-flow privacy assertion. Added a failing deterministic regression, then kept long-secret checks and added standalone-token boundaries for short numeric codes, with negative leak checks. All 26 web-flow tests pass. Final browser targeted suite: 237 passed / 1 opt-in probe skipped; combined fixtures: 31 passed.

- 2026-12-05T21:04:37+00:00 — The hosted server shard required the new claims builder in its audited inventory. Forwarded link provenance, retained captured space scope for reauthorization, and added a failing wrong-space browser-session capture regression (`space-pin-red.log`). Correctly scoped requester sessions still submit successfully. Claims/host tests pass 11 cases; combined fixtures remain 31 passed.

- 2026-12-05T21:16:17+00:00 — Hosted server shard 4 found only config-registry completeness and migration-count pins. Registered the HTTPS capture setting; recorded host URL/token as launcher-owned, non-config values. Updated the measured migration pin to 386 files / 386 unique prefixes, preserving the full-chain and uniqueness guards. Registry tests and server build pass locally; hosted CI will rerun.
