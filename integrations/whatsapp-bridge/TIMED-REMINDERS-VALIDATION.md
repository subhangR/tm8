# Timed WhatsApp reminders: acceptance evidence

Task: `01a247c4-919e-76d5-9b2b-476ea3f96a96`.
Stack: #1548 (`520e8f35e`), base `tm8/01a246c8-wa-briefing-reminders`.

The targeted-loop root cause was confirmed in `packages/server/src/loops/views.ts`:
`armer_active` requires an active space member, and the owner fallback is restricted to
loops without targets. `handlers.ts` defaults creation to enabled, which does not make
a targeted loop without a member armer runnable. Timed reminders therefore use the
standalone bridge's own SQLite and outbox, independent of tm8 member/loop arming.

## Acceptance table

Each A-number below is a real named test. A01–A13/A15 exercise the standalone bridge
against real SQLite with an injected clock and fake WhatsApp/tm8 ports. A07 closes and
reopens an on-disk database. HTTP coverage uses an actual local HTTP listener and the
speaker-token authentication path. A14 runs the real server sweeper, PostgreSQL ledger
and `postBridgeNotice` against a throwaway database on the test cluster, port 5443.
No production database or live WhatsApp send is used.

| # | Result | Test name / evidence |
| --- | --- | --- |
| 1 | PASS | `A01 timed at 10:30pm arms immediately and fires in the same group` |
| 2 | PASS | `A02 in 20 min fires after exactly 20 minutes` |
| 3 | PASS | `A03 recurring every day 9am follows local calendar days and skips missed days` |
| 4 | PASS | `A04 list shows the requester armed schedule and exact zone` |
| 5 | PASS | `A05 cancel removes a future reminder and an offline queued occurrence` |
| 6 | PASS | `A06 edit changes due time and content, leaving no old occurrence` |
| 7 | PASS | `A07 restart survival uses a reopened on-disk SQLite database` |
| 8 | PASS | `A08 Asia/Dubai tomorrow 8am, implicit past time tomorrow, explicit past today asks` |
| 9 | PASS | `A09 chat quiet over 24h still fires through normal outbound` |
| 10 | PASS | `A10 fire once under concurrent sweeps and duplicate API/inbound requests` |
| 11 | PASS | `A11 late fire after downtime sends once with original was due time` |
| 12 | PASS | `A12 group and configured third-party 1:1 keep destination and requester isolated` |
| 13 | PASS | `A13 ambiguous time asks one short question and persists no schedule` |
| 14 | PASS | `A14 proactively nudges a pending group task without another inbound request` (server PostgreSQL suite) |
| 15 | PASS | `A15 blocked is explicit in API, inbound answer, list and agent briefing` |

Additional bridge tests cover speaker HTTP create/list/edit/cancel and current-state
idempotent retries; lost acknowledgements and stable provider IDs; provider window
refusals becoming failed/blocked; other-requester and cross-channel denial; invalid
zones and DST gaps/folds; rebriefing a #1548 chat exactly once without token rotation;
offline recurrence coalescing and disabled queued sends; rate limits retaining due work.

## Reproduce

From the repository root:

```sh
npm ci --prefix integrations/whatsapp-bridge
npm run typecheck --prefix integrations/whatsapp-bridge
npm test --prefix integrations/whatsapp-bridge
bun install --frozen-lockfile
bun run build:contract
TM8_W1_ADMIN_DATABASE_URL=postgres://tm8@127.0.0.1:5443/postgres \
  packages/server/node_modules/.bin/vitest run --root packages/server \
  test/bridges/ask-reminders.pg.test.ts test/bridges/ask-reminders.test.ts
```

Results: bridge **252/252 passed**, typecheck passed; server reminder suites
**26/26 passed** (including A14); `git diff --check` passed.
The server scratch helper applies the repository migrations and drops its database.
The runner refuses the host's production PostgreSQL port 5442.

## Operational boundaries

- Timed reminders default off, consistent with #1536. The operator opts in once with
  `timedReminders.enabled=true` globally or per channel. Each accepted request is then
  armed immediately. No live configuration was changed by this work.
- Owner test fixtures explicitly choose Asia/Dubai. Omitted/auto now resolves per user, with no implicit city; see [daily validation](DAILY-FOLLOW-UPS-VALIDATION.md).
- The standalone bridge now supports daily pending-work digests through the same config block (`followUps.enabled`). The independent server ledger is optional.
  This change does not silently enable it or add a duplicate standalone task ledger.
- The dedicated 15s timed tick needs the standalone bridge process running. Downtime
  catches up on restart; no model turn or member activation is needed.
- Baileys linked-device outbound has no Business/Cloud API 24h gate in this adapter.
  Quiet chats use normal outbound; provider rejection retries then becomes blocked.
  There is no approved-template fallback. No live provider delivery is claimed.
- One occurrence/outbox transaction and persisted retry message IDs are tested locally.
  The fake provider models repeated-ID deduplication; real WhatsApp recipient behavior
  after an acknowledgement loss remains a provider integration boundary.
- A send already in flight cannot be recalled by cancel/edit. New sends are restricted
  to configured destinations and source-requester ownership within that channel.
- Briefing instructions and deterministic blocked responses are tested; this task did
  not spend money on a live model run, deploy, restart, read a vault, or merge to main.

## Timestamped work log (UTC, 2026-12-05)

- **19:53:15** — Assignment claimed by the launched worker (task receipt).
- **20:03:04** — First server run found missing built `@tm8/contract`; built that package
  locally and reran. Initial bridge regressions exposed briefing size, stale rebrief
  markers and an unconfigured-send rejection; all were corrected before final checks.
- **20:04:09** — Loop root cause verified; direct targeted loops are enabled but lack an
  active member armer. Implementation stacked on #1548. Twenty new bridge tests and
  the full 250-test bridge suite were passing at this milestone.
- **20:04:22** — A14 reached PostgreSQL but its fixture attempted to write a recorder-owned
  provenance edge directly. Corrected the fixture to use the recorder writer and full
  origin shape, matching the existing summary/provenance tests.
- **20:05:24** — Final server reminder run: **26/26 PASS**, two files, 31.42 seconds.
  A14 discovered a pending task and nudged it without an inbound message/model turn.
- **20:06:23** — Expanded bridge suite: **252/252 PASS**; added offline recurrence coalescing
  and rate-limit retention. Documentation records the opt-in defaults, 24h behavior,
  late-fire policy and provider-delivery limits.
- **20:08:34** — Final bridge regression after the configured-1:1 identity review:
  **252/252 PASS**, 6.75 seconds; typecheck and whitespace checks PASS. A configured
  remote DM no longer incorrectly seeds the operator's JIDs as the bridge's own JIDs.
