# Daily follow-ups and user timezones

Paste this property into the standalone WhatsApp bridge's `config.json`:

```json
"timedReminders": {"enabled": true, "followUps": {"enabled": true}}
```

No fixed city, server `/reminders on`, member, loop or extra opt-in is needed. Defaults remain off until this edit. This change has not edited running configuration, deployed or restarted anything.

## Behavior

The bridge runs both schedulers itself every 15 seconds, independently of inbound activity and tm8 polling. SQLite holds the standalone ask ledger, learned zones, timed schedules, daily keys and outbox. It imports existing logged requests and agent promises when enabled, including timed reminders already stored by #1556. It uses the same deterministic ask/promise grammar as the server ledger. Allowed requests addressed to this agent count; ordinary chatter and bridge-generated notices do not. Agents are briefed to register EVERY accepted request with authenticated `POST /follow-ups {source_message_id,text}` and confirm an open item ID. This idempotent API covers requests beyond the deterministic grammar; detection is a safety net, not a semantic guarantee for every possible paraphrase.

A daily digest includes open asks, authenticated agent promises ("I'll check/send"), and timed work. Alarm delivery does **not** complete the underlying work. Acknowledgement and a PR link alone do not complete standalone items. Explicit completion evidence on the originating thread does; users can close their own items. No age or reminder-count cap removes them. At 30 days (configurable `followUps.reconfirmAfterDays`) the digest asks once "still wanted?" and keeps following up until done/dropped. The reconfirmation is stamped on delivery.

Reply `done 3`, `drop 3`, `snooze 3 2d`, or `/asks`. Bare `done`, `drop` or `snooze` works for one unambiguous owned item. IDs are stable; the sender and channel fix scope. Another requester cannot list/change someone else's items. Snooze pauses daily follow-ups only; explicit timed alarms keep their schedule. Done/drop also cancels that item's future/queued timed alarms. Closing or snoozing removes stale queued digests and rebuilds remaining work.

First daily follow-up is on the next local calendar day; later follow-ups are eligible on each new local day. One durable key per chat/day prevents another digest that day, including newly added items and process restarts. Missed offline days coalesce into one catch-up. Actual delivery also stamps its day, so reconnecting cannot release a backlog and then immediately send today's digest. Unsent work remains in the outbox; provider failures become visibly failed after five attempts, never falsely delivered. Failed digests retry as one round on the next chat day with the same provider ID; /asks reports the block. Routine 24h API-key cleanup retains scheduler keys. Persisted provider IDs are reused after a lost acknowledgement. Remote provider deduplication cannot be proved by offline tests.

Timed alarms are independent of digest quiet hours. By default daily digests avoid 22:00–08:00; optional `followUps.quietStart`/`quietEnd` are integer hours (equal values disable quiet hours). A group shares one stable chat calendar/window learned from the owner if present, otherwise its first resolved requester. Individual item eligibility and timed alarms use each requester’s zone. The shared digest uses the chat window, since worldwide users may have no overlapping personal daytime. The learned chat window remains stable during individual travel, preserving one digest per chat/day. A 1:1 chat learns its calendar from its requester and updates its quiet window on explicit travel changes.

## Timezone resolution and travel

Omitted `timezone` and `"timezone":"auto"` both mean automatic per-user resolution. Invalid zones fail config loading with `invalid timezone`. An explicit configured IANA `timedReminders.timezone` is **only** the owner's fallback; Dubai is never implicit.

Resolution within the chat:

1. Persisted explicit statement (`I'm in London`) or `/tz Europe/London`, matched to PN/LID aliases.
2. Explicit `userTimezones` setting.
3. Explicit configured owner fallback, only for owner aliases.
4. Conservative unambiguous WhatsApp phone-country fallback.
5. Otherwise ask once and leave the request unarmed until the user specifies a timezone.

The country allowlist covers +971, +91, +44, +49, +33, +65, +81, +82, +94 and +977. Other countries are supported through an explicit IANA zone; +1, Brazil (+55), Russia (+7), Australia (+61), unknown numbers and opaque LIDs never get a guessed zone. The location parser recognises a conservative set of cities; unrecognised locations request an IANA setting rather than geocoding or spending money. A phone number is a fallback, never evidence of current travel.

`/tz` saves the user's setting in SQLite and confirms all active reminders in that chat. Future recurring alarms keep their wall-clock hour/minute in the new zone; one-time alarms retain the same UTC instant and show the new local time. Already-due alarms keep their due instant. New requests use the new zone immediately. An unrecognised travel location overrides the old/country fallback, asks once and blocks new local-time scheduling; recurring alarms pause until the zone is resolved. Absolute one-time instants remain unchanged. Explicit DST gaps/folds ask for a different time; recurring schedules skip nonexistent days and use the first occurrence of a repeated hour.

## Validation (injected clock; no live WhatsApp or secrets)

Tests were written before implementation; the baseline had 7 failing new bridge cases (253 existing/independent tests passed); the server baseline had 3 failing regressions (16 passed). Existing timed-reminder tests now explicitly configure Dubai when they exercise that owner's chosen zone.

| Case | Result | Evidence |
|---|---|---|
| One config; asks + promises + timed work consolidated; 35+ days, no cap | PASS | F01 |
| Done/drop/snooze, ambiguity and stable IDs | PASS | F02 |
| Quiet hours; silence >24h; group vs configured 1:1 | PASS | F03 |
| Explicit London; India country fallback; US asks once | PASS | F04 |
| Travel: recurring wall-clock; one-time instant and new-local confirmation | PASS | F05 |
| DST gap/fold and recurrence rules | PASS | F06 |
| Reopened on-disk SQLite, learned zone, concurrent sweeps | PASS | F07 |
| Two users in different zones in the same group | PASS | F08 |
| City-free/auto config; invalid zone; opaque LID, US/Brazil/Russia ask once | PASS | F09 |
| Requester and PN/LID isolation | PASS | F10 |
| Fired alarm leaves work open; close removes offline digest | PASS | F11 |
| Ack, PR and negated completion leave work open | PASS | F12 |
| Multi-day offline backlog becomes one catch-up | PASS | F13 |
| Closing one offline item rebuilds remaining work | PASS | F14 |
| Enable imports historical asks/promises and threaded completion | PASS | F15 |
| Configured user-setting change replans already-armed schedules | PASS | F16 |
| 1:1 travel updates digest window; addressed imperatives and answered questions | PASS | F17–F18 |
| No implicit owner city; configured owner fallback does not affect others | PASS | F19 |
| Lost-ack restart reuses digest provider ID | PASS | F20 |
| Explicit request registration, retry and channel scoping | PASS | F21 |
| Ordinary chatter does not set timezone; unknown location asks once | PASS | F22 |
| Routine key cleanup preserves offline timed/digest keys | PASS | F23 |
| Failed provider send retries next day with same ID; work stays open | PASS | F24 |
| Sent promises commit with send receipt, before message-log writes | PASS | F25 |
| Unrecognised travel asks once and blocks local-time scheduling until resolved | PASS | F26 |
| Legacy server: no expiry after 90d/300 reminders; reconfirms once | PASS | `ask-reminders.pg.test.ts` + pure suite — 28 passed |
| Bridge typecheck and complete regression suite | PASS | `npm --prefix integrations/whatsapp-bridge run typecheck`, `npm --prefix integrations/whatsapp-bridge test` — 278 passed |
| Core TypeScript build | PASS | `bun run typecheck:core` |
| CI path routing | PASS | `bash tools/ci/affected.test.sh` (107 assertions) |

The server's independent managed-bridge ledger also gains migration 452: restore automatically expired/capped items, retain explicit done/dropped states, stop automatic expiry/silencing, and record one reconfirmation. Its legacy `maxReminders` is accepted for compatibility but no longer stops reminders; `maxAgeDays` now controls reconfirmation age (default 30). It is not enabled or called by the standalone config.

The standalone bridge suite now runs through `tools/ci/check.sh` in CI's existing `test-small` lane, and changes under `integrations/whatsapp-bridge` select that lane. PostgreSQL tests use the isolated test cluster on port 5443 and scratch databases; no production DB is used. Live recipient receipt, a real process restart and deployment were not performed under the task's red lines.
