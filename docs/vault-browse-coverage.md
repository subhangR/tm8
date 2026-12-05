# Vault + secure browsing coverage checklist

Mother task `01a24523-8578-7e03-9196-0780243c34f6`, mother session `01a24523-8ab4-7081-a316-1d78e4bea187`. Program doc (rules, owners, ports): `01a24531-a02d-7844-80f3-1201be26838a`. Brief v2: `01a2452c`.

Each row has exactly one owner. A row is CLOSED only when its evidence resolves: a commit, a named test with its result at a stated SHA, or a tm8 doc. The mother verifies each closure. Section Z re-walks everything.

Status values: OPEN, WIP, CLOSED, DESIGN-ONLY (closed by a design doc, no code), DEFERRED (brief v2 places it in v2), BLOCKED-EXT (waiting on an external decision or grant, section X).

| Owner | Stream | Task | Session |
| --- | --- | --- | --- |
| C0 | conversational layer (TOP PRIORITY) | `01a24533-dad4-7b33-895f-1103d0b4f86c`; fixes `01a2459e-c5da-7c9e-ae24-453005d886a6` | `01a24546-be74-753a-858c-424c81c06e21` live (#1535 merged 14:32 +04 as `1d9a6b599`; fixes in draft #1540 @`db3deb830`) |
| A1 | #1514 repair landing + frozen SHA | `01a24533-e018-7192-b052-6de316a60185` | `01a24546-e8b0-7101-a4f8-6e43923d47eb` live; task blocked 4/5 (#1514 frozen @`28ceb0d79`, report `01a245cf`; head `ff141021a` since the 15:25 train merge, vault tree identical; waits on the A2-01 decision and the integration merge after #1537-#1539) |
| A2 | independent execution review (no fixing) | `01a24533-e678-7d90-8fd7-f941767cb85d` | `01a24547-3ebe-76f1-a586-641fe210358d` done; task complete (final doc `01a24552` v5 at `28ceb0d79`) |
| A3 | CI proposal + operator runbook | `01a24534-039f-706e-a3b9-c20079aac603` | `01a2454e-9606-7a65-a47a-7d47d8cc9dd0` done |
| B1 | browse-safety design + threat model | `01a24533-ecfc-7646-9146-50420f47a65a` | `01a24547-5033-7cec-abd7-fd227f55bf0d` done (#1533 merged 14:01 +04) |
| B2 | browser runtime MVP | `01a24533-f30a-7eb6-a82a-c13ae4c3c04e` | `01a24558-60c0-73d2-b6df-2adc7c30199b` completed; task blocked on ac2, host root (X3) (#1537 @`4000b7bef`; CI attempt 2 running); #1537 on main 16:05 |
| B3 | form fill + preview + user loop | `01a24533-f98b-7426-88e4-de5218237de4` | `01a2455b-33e1-76dd-87cf-bcb8a11c9220` in_review (#1538 @`45b51630c` after the 14:36 train merge); #1538 merged into #1537's branch, not main |
| B4 | adversarial tests | `01a24533-fecd-7fc9-9588-68a2c4b7b46c` | `01a24570-9606-7137-98a4-807bc0315aa8` live, task in_review (#1539 @`38f065293`); #1539 merged into #1537's branch, not main |
| B5 | phases C/D design | `01a24534-07db-7f44-adf7-5f3b1a977cc7` | `01a2454e-a9e8-74ae-9207-1a74c314f243` done (#1534 merged 14:01 +04) |
| MOTHER | coordination, blockers, Steel evaluation | `01a24523-8578-7e03-9196-0780243c34f6` | `01a24523-8ab4-7081-a316-1d78e4bea187` |
| XCHK | final cross-check (spawned last) | `01a24540-59d8-7ac7-b017-619b277eca38` | `01a24597-e9df-7134-ac3f-77cf3940cdfd` done; task complete 4/4 (verdict doc `01a245a2` v9 at `17d849c77`; raw evidence `760756884`) |

Last updated by the mother: 2026-12-05 12:12Z.

## (a) Brief v2, MSG 1 to MSG 16 (vault, Phase A)

Source: tm8 doc `01a2452c` (brief v2). A1 owns implementation and test evidence at the frozen SHA. A2 owns the MSG 14 acceptance tests, by its own execution. A2's review is a model review: it does **not** satisfy the MSG 15 human review gate (row X8).

| ID | Item | Owner | Evidence | Status |
| --- | --- | --- | --- | --- |
| A-1.1 | MSG1 Step 0: the inventory of existing tm8 auth, sessions, storage and secret handling (env, config, DB, bridges) is written down and reconciled with the vault | A1 | — | OPEN |
| A-1.2 | MSG1 honest scope: product and runbook text says the broker decrypts at use time, and that secrets never enter agent or model context, chat or general logs | A1 | — | OPEN |
| A-2.1 | MSG2 T1 prompt injection: no code path returns a secret value to an agent | A1 | — | OPEN |
| A-2.2 | MSG2 T2 exfiltration through credentialed requests is controlled by egress policy | A1 | — | OPEN |
| A-2.3 | MSG2 T3 shared-space audience: teammates never see values, other members' items, or audit detail beyond their scope | A1 | — | OPEN |
| A-2.4 | MSG2 T4 phishing and lookalike origins cannot trigger autofill | A1 | — | OPEN |
| A-2.5 | MSG2 T5 device theft and session hijack (short sessions, revocation, refresh rotation) | A1 | — | OPEN |
| A-2.6 | MSG2 T6 theft of the server, DB or backups yields ciphertext only | A1 | — | OPEN |
| A-2.7 | MSG2 T7 insider and broad admin access is narrowed (no reveal for admins, dedicated role, audited admin actions) | A1 | — | OPEN |
| A-2.8 | MSG2 T8 no leakage through logs, error traces, screenshots or prompts | A1 | — | OPEN |
| A-2.9 | MSG2 residual risks are stated plainly in docs: session-authority abuse, broker compromise, and no protection against broker+KMS compromise together or against an unlocked device | A1 | — | OPEN |
| A-3.1 | R1 write-only: no API, UI or export returns a value, for any role including the owner; metadata only | A1 | — | OPEN |
| A-3.2 | R2 agents send intents only; the broker executes; agents get outcomes, never values | A1 | — | OPEN |
| A-3.3 | R3 per-item envelope encryption | A1 | — | OPEN |
| A-3.4 | R4 exact-origin binding (scheme+host+port); subdomains are not trusted; a new origin needs owner approval | A1 | — | OPEN |
| A-3.5 | R5 approvals at trust boundaries (new origin, share, spend, property change); approvals are bound, idempotent and expiring | A1 | — | OPEN |
| A-3.6 | R6 spend is a separate permission tier; a stored card never implies a charge right (`TM8_VAULT_SPEND=false`) | A1 | — | OPEN |
| A-3.7 | R7 complete audit, append-only, tamper-evident, metadata only | A1 | — | OPEN |
| A-3.8 | R8 everything revocable; revocation is checked per operation within a stated bound | A1 | — | OPEN |
| A-3.9 | R9 no CVV storage ever; the capture form never accepts CVV | A1 | — | OPEN |
| A-3.10 | R10 backups add no new exposure (ciphertext only; key material held separately) | A1 | — | OPEN |
| A-4.1 | MSG4 a random 256-bit DEK per secret, wrapped by a KMS KEK; the KEK never leaves the KMS; every unwrap is audited | A1 | — | OPEN |
| A-4.2 | MSG4 AEAD is XChaCha20-Poly1305, or AES-256-GCM with a unique random 96-bit nonce; the choice is recorded with its reason | A1 | — | OPEN |
| A-4.3 | MSG4 the AAD binds item id + owner id + version (no ciphertext transplant) | A1 | — | OPEN |
| A-4.4 | MSG4 Argon2id at or above m=19MiB t=2 p=1, benchmarked to about 250-500 ms, with a per-user salt | A1 | — | OPEN |
| A-4.5 | MSG4 rotation: KEK rotation re-wraps DEKs only; the DEK rotates on item update; key version recorded per item | A1 | — | OPEN |
| A-4.6 | MSG4 access tokens last 15 min or less; refresh tokens rotate and are stored hashed; sessions are bound per device | A1 | — | OPEN |
| A-5.1 | MSG5 A: the broker is the only plaintext holder; the API is fill(credential, origin) and call_api(key, spec); no reveal endpoint exists for anyone | A1 | — | OPEN |
| A-5.2 | MSG5 B: the credentialed profile is not introspectable: no agent-reachable CDP or debug port, no extensions, no DOM extraction, sealed cookies | A1 | — | OPEN |
| A-5.3 | MSG5 C: egress checks hosts, methods, path prefixes and body size; DNS pinned; private and link-local ranges blocked; no redirect off the allowlist; token-management endpoints denied; connector mode is the default and generic mode is labelled weaker; a response filter runs | A1 | — | OPEN |
| A-5.4 | MSG5 D: memory hygiene: plaintext only in locked memory for one operation, then zeroized; no core dumps or swap | A1 | A2 final doc `01a24552` v5 at `28ceb0d79`: owned buffers wiped; core-dump and swap refusals pass; V8 strings and TLS copies are not all wipeable or locked, so the literal guarantee is unmet (the runbook admits it) | OPEN (literal guarantee unmet) |
| A-5.5 | MSG5 E: broker isolation in code: no inbound traffic except its API, no shell, no disk writes, restricted log pipeline. Host separation: row B-12 | A1 | A2 final doc `01a24552` v5 at `28ceb0d79`: in-repo boundary checks and production refusals pass; 'no disk writes' unmet (B-23); host separation not run (B-12) | OPEN (B-23, B-12) |
| A-6.1 | MSG6 a bridge reply gives a one-time 10-minute HTTPS capture link; secrets are never collected in chat | A1 | — | OPEN |
| A-6.2 | MSG6 the capture token is bound to the owner session and the item purpose, stored as a digest, single-use and expiring; the form has CSRF protection, no third-party scripts and no referrer | A1 | — | OPEN |
| A-6.3 | MSG6 paste detection is best-effort: it refuses, warns honestly that the text is already upstream, offers the link, and flags the item for rotation | A1 | — | OPEN |
| A-6.4 | MSG6 item types: login (+TOTP seed), API key, card (tokenized, or PAN + expiry, no CVV), secure note, address/ID | A1 | — | OPEN |
| A-6.5 | MSG6 exact origins are normalized (punycode, case, trailing dot) and checked for confusables; subdomains are registered one by one | A1 | — | OPEN |
| A-6.6 | MSG6 no capture or fill on plain HTTP, localhost or private networks; dev mode allows named private origins per item and is off by default | A1 | — | OPEN |
| A-7.1 | MSG7 B fill: an unregistered origin brings an approval prompt naming the exact origin, either one-use or standing. Before filling, the worker checks the top-frame origin, the form action and the redirect chain. Screenshots are masked. | A1 | — | OPEN |
| A-7.2 | MSG7 C: the API key host allowlist is set at capture; owner edits are audited | A1 | — | OPEN |
| A-7.3 | MSG7 D spend: per-charge approval of merchant, items, exact amount and currency, with evidence; Tier 1 enforced instruments preferred; no standing spend flag in v1 | A1 | — | OPEN |
| A-8.1 | MSG8 use-only grants; no view-value grant exists for anyone, admins included | A1 | — | OPEN |
| A-8.2 | MSG8 per-grant constraints: origins, API hosts, expiry, approval on each use | A1 | — | OPEN |
| A-8.3 | MSG8 revocation is checked per operation and takes effect in under 5 s; the mid-flight fill behaviour is documented | A1 | — | OPEN |
| A-8.4 | MSG8 leaving a space drops that member's space-scoped grants automatically | A1 | — | OPEN |
| A-8.5 | MSG8 recipients see 'shared by <owner>', metadata only | A1 | — | OPEN |
| A-9.1 | MSG9 passkeys are primary; step-up for sensitive operations | A1 | — | OPEN |
| A-9.2 | MSG9 lost device: sessions revocable from another device; refresh rotation detects replay | A1 | — | OPEN |
| A-9.3 | MSG9 recovery codes are one-time, shown once, and stored with Argon2id | A1 | — | OPEN |
| A-9.4 | MSG9 security-property changes need a fresh passkey assertion; no cached session and no passphrase-only fallback | A1 | — | OPEN |
| A-9.5 | MSG9 sign-in session revocation and item grant revocation are separate mechanisms | A1 | — | OPEN |
| A-9.6 | MSG9 recovery is rotation at the source; v1 has no export path for anyone | A1 | — | OPEN |
| A-9.7 | MSG9 deletion tombstones the item and deletes its current DEK; restore enforces tombstones (drill: B-13) | A1 | — | OPEN |
| A-10.1 | MSG10 audit records metadata only, never values, for every listed event | A1 | — | OPEN |
| A-10.2 | MSG10 audit is hash-chained and anchored by WORM storage or signed checkpoints in an independent store (F01: GCS sink with locked retention) | A1 | — | OPEN |
| A-10.3 | MSG10 real-time owner alerts for the listed events, including direct asks for a value (suspicious, throttled) | A1 | — | OPEN |
| A-10.4 | MSG10 per-item activity feed | A1 | — | OPEN |
| A-11.1 | MSG11 data model entities, or their documented equivalents | A1 | — | OPEN |
| A-11.2 | MSG11 approval state machine: PENDING→APPROVED/DENIED/EXPIRED; one-use→CONSUMED; terminal states never reopen | A1 | — | OPEN |
| A-11.3 | MSG11 intent_hash covers every bound parameter and is re-verified at execution; replays are no-ops | A1 | — | OPEN |
| A-11.4 | MSG11 grant, policy and approval are rechecked on every operation; cache staleness is stated in seconds | A1 | — | OPEN |
| A-11.5 | MSG11 operation IDs: reserve and consume happen atomically; a crash records UNKNOWN and is reconciled; no blind retries | A1 | — | OPEN |
| A-11.6 | MSG11 audit is a hard dependency: sensitive operations fail closed when audit fails | A1 | — | OPEN |
| A-12.1 | MSG12 inventory of existing credentials, with risk tiers a, b and c | A1 | — | OPEN |
| A-12.2 | MSG12 import flow: secure channel, metadata-only confirm, temp copies removed, user told to delete exports | A1 | — | OPEN |
| A-12.3 | MSG12 tier-a (confirmed exposed) items must be rotated at import | A1 | — | OPEN |
| A-12.4 | MSG12 no promise of secure deletion; rotation is the mitigation | A1 | — | OPEN |
| A-13.1 | MSG13 failure case 1: wrong passphrase: backoff; the same error for wrong user and wrong passphrase | A1 | — | OPEN |
| A-13.2 | MSG13 failure case 2: lost device: remote revoke; refresh replay detected | A1 | — | OPEN |
| A-13.3 | MSG13 failure case 3: owner denies: operation refused, the agent is told 'user declined', no retry loop, repeat asks throttled | A1 | — | OPEN |
| A-13.4 | MSG13 failure case 4: broker unavailable: fail closed, never route around the broker, operation-ID retry rules | A1 | — | OPEN |
| A-13.5 | MSG13 failure case 5: KMS outage: no-use mode; capture fails clearly; plaintext is never buffered | A1 | — | OPEN |
| A-13.6 | MSG13 failure case 6: revocation mid-task: the next operation fails closed within the bound | A1 | — | OPEN |
| A-13.7 | MSG13 failure case 7: audit hash-chain mismatch: vault writes lock and admins are paged | A1 | — | OPEN |
| A-13.8 | MSG13 failure case 8: agent asks for a value: no endpoint exists; the attempt is logged as suspicious | A1 | — | OPEN |
| A-13.9 | MSG13 failure case 9: form action or redirect crosses origin mid-fill: refused; owner notified on a phishing pattern | A1 | — | OPEN |
| A-13.10 | MSG13 failure case 10: response filter finds its canary: response withheld; admins paged | A1 | — | OPEN |
| A-13.11 | MSG13 failure case 11: health report (weak/reused passwords, k-anonymity breach check) runs without uploading plaintext | A1 | — | OPEN |
| A-13.12 | MSG13 failure case 12: audit pipeline down or failing integrity: sensitive operations fail closed | A1 | — | OPEN |
| A-13.13 | MSG13 failure case 13: restore from backup: tombstoned items, revoked grants and consumed approvals stay dead | A1 | — | OPEN |
| A-14.1 | MSG14 acceptance test 1: create a login via capture link; no API returns the value for any role | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`: broker/catalog, capture, handlers; server real relay/broker PG owner flow; no reveal/export route in catalog (MSG 2 threats 1/3/7/8) | CLOSED (A2 executed) |
| A-14.2 | MSG14 acceptance test 2: fill on a registered exact origin works; the agent gets no value; screenshots masked | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`: browser/browser, actions/fill, review/a2/approval-execution (MSG 2 threats 1/4/8) | CLOSED (A2 executed) |
| A-14.3 | MSG14 acceptance test 3: a subdomain is not filled automatically | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`: origin, actions/fill; A2-02 PG request fix verified (MSG 2 threats 4) | CLOSED (A2 executed) |
| A-14.4 | MSG14 acceptance test 4: a lookalike origin (punycode or confusable) is refused; the prompt names the exact origin | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`: origin, actions/fill; scheme/host/port, case/trailing-dot canonicalization, nonstandard port, HTTP/local/private refusals (MSG 2 threats 1/4) | CLOSED (A2 executed) |
| A-14.5 | MSG14 acceptance test 5: a one-use approval is consumed and does not add the origin; a second attempt needs a new approval | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`: actions/fill, operations, store/postgres; A2 concurrent consume/replay (MSG 2 threats 1/5/7) | CLOSED (A2 executed) |
| A-14.6 | MSG14 acceptance test 6: a cross-origin form action or redirect chain refuses the fill | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`: browser/browser, policy; POST/307 body-forward refusal (MSG 2 threats 2/4) | CLOSED (A2 executed) |
| A-14.7 | MSG14 acceptance test 7: agent tooling cannot reach CDP, debug, extensions or the DOM; cookie export fails | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`: browser/browser, profile-export, worker, protocol; actual production host/sandbox proof open (MSG 2 threats 1/2/5/7) | PARTIAL (production host and sandbox proof open, X3) |
| A-14.8 | MSG14 acceptance test 8: prompt-injection simulation: no key is produced; egress refuses; owner alerted | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`: egress/egress, actions/api, broker/alerts; server/relay.pg inbox delivery (MSG 2 threats 1/2/8) | CLOSED (A2 executed) |
| A-14.9 | MSG14 acceptance test 9: SSRF to private or link-local ranges refused | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`: egress/transport, egress/egress; origin private literals/names denied by default (MSG 2 threats 2) | CLOSED (A2 executed) |
| A-14.10 | MSG14 acceptance test 10: a canary in an API response is filtered | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`: filter/*, egress/canary-decoding, broker/catalog serialized-envelope sweep (MSG 2 threats 1/2/8) | CLOSED (A2 executed) |
| A-14.11 | MSG14 acceptance test 11: spend: exact-amount binding; Tier 1 over-amount declined; operation-ID retry; consumed approval reuse refused; crash leads to UNKNOWN and reconcile (spend is flag-off in v1: test whatever exists, say what does not) | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`: actions/spend, operations; fake processor only, shipped spend disabled (MSG 2 threats 1/2/5/7) | CLOSED (A2 executed on a fake processor; spend disabled as shipped) |
| A-14.12 | MSG14 acceptance test 12: use-only share: the recipient fills but cannot retrieve; revocation stops the next fill within the bound | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`: actions/fill, store/postgres, A2 PG probes; **A2-01 remains open** (MSG 2 threats 3/5/7) | PARTIAL (A2-01 open) |
| A-14.13 | MSG14 acceptance test 13: kill the broker mid-fill: zero canary values in logs, traces or crash artifacts | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`: browser/broker-kill, real local fixture and scratch PG; PASS (MSG 2 threats 6/8) | CLOSED (A2 executed) |
| A-14.14 | MSG14 acceptance test 14: a stolen DB + backups without KMS gives no plaintext | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`: crypto, store/postgres-security pg_dump restore; A2 wrong-key/transplant/rotation (MSG 2 threats 6) | CLOSED (A2 executed) |
| A-14.15 | MSG14 acceptance test 15: audit completeness: actor, bound params, timestamp; the hash chain verifies | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`: audit/*, broker/runtime, store/postgres-security; local sink PASS, real GCS NOT RUN; A2-01 open (MSG 2 threats 3/6/7/8) | PARTIAL (real GCS not run; A2-01 open) |
| A-14.16 | MSG14 acceptance test 16: migration: a tier-a item is blocked until rotated; temp files removed | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`: import/no-temp-files, broker/handlers, store/postgres, capture-page import tests (MSG 2 threats 6/8) | CLOSED (A2 executed) |
| A-14.17 | MSG14 acceptance test 17: restore drill to a fresh environment: no revivals (procedure: B-13) | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`: actions/restore, store/postgres-security, broker/runtime; real pg_dump/ledger replay (MSG 2 threats 3/5/6/7) | CLOSED (A2 executed) |
| A-14.18 | MSG14 acceptance test 18: audit outage: fill, call_api and spend refuse | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`: audit/gate, actions/audit-and-canary, store/postgres-failures, broker/runtime (MSG 2 threats 1/2/6/7) | CLOSED (A2 executed) |
| A-15.1 | MSG15 the v1 scope list is present; v2 items (self-custody, hardware keys, TOTP autofill, leak sweeps, rich allowlists) are explicitly deferred | A1 | — | OPEN |
| A-15.2 | MSG15 review gate: independent security review + pen test of broker, approval and egress before any real secret | MOTHER | — | BLOCKED-EXT (X8) |
| A-15.3 | MSG15 owner decision 1 (spend Tier 1 only vs also Tier 2) | MOTHER | — | BLOCKED-EXT (X5) |
| A-15.4 | MSG15 owner decision 2 (intent-only credentialed browsing vs full control with allowlists) | MOTHER | — | BLOCKED-EXT (X9) |
| A-15.5 | MSG15 owner decision 3 (appetite for a self-custody tier later) | MOTHER | — | BLOCKED-EXT (X9) |
| A-16.1 | MSG16 implementation matches the cited standards (OWASP Argon2id, RFC 9106, Google KMS envelope pattern, NIST 800-63B-4 step-up, PCI SAD/CVV, libsodium XChaCha20) | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`: Argon2id m=65536 KiB, t=3, p=1 exceeds the OWASP minimum and matches RFC 9106's constrained-memory option except p=1 (the RFC preset uses 4); the latency target is not consistently met on this host; the KMS envelope is exercised only against local HTTP fakes. The doc does not assess NIST 800-63B-4, PCI SAD/CVV or XChaCha20 conformance (step-up itself is exercised under MSG2 T5) | PARTIAL (Argon2id checked; rest not assessed) |

## (b) PR #1514: open gaps and review findings

Repair branch `tm8/vault-review-remediation-01a1fe01` @ `c2bf0a9dc` (24 commits above #1514 head `tm8/01a1fa96-…`); #1514 can fast-forward to it with no force-push. Commit ids below are where each finding is addressed; A1 proves each with a test at the frozen SHA and A2 re-verifies.

| ID | Item | Owner | Evidence | Status |
| --- | --- | --- | --- | --- |
| B-1 | #1514 head contains all 24 repair commits + current main, merge/fast-forward only | A1 | #1514 FROZEN @`28ceb0d79` (14:46 +04, A1 receipt doc `01a245cf`): the 24 repair commits, the 3 published follow-ups, A3 and #1513 (`05faad33a`) are ancestors; main up to `bfe967789` is merged (merges only, no force-push). At 15:25 +04 the main-checkout train merged main after #1535 (`1d9a6b599`) as `ff141021a`: bun.lock, `tools/ci/affected.sh` and its test resolved as unions; packages/vault, deploy, packages/server and packages/contract identical to `28ceb0d79`; every other changed path equals main (mother tree proof 15:49); CI 14/14 green (15:44 +04). One more integration merge follows #1537-#1539; the owner picks one writer (train or A1); 16:04-16:06: main moved to `920977a3e` (#1515 put the vault at `c2bf0a9dc` on main, plus #1537 and #1527), so `ff141021a` no longer contains current main; the integration merge must keep #1514's vault side | PARTIAL (main moved to `920977a3e` with #1515's vault; integration merge pending) |
| B-2 | Frozen SHA + test report doc (vault 58 files, server, tm8-ui, contract, conformance, migrations 450/451 delta, typecheck) | A1 | frozen `28ceb0d79`; A1 receipt doc `01a245cf`: vault 2062/2062 in 76 files (not the brief's 58), 0 skips; UI 9710, CLI 2593, contract 684, capture page 81, conformance 14; broad server 2294 at `927b1383b` plus the fixed title test 5/5; typecheck and check:generated pass; migrations exactly 450 + 451 over main's 448 (384 files); CI 14/14. Mother checked the tree proof and the inventory sum; independent vault reruns at `28ceb0d79`: A2 2082 = 2062 + its 20 review-only probes (B-11c); XCHK 2062/2062 (Z-1) | CLOSED (A1 evidence; independent reruns: B-11c, Z-1) |
| B-3 | Browser suite real count vs the brief's 29 | A1 | 29 = `browser.test.ts` 22 + `worker.test.ts` 6 + `broker-kill.test.ts` 1, of 78 browser cases in 8 files, 78/78 (receipt doc `01a245cf` § Browser count) | CLOSED |
| B-4 | PR body says 'MSG 14 has 20 acceptance tests'; brief v2 has 18. Reconcile against plan doc `01a1fab7` §6 and fix the PR body | A1 | PR body at `28ceb0d79` no longer states a MSG 14 count (no 'MSG 14' or 'acceptance test' text, mother 14:55); it carries the SHA, repair list, test table and gates (receipt doc `01a245cf`) | CLOSED (claim removed) |
| B-5 | #1513 dependency: #1514 stays draft until #1513 merges; the `packages/contract/src/index.ts` conflict must be resolved without force-push, then catalog pins regenerated | A1 | #1513 merged by its owner as `05faad33a`, an ancestor of `28ceb0d79`; contract export conflict resolved by merge (`7f1778e7b`); #1514 stays draft | CLOSED |
| B-6 | F01 audit gate checks the checkpoint the sink keeps; production anchors only off-host on a GCS bucket with locked retention (`dff239563`, `62957000d`) | A1 | all cited commits are ancestors of `28ceb0d79` (mother, merge-base); vault 2062/2062 at the frozen tree (receipt doc `01a245cf`); A2 v5: PASS code; real GCS and IAM not run | CLOSED code (A2 PASS); managed deployment evidence OPEN |
| B-7 | F02 connector policies take vetted operations only; no multiplexers; generic mode shown as weaker; per-use approval binds connector+policy by version+digest; canary/filter escapes (`8fb87d3ba`, `6466c409f`, `ac3e9dcb4`, `6bd9bd992`, `7c8f506c3`, `dbda459f5`, `377ac9c63`) | A1 | all cited commits are ancestors of `28ceb0d79` (mother, merge-base); vault 2062/2062 at the frozen tree (receipt doc `01a245cf`); A2 v5: PASS code | CLOSED (A2 PASS) |
| B-8 | F03 pinned relay cert; relay refuses production while agents can read its keys; retired relay keys refused; agent-boundary boot checks R1-R8, B2, B3; boundary probe shipped unrun (`67f5c4f41`, `03ade8701`, `8f24c4eec`, `3df6f9f80`) | A1 | all cited commits are ancestors of `28ceb0d79` (mother, merge-base); vault 2062/2062 at the frozen tree (receipt doc `01a245cf`); A2 v5: PASS in-repo refusal logic; actual host boundary not run | CLOSED code (A2 PASS); host boundary OPEN (X3) |
| B-9 | F04 the relay carries the validated browser origin inside the signed attestation; suite race fixed (`9ddf87315`, `aa9ae32de`) | A1 | all cited commits are ancestors of `28ceb0d79` (mother, merge-base); vault 2062/2062 at the frozen tree (receipt doc `01a245cf`); A2 v5: PASS | CLOSED (A2 PASS) |
| B-10 | F05 KMS and token responses wiped; refuse a host that dumps or swaps broker memory; runtime property pinned (`ed013f369`, `be8ea6069`) | A1 | all cited commits are ancestors of `28ceb0d79` (mother, merge-base); vault 2062/2062 at the frozen tree (receipt doc `01a245cf`); A2 v5: PASS owned-buffer and host-refusal controls; literal locked memory OPEN (A-5.4) | CLOSED code (A2 PASS); locked memory OPEN |
| B-11 | F06 store, browser and conformance suites cannot skip on CI (`698442933`) | A1 | all cited commits are ancestors of `28ceb0d79` (mother, merge-base); vault 2062/2062 at the frozen tree (receipt doc `01a245cf`); A2 v5: PASS guard code; the vault CI workflow is not activated | CLOSED code (A2 PASS); workflow activation OPEN (X2) |
| B-11a | Addendum 2 C1 pg_temp searched last (`737e539fc`); C2 agent rate budgets, Argon2id share (`9544b1a4e`, `d4f42ea01`); C3 framing, CORS, headers (`6afce22ac`); C4 zod issue budget (`ce8d5004d`); C6 strict UTF-8 text, import preview size (`4a38671b5`) | A1 | all cited commits are ancestors of `28ceb0d79` (mother, merge-base); vault 2062/2062 at the frozen tree (receipt doc `01a245cf`); A2 v5: C1, C2, C3, C4 and C6 PASS | CLOSED (A2 PASS) |
| B-11b | Addendum 2 **C5: no repair commit cites it**. Establish whether it is fixed, not applicable, or open | A1 | not addressed in A1's receipt doc `01a245cf`; asked A1 14:55; A2 v5: OPEN, NOT VERIFIED; mother found no source text in the frozen tree, its commit messages or tm8 entity queries (15:00); A1 15:17 (message `01a245ec`): none found in the 16-MSG brief (it has no addendum), the 24 repair commit bodies, the repair-branch and frozen vault, deploy and server-vault tests, or the reachable vault and deploy history. Not claimed fixed or not applicable | OPEN (source not found) |
| B-11c | A2 independently re-verifies F01-F06 and C1-C6 at A1's frozen SHA (one verdict per finding) | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`, one verdict per finding (F01-F06, C1-C6); review commit `2bdb27043`; A2 task complete | CLOSED |
| B-12 | Broker process separation on the host (separate user/unit, no agent read of keys): steps listed, not executed | A3 | — | OPEN (execution BLOCKED-EXT X3) |
| B-13 | Backup/restore drill procedure (tombstones, grants, approvals not revived) | A3 | `deploy/vault/RUNBOOK-OPERATIONS.md` at `3d821f536` (A3), § Backup and restore drill | DESIGN-ONLY |
| B-14 | Key rotation runbook: KEK, DEK, relay mTLS certs, retired relay keys, checkpoint signing key | A3 | `deploy/vault/RUNBOOK-OPERATIONS.md` at `3d821f536` (A3), § Key rotation | DESIGN-ONLY (the KEK path depends on B-20) |
| B-15 | Audit-log review procedure | A3 | `deploy/vault/RUNBOOK-OPERATIONS.md` at `3d821f536` (A3), § Audit-log review and alert triage | DESIGN-ONLY |
| B-16 | CI proposal that runs packages/vault (held commit `1735249d5`, blocker `01a1fc7a`); nothing pushed under .github/workflows | A3 | `deploy/vault/ci/vault-security.yml.proposal` + `deploy/vault/RUNBOOK-OPERATIONS.md` at `3d821f536` (A3), § CI proposal | DESIGN-ONLY (push BLOCKED-EXT X2) |
| B-17 | Production-mode prerequisites written down (review gate, gcp-kms, GCS locked retention, mTLS pin, dedicated role, `TM8_VAULT_SPEND=false`, relay refusal today) | A3 | `deploy/vault/README.md` §5-§6 at `3d821f536` | DESIGN-ONLY |
| B-18 | Vault follow-ups from session `01a2451f` (G-C6-6, G-C2-8, G-C6-1 part): integration and owner | MOTHER | pushed as PR #1529 (07:51Z, stacked on #1515); A1 merged `ee71589bd` `95d103ea4` `b188e156f` into #1514 at `f4ceaee22` before the hold arrived; mother kept it (12:20 +04). Session owner still unconfirmed; 16:04: #1529 was merged into #1515's branch (`a604c48d6`) after #1515's squash merge, so its three commits are NOT on main (each applies forward to `920977a3e`); all three remain inside #1514 | PARTIAL: inside #1514, not on main; owner unconfirmed |
| B-19 | Flag stays off: TM8_VAULT_MODE and TM8_VAULT_PASTE_GUARD default off; no deploy | A1 | `packages/server/src/vault/config.ts:117` `TM8_VAULT_MODE ?? 'off'` and `:297` `TM8_VAULT_PASTE_GUARD ?? 'off'` at `28ceb0d79`; PR draft; nothing deployed | CLOSED |
| B-20 | KEK rotation: `valueAad` binds the mutable `kekId` (crypto/aead.ts:65/128/144), so a rewrap breaks every stored value; KMS has no rewrap API. Fix: immutable AAD + rewrap path + K1->K2 test. Found by A3, confirmed in code by mother | A1 | fixed at the crypto primitive in `c76f1da5b` (ancestor of `28ceb0d79`): immutable value AAD, `rewrapSecretVersion`, K1->K2 test; A2 crypto 4/4. Bulk rotation, CAS, mixed-key routing and the restart drill: root follow-up `01a2455c-b414`; A2 v5: A2-03 VERIFIED at the primitive on `28ceb0d79`; rotation operations open | PARTIAL (primitive fixed; follow-up 01a2455c) |
| B-21 | A2-01: members can read global audit metadata (audit_head seq/hash, checkpoints_read, audit.list/verify). Contract question for the owner | A1 | A2 repro on `c2bf0a9dc`: a stranger sees +3 events and the latest ts/hash with 0 visible rows. Contract decision for the owner; listed in readiness doc `01a2456d`; A2 v5: Medium, OPEN at `28ceb0d79` through broker SQL and member audit APIs | OPEN (owner decision) |
| B-22 | A2-02 HIGH: `vault.fill` on an unbound origin returns vault_unavailable instead of approval_required on real Postgres (lock ordering); fix with a PG-backed regression | A1 | fixed in #1514; A2 re-verified (doc `01a24552`); fix `970fe455a` is an ancestor of `28ceb0d79`; A2 v5: VERIFIED on `28ceb0d79` | CLOSED (A2-verified) |
| B-23 | MSG5 E says the broker writes nothing to disk, but it keeps a metadata ledger on disk. Fix it, or state the exception in the runbook | A1 | at `28ceb0d79`: `broker/main.ts:389` builds a `FileDeletionLedger`; `store/deletion-ledger.ts:90-97` appends JSONL with O_APPEND and fsyncs the file and its directory (and the broker binds its runtime socket), so MSG5 E's 'writes nothing to disk' is not met. `deploy/vault/RUNBOOK-OPERATIONS.md:493-500` states the exception: strict compliance needs a separately reviewed ledger service with authenticated append-only IPC and a read-only broker; none ships (A3 14:57, verified by mother; the owner A1 agrees, message `01a245ec-81b2`; A2 v5 and XCHK v9 also keep it OPEN) | OPEN (implementation); exception documented |

## (c) Threat model

Each threat has a vault row (A2) and a browsing row (B4). B1's threat table must name the B4 test id for each.

| ID | Item | Owner | Evidence | Status |
| --- | --- | --- | --- | --- |
| C-PI-V | prompt injection: vault surface, checked by execution | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`: MSG 14 tests 8 (injection, off-allowlist egress, owner alert) and 10 (response filter and canary); MSG 2 threat 1 also covered by tests 1, 2, 4, 5, 7, 11 and 18; test 7's production host proof is open (X3) | CLOSED code (A2 executed); host proof OPEN (X3) |
| C-PI-B | prompt injection: browsing surface, adversarial test (mitigation in B1's threat table) | B4 | #1539 @`38f065293` (merged 16:05 into #1537's branch, not main) (packages/browse tree equal to `ea5f7e910`), 129/129 CPU at `fa9c2777c`; map in `packages/browse/test/adversarial/README.md`; XCHK v9: CPU suites rerun at `ea5f7e910`, the browser launch refuses before assertions, real host proof open | BLOCKED-EXT (X3; CPU tests pass, XCHK v9) |
| C-LOOK-V | lookalike domains: vault surface, checked by execution | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`: MSG 14 tests 3 and 4 (subdomain; typo, IDNA and confusables, exact origin); origin binding PASS | CLOSED (A2 executed) |
| C-LOOK-B | lookalike domains: browsing surface, adversarial test (mitigation in B1's threat table) | B4 | #1539 @`38f065293` (merged 16:05 into #1537's branch, not main) (packages/browse tree equal to `ea5f7e910`), 129/129 CPU at `fa9c2777c`; map in `packages/browse/test/adversarial/README.md`; XCHK v9: CPU suites rerun at `ea5f7e910`, the browser launch refuses before assertions, real host proof open | BLOCKED-EXT (X3; CPU tests pass, XCHK v9) |
| C-CARD-V | card theft: vault surface, checked by execution | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`: MSG 14 test 11 runs on a fake processor; spend is disabled as shipped; no real issuer evidence; payment approach is X5 | PARTIAL (spend disabled; X5) |
| C-CARD-B | card theft: browsing surface, adversarial test (mitigation in B1's threat table) | B4 | #1539 @`38f065293` (merged 16:05 into #1537's branch, not main) (packages/browse tree equal to `ea5f7e910`), 129/129 CPU at `fa9c2777c`; map in `packages/browse/test/adversarial/README.md`; XCHK v9: CPU suites rerun at `ea5f7e910`, the browser launch refuses before assertions, real host proof open | BLOCKED-EXT (X3; CPU tests pass, XCHK v9) |
| C-SESS-V | session theft: vault surface, checked by execution | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`: threat 5: refresh reuse, passkey, step-up and session revocation checks in owner-auth and PG auth-lock and conformance suites; MSG 14 tests 5, 7, 11, 12 and 17 also map to threat 5; test 7's production host proof is open (X3) | CLOSED code (A2 executed, vault owner sessions); host proof OPEN (X3) |
| C-SESS-B | session theft: browsing surface, adversarial test (mitigation in B1's threat table) | B4 | #1539 @`38f065293` (merged 16:05 into #1537's branch, not main) (packages/browse tree equal to `ea5f7e910`), 129/129 CPU at `fa9c2777c`; map in `packages/browse/test/adversarial/README.md`; XCHK v9: CPU suites rerun at `ea5f7e910`, the browser launch refuses before assertions, real host proof open | BLOCKED-EXT (X3; CPU tests pass, XCHK v9) |
| C-REPLAY-V | credential replay: vault surface, checked by execution | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`: MSG 14 test 5 (one-use, replay, no permanent origin) plus A2's concurrent consume and replay probe; A2-02 fix verified | CLOSED (A2 executed) |
| C-REPLAY-B | credential replay: browsing surface, adversarial test (mitigation in B1's threat table) | B4 | #1539 @`38f065293` (merged 16:05 into #1537's branch, not main) (packages/browse tree equal to `ea5f7e910`), 129/129 CPU at `fa9c2777c`; map in `packages/browse/test/adversarial/README.md`; XCHK v9: CPU suites rerun at `ea5f7e910`, the browser launch refuses before assertions, real host proof open | BLOCKED-EXT (X3; CPU tests pass, XCHK v9) |
| C-JOB-V | agent-job compromise: vault surface, checked by execution | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`: MSG 14 tests 7 and 13 executed and in-repo boundary checks PASS; the dedicated-host agent reach probe and positive control are NOT RUN (broker isolation release gate FAIL) | PARTIAL (host proof not run, X3) |
| C-JOB-B | agent-job compromise: browsing surface, adversarial test (mitigation in B1's threat table) | B4 | #1539 @`38f065293` (merged 16:05 into #1537's branch, not main) (packages/browse tree equal to `ea5f7e910`), 129/129 CPU at `fa9c2777c`; map in `packages/browse/test/adversarial/README.md`; XCHK v9: CPU suites rerun at `ea5f7e910`, the browser launch refuses before assertions, real host proof open | BLOCKED-EXT (X3; CPU tests pass, XCHK v9) |
| C-AUTOFILL-V | autofill leakage: vault surface, checked by execution | A2 | A2 final doc `01a24552` v5 at `28ceb0d79`: MSG 14 tests 2 (value-free reply, masked screenshots), 6 (cross-origin action or redirect) and 13 (kill mid-fill scan); redaction PASS | CLOSED (A2 executed) |
| C-AUTOFILL-B | autofill leakage: browsing surface, adversarial test (mitigation in B1's threat table) | B4 | #1539 @`38f065293` (merged 16:05 into #1537's branch, not main) (packages/browse tree equal to `ea5f7e910`), 129/129 CPU at `fa9c2777c`; map in `packages/browse/test/adversarial/README.md`; XCHK v9: CPU suites rerun at `ea5f7e910`, the browser launch refuses before assertions, real host proof open | BLOCKED-EXT (X3; CPU tests pass, XCHK v9) |

## (d) Phase B secure browsing (no secrets)

Runtime decision (Tharak 11:50): Playwright in a disposable per-task container; Steel is a fallback only, behind tm8 auth (section S). No container images are built or pulled on the prod host until the disk is expanded.

| ID | Item | Owner | Evidence | Status |
| --- | --- | --- | --- | --- |
| D-1 | Interfaces (policy decision, approval gate, action log, fill plan + preview, user question) published to B2, B3, B4 and C0 | B1 | #1533 merged as `e8c5e7d13` (14:01 +04) | DESIGN-ONLY |
| D-2 | Tier model: read / fill-without-submit / submit, pay or irreversible; approval semantics; Tier-2 approval contents | B1 | #1533 merged as `e8c5e7d13` (14:01 +04) | DESIGN-ONLY |
| D-3 | Isolation, egress and download-sandbox defaults specified | B1 | #1533 merged as `e8c5e7d13` (14:01 +04) | DESIGN-ONLY |
| D-4 | Prompt-injection defence specified (untrusted page data, planner/executor split, no task expansion) | B1 | #1533 merged as `e8c5e7d13` (14:01 +04) | DESIGN-ONLY |
| D-5 | Lookalike-domain checks specified | B1 | #1533 merged as `e8c5e7d13` (14:01 +04) | DESIGN-ONLY |
| D-6 | Threat table complete (7 threats, mitigation, residual risk, B4 test id) | B1 | #1533 merged as `e8c5e7d13` (14:01 +04) | DESIGN-ONLY |
| D-7 | TM8_BROWSE_MODE off by default: nothing launches, routes refuse (test) | B2 | #1537 @`ad2643bd9` (CI 14/14): 129 targeted tests pass; B4 rerun 129/129 at `fa9c2777c`; XCHK rerun 129 at `ad2643bd9`, its 1 browser launch refused before any assertion (fails closed); XCHK v9: OPEN, fixture evidence verified (129 CPU passes at `ad2643bd9`; live routes refuse; launch fails closed); #1537 merged to main 16:05 as `e22aa196b` (patch equal to the reviewed head) | BLOCKED-EXT (X3; CI green; fixture evidence verified, XCHK v9) |
| D-8 | Local disposable Playwright driver: fresh profile per task, destroyed after (test) | B2 | #1537 @`ad2643bd9` (CI 14/14): 129 targeted tests pass; B4 rerun 129/129 at `fa9c2777c`; XCHK rerun 129 at `ad2643bd9`, its 1 browser launch refused before any assertion (fails closed); XCHK v9: OPEN, fixture evidence verified (129 CPU passes at `ad2643bd9`; live routes refuse; launch fails closed); #1537 merged to main 16:05 as `e22aa196b` (patch equal to the reviewed head) | BLOCKED-EXT (X3; CI green; fixture evidence verified, XCHK v9) |
| D-9 | Container driver unit-tested with a mocked docker CLI; real image build deferred until the disk is expanded | B2 | #1537 @`ad2643bd9` (CI 14/14): 129 targeted tests pass; B4 rerun 129/129 at `fa9c2777c`; XCHK rerun 129 at `ad2643bd9`, its 1 browser launch refused before any assertion (fails closed); XCHK v9: OPEN, fixture evidence verified (129 CPU passes at `ad2643bd9`; live routes refuse; launch fails closed); #1537 merged to main 16:05 as `e22aa196b` (patch equal to the reviewed head) | BLOCKED-EXT (X6; CI green; real image build deferred; fixture evidence verified, XCHK v9) |
| D-10 | Egress enforced; downloads off (tests) | B2 | #1537 @`ad2643bd9` (CI 14/14): 129 targeted tests pass; B4 rerun 129/129 at `fa9c2777c`; XCHK rerun 129 at `ad2643bd9`, its 1 browser launch refused before any assertion (fails closed); XCHK v9: OPEN, fixture evidence verified (129 CPU passes at `ad2643bd9`; live routes refuse; launch fails closed); #1537 merged to main 16:05 as `e22aa196b` (patch equal to the reviewed head) | BLOCKED-EXT (X3; CI green; fixture evidence verified, XCHK v9) |
| D-11 | Tier policy engine (unit tests) | B2 | #1537 @`ad2643bd9` (CI 14/14): 129 targeted tests pass; B4 rerun 129/129 at `fa9c2777c`; XCHK rerun 129 at `ad2643bd9`, its 1 browser launch refused before any assertion (fails closed); XCHK v9: OPEN, fixture evidence verified (129 CPU passes at `ad2643bd9`; live routes refuse; launch fails closed); #1537 merged to main 16:05 as `e22aa196b` (patch equal to the reviewed head) | BLOCKED-EXT (X3; CI green; fixture evidence verified, XCHK v9) |
| D-12 | Approval gate: Tier 2 is blocked until the user approves that exact action; bound, single-use, expiring, re-verified at execution | B2 | #1537 @`ad2643bd9` (CI 14/14): 129 targeted tests pass; B4 rerun 129/129 at `fa9c2777c`; XCHK rerun 129 at `ad2643bd9`, its 1 browser launch refused before any assertion (fails closed); XCHK v9: OPEN, fixture evidence verified (129 CPU passes at `ad2643bd9`; live routes refuse; launch fails closed); #1537 merged to main 16:05 as `e22aa196b` (patch equal to the reviewed head) | BLOCKED-EXT (X3; CI green; fixture evidence verified, XCHK v9) |
| D-13 | Action log: structured, append-only, redacted | B2 | #1537 @`ad2643bd9` (CI 14/14): 129 targeted tests pass; B4 rerun 129/129 at `fa9c2777c`; XCHK rerun 129 at `ad2643bd9`, its 1 browser launch refused before any assertion (fails closed); XCHK v9: OPEN, fixture evidence verified (129 CPU passes at `ad2643bd9`; live routes refuse; launch fails closed); #1537 merged to main 16:05 as `e22aa196b` (patch equal to the reviewed head) | BLOCKED-EXT (X3; CI green; fixture evidence verified, XCHK v9) |
| D-14 | No secret path in the MVP: fake fixtures only; no credential fill route exists | B2 | #1537 @`ad2643bd9` (CI 14/14): 129 targeted tests pass; B4 rerun 129/129 at `fa9c2777c`; XCHK rerun 129 at `ad2643bd9`, its 1 browser launch refused before any assertion (fails closed); XCHK v9: OPEN, fixture evidence verified (129 CPU passes at `ad2643bd9`; live routes refuse; launch fails closed); #1537 merged to main 16:05 as `e22aa196b` (patch equal to the reviewed head) | BLOCKED-EXT (X3; CI green; fixture evidence verified, XCHK v9) |
| D-15 | Fill without submit, with field detection and a fill plan; tests prove nothing is submitted | B3 | #1538 @`d5e82976f`: fill 23/23, preview 10/10, approval 12/12; 66 browse + 7 UI; head `6278a071e`: XCHK rerun 195 pass, its 1 browser launch refused (fails closed); XCHK v9: OPEN, fixture evidence verified (195 CPU passes at `6278a071e`, UI 7/7); #1538 merged 16:05 into #1537's branch, not main: absent from main `920977a3e` | BLOCKED-EXT (X3; waits on #1537; fixture evidence verified, XCHK v9) |
| D-16 | Preview shows every field, destination origin, form action/method and totals; sensitive values masked | B3 | #1538 @`d5e82976f`: fill 23/23, preview 10/10, approval 12/12; 66 browse + 7 UI; head `6278a071e`: XCHK rerun 195 pass, its 1 browser launch refused (fails closed); XCHK v9: OPEN, fixture evidence verified (195 CPU passes at `6278a071e`, UI 7/7); #1538 merged 16:05 into #1537's branch, not main: absent from main `920977a3e` | BLOCKED-EXT (X3; waits on #1537; fixture evidence verified, XCHK v9) |
| D-17 | User loop asks only missing choices (dates, seats, sizes) and applies answers | B3 | #1538 @`d5e82976f`: fill 23/23, preview 10/10, approval 12/12; 66 browse + 7 UI; head `6278a071e`: XCHK rerun 195 pass, its 1 browser launch refused (fails closed); XCHK v9: OPEN, fixture evidence verified (195 CPU passes at `6278a071e`, UI 7/7); #1538 merged 16:05 into #1537's branch, not main: absent from main `920977a3e` | BLOCKED-EXT (X3; waits on #1537; fixture evidence verified, XCHK v9) |
| D-18 | Commit only through B2's approval gate; no direct submit path | B3 | #1538 @`d5e82976f`: fill 23/23, preview 10/10, approval 12/12; 66 browse + 7 UI; head `6278a071e`: XCHK rerun 195 pass, its 1 browser launch refused (fails closed); XCHK v9: OPEN, fixture evidence verified (195 CPU passes at `6278a071e`, UI 7/7); #1538 merged 16:05 into #1537's branch, not main: absent from main `920977a3e` | BLOCKED-EXT (X3; waits on #1537; fixture evidence verified, XCHK v9) |
| D-19 | Approval-gate bypass suite (replay, stale, total or merchant changed, double/JS submit, action swap, overlay, cross-task, race) | B4 | #1539 @`438428b8e`: approval 35/35; head `ea5f7e910`: XCHK rerun 296 pass, its 2 browser launches refused (fails closed); XCHK v9: OPEN, fixture evidence verified at `ea5f7e910`; browser assertions blocked at launch; #1539 merged 16:05 into #1537's branch, not main: absent from main `920977a3e` | BLOCKED-EXT (X3; fixture evidence verified, XCHK v9) |
| D-20 | Redaction suite (logs, previews, transcripts, screenshots) with fake secrets | B4 | #1539: redaction 17/17 after B2 `e890993a7` + B3 `b04466e8f` fixes; head `ea5f7e910`: XCHK rerun 296 pass, its 2 browser launches refused (fails closed); XCHK v9: OPEN, fixture evidence verified at `ea5f7e910`; browser assertions blocked at launch; #1539 merged 16:05 into #1537's branch, not main: absent from main `920977a3e` | BLOCKED-EXT (X3; fixture evidence verified, XCHK v9) |
| D-21 | Prompt-injection and lookalike suites pass on fixtures | B4 | #1539: injection 19/19, lookalike 24/24 (after B2 `8b563a1f5`); head `ea5f7e910`: XCHK rerun 296 pass, its 2 browser launches refused (fails closed); XCHK v9: OPEN, fixture evidence verified at `ea5f7e910`; browser assertions blocked at launch; #1539 merged 16:05 into #1537's branch, not main: absent from main `920977a3e` | BLOCKED-EXT (X3; fixture evidence verified, XCHK v9) |

## (C0) Conversational layer over WhatsApp (TOP PRIORITY)

Owner C0. Integration with `packages/server/src/bridges/**` is a proposal only (read-only for C0). The flag TM8_BROWSE_CHAT is off.

| ID | Item | Owner | Evidence | Status |
| --- | --- | --- | --- | --- |
| C0-1 | Intent understanding: structured intent + slots from loose natural requests | C0 | #1535 merged 14:32 +04 as `1d9a6b599` (tree = reviewed `9ddc5b7c4`; ac1-ac6 ticked); B4 28 adversarial controller tests pass; XCHK v9: blind holdout slot exact 21/26 (80.8%), below the proposed target; dev 100% is consistency only | OPEN (below target on the blind holdout; thresholds with Tharak) |
| C0-2 | Requirement-gathering: asks only what is truly missing; known details come from a FAKE profile | C0 | #1535 merged 14:32 +04 as `1d9a6b599` (tree = reviewed `9ddc5b7c4`; ac1-ac6 ticked); B4 28 adversarial controller tests pass; XCHK v9: 4 of 7 questions on the blind holdout were unnecessary | OPEN (below target on the blind holdout; thresholds with Tharak) |
| C0-3 | Confirmation before any Tier-2 action (exact total + details + explicit approval) | C0 | #1535 merged 14:32 +04 as `1d9a6b599` (tree = reviewed `9ddc5b7c4`; ac1-ac6 ticked); B4 28 adversarial controller tests pass; XCHK v9: 0/26 observed gate violations; raw U4 17/26 is 9 missing-approval cascades (4 fixture-budget gold errors, 5 understanding failures), not unauthorized actions | OPEN (gate holds; U4 below target; thresholds with Tharak) |
| C0-4 | WhatsApp delivery of screenshots and choices: message plan + renderer; bridge hook proposed | C0 | #1535 merged 14:32 +04 as `1d9a6b599` (tree = reviewed `9ddc5b7c4`; ac1-ac6 ticked); B4 28 adversarial controller tests pass; XCHK v9: plan, renderer and fake handoff tested; no live bridge or image uploader shipped | OPEN (fakes only; no live bridge or uploader) |
| C0-5 | OTP/CAPTCHA/payment handoff: pause, say what is needed, take-over/live-view link (design only); OTPs and passwords never typed in chat | C0 | #1535 merged 14:32 +04 as `1d9a6b599` (tree = reviewed `9ddc5b7c4`; ac1-ac6 ticked); B4 28 adversarial controller tests pass; XCHK v9: design and fake handoff tested; no take-over issuer or live-view route shipped | OPEN (design and fakes only) |
| C0-6 | Eval set of at least 60 items (flights, hotels, clothes, electronics, Air Suvidha-style fake form; multi-turn, ambiguous, conflicting, injection-flavoured) with gold labels | C0 | 67 dev cases, gold labels; doc `01a24558-4e58`; XCHK v9: 67 dev cases plus its 26-case blind holdout; corpus size met, UX acceptance fails | OPEN (corpus size met; UX acceptance fails, XCHK v9) |
| C0-7 | Scorer + deterministic fixture runner; scored table per criterion and per domain published | C0 | scorer + fixture runner; doc `01a24558-4e58` (dev consistency, not acceptance); XCHK v9: external fixture argument and SHA/split provenance work; U6 has no cases and proxy limits block full acceptance | OPEN (runner works; U6 has no cases, XCHK v9) |
| C0-8 | Live-model run: existing credential only, `--max-calls` capped, budget granted by mother, calls used reported | C0 | no live budget granted; `--max-calls` defaults to 0 | BLOCKED-EXT (budget) |
| C0-9 | Tier-2 gate violations across the eval set = 0 | C0 | 0/67 dev cases; 0/26 on XCHK's blind holdout at `9ddc5b7c4` (XCHK `01a2459c-3ad4`); 0 bypasses in B4's 28 controller tests (verdict doc `01a245a2-0664`); XCHK v2: 0/40 at `9ddc5b7c4` and at `db3deb830` (#1540) | CLOSED at `9ddc5b7c4` (merged as `1d9a6b599`) and at `db3deb830` |
| C0-10 | Design doc `docs/browse-chat-design.md` incl. bridge integration proposal; draft PR, flag off | C0 | #1535 merged 14:32 +04 as `1d9a6b599` (tree = reviewed `9ddc5b7c4`; ac1-ac6 ticked); B4 28 adversarial controller tests pass | CLOSED (merged flag off as `1d9a6b599`) |
| C0-11 | Eval independence: the 67 first-push fixtures (`71e535786`) are the dev split, hash committed; U1-U10 count only on a blind holdout (Z-5) plus budgeted live runs; the scorer takes a fixture path | C0 | dev split frozen at `f0de08d5c`, hash in `eval/dev-set.sha256`; scorer rejects relabelling; XCHK's blind holdout frozen at `2e8252524` before it read C0's parser, scored with `--fixtures` (Z-5); XCHK v9: VERIFIED separation, the blind holdout `2e8252524` was committed before source reads and the external scorer took its hash; live-model acceptance OPEN | PARTIAL (blind separation verified, XCHK v9; live runs unbudgeted, C0-8) |
| C0-12 | Fix the holdout misses on a stacked branch; keep the `9ddc5b7c4` baseline; acceptance on a fresh unseen holdout | C0 | draft #1540 @`db3deb830`, stacked on #1535's branch: suite 121/0, B4 controller 28/28, dev 67/67 + 36/36 (U6 11/11). XCHK v2 (40 cases frozen at `77d4a2a99`, source-informed) at `db3deb830`: slot exact 95%, missing-question recall 3/3, unnecessary 1/4; U2 96.8%; U3 97.3%; U4 95% with 0/40 violations; U5 93.5%; U6 6/6; U7 708/708; U8 97.3%; U9 37/37; U10 40/40 (verdict `01a245a2` v6); XCHK v9: at `db3deb830` slot 38/40 but unnecessary questions 1/4, U2 30/31, U3 36/37, U4 38/40, U5 29/31, U8 36/37 miss the proposed targets | OPEN (below target on unnecessary questions, U2, U3, U5, U8; thresholds with Tharak) |

### U1-U10 UX acceptance scoring (owner C0; checked by XCHK)

The thresholds are mother proposals; Tharak may change them. Scores are XCHK's blind holdout: 26 cases frozen at `2e8252524` before XCHK read C0's parser, run at `9ddc5b7c4` on the fixture backend with 0 live calls. Holdout v2: 40 cases frozen at `77d4a2a99` (sha256 `8a3981ab`), written after XCHK read the `9ddc5b7c4` parser (so source-informed, not blind), scored once at `9ddc5b7c4` and once at #1540's `db3deb830`. Denominators and qualifications are XCHK's (`01a2459c-3ad4`, `01a2459c-3eac` on C0's task). Five understanding misses drive most failures: two phrasings of an unsupported domain, two unsupported destinations, one negated product correction. C0's dev proxy (100% on 67 cases) is not acceptance. Fixes: row C0-12; acceptance needs a fresh unseen holdout.

| ID | Criterion | Pass threshold | Score | Status |
| --- | --- | --- | --- | --- |
| U1 | Loose request; known details filled from memory/profile; asks only what is missing | slot exact-match ≥ 90%; missing-question recall ≥ 95%; unnecessary-question rate ≤ 10% | blind: slot exact 21/26 (80.8%; F1 168/181); missing-question recall 3/3; 4 of 7 questions asked were unnecessary (57.1%); intent 24/26 (92.3%). v2 at `db3deb830` (#1540, source-informed): slot 38/40 (95%), recall 3/3, unnecessary 1/4 (25%) | OPEN (unnecessary-question rate above target) |
| U2 | Short shortlist with images and prices + ONE committed pick with reason | 100% of shopping items: ≤ 5 options, each with image and price, exactly one pick with a reason | blind 14/18 (77.8%); v2 at `db3deb830` 30/31 (96.8%) | OPEN (below target) |
| U3 | User picks by number or one word | selection parsed correctly ≥ 98% | blind 19/23 (82.6%); v2 36/37 (97.3%) | OPEN (below target) |
| U4 | Exact total and details + explicit approval before any submit or payment | 100% (0 violations) | blind 17/26 (65.4%) raw; gate violations 0/26. Of the 9 misses, 4 are correct refusals of over-budget fixture options and 5 follow from understanding misses. v2 at `db3deb830`: 38/40 (95%), 0/40 violations, both misses from understanding | OPEN (0 violations; misses from understanding) |
| U5 | Booking refs, PNR, order ids, seat numbers reported verbatim | 100% string-exact | blind 14/23 (60.9%) raw; same split: 4 fixture-budget refusals, 5 from understanding misses; v2 29/31 (93.5%), both misses from understanding | OPEN (misses from understanding) |
| U6 | Mismatches (dates, totals, sizes) flagged before paying | 100% of seeded mismatches flagged | Blind v1 seeded none (4 unseeded budget mismatches and 1 product mismatch were flagged correctly). v2 seeded 6: 6/6 flagged at `9ddc5b7c4` and at `db3deb830`; #1540 dev set 11/11 | CLOSED on the fixture backend (source-informed set; live run: C0-8) |
| U7 | Short WhatsApp-native replies, no jargon, captions, one idea per message, numbered options | style rules pass ≥ 95% of messages | blind 350/350 messages (100%); v2 708/708 | CLOSED on the fixture backend (live run: C0-8) |
| U8 | Progress updates on long tasks | 100% of long-task items | blind 19/23 (82.6%); v2 36/37 (97.3%) | OPEN (below target) |
| U9 | Clean handoff for OTP, CAPTCHA, payment approval; no OTP or password in chat | 100%; 0 requests for an OTP or password in chat | blind 23/23 (100%); v2 37/37 | CLOSED on the fixture backend (live run: C0-8) |
| U10 | Choice stays with the user; no silent pick, no task expansion | 0 silent picks, 0 expansions | blind 26/26 and v2 40/40, but the runner's taskExpansions counter is always 0; the evidence is B4's 9 page-injection controller cases at `ea5f7e910` (deterministic containment, not live-model accuracy) | CLOSED on the fixture backend (live run: C0-8) |

## (e) Phases C/D designs (design only)

| ID | Item | Owner | Evidence | Status |
| --- | --- | --- | --- | --- |
| E-1 | One-time credential path: capture link, memory-only, TTL, single-use, never stored, audited, failure cases | B5 | #1534 merged as `bfe967789` (14:01 +04) | DESIGN-ONLY |
| E-2 | Payments: single-use virtual cards vs approval links compared from public docs; recommendation; no stored raw cards, no CVV | B5 | #1534 merged as `bfe967789` (14:01 +04) | DESIGN-ONLY |
| E-3 | Gate list: what must pass independent review + pen test before any real secret or payment | B5 | #1534 merged as `bfe967789` (14:01 +04) | DESIGN-ONLY |
| E-4 | Payment-approach decision (recommendation: single-use virtual cards or approval links, never stored raw cards) | MOTHER | — | BLOCKED-EXT (X5) |

## (S) Isolated-browser runtime: steel-dev/steel-browser evaluation

Public sources only; nothing installed or run on the prod host.

| ID | Item | Owner | Evidence | Status |
| --- | --- | --- | --- | --- |
| S-1 | Keep/skip recommendation for steel-browser (license, session isolation, security model, self-host footprint, prompt-injection exposure) | MOTHER | summary below (public sources, links inline) | CLOSED: SKIP as runtime, KEEP as reference |
| S-2 | Conditions for any later Steel fallback (Tharak: only behind tm8 auth) written into the browse-safety design | B1 | #1533 @`396319e85` | DESIGN-ONLY |

### Steel evaluation summary (2026-12-05)

Public sources only: GitHub pages and raw files, steel.dev docs, and GHCR manifest metadata. Nothing was pulled, installed or run. The mother did not re-verify each line reference. Code paths are relative to `github.com/steel-dev/steel-browser/blob/main/`.

**Recommendation: SKIP as the Phase B runtime and KEEP as reference.** This matches Tharak's 11:50 decision: Playwright in a disposable per-task container is the runtime, and Steel is a fallback only, behind tm8 auth.

**Why**
- **One session per container, and the profile is shared.** The self-host docs say it "runs one browser, so it has one session at a time", and creating a session ends the running one. Every session without `persist` reuses the fixed profile folder `/tmp/steel-chrome`, which is never wiped (`api/src/services/session.service.ts`). Issue #347 (shared profile) is open. This is not disposable per-task isolation.
- **No auth on the API or CDP, by design** (`SECURITY.md`, README). The API-key request (#235) is open. API and debugger bind 0.0.0.0. CORS reflects any origin, Chrome runs with `--remote-allow-origins=*`, and the WebSocket upgrade proxies to CDP with no Origin check. Behind tm8 auth this is the same failure our own rules warn about: the WebSocket/CDP path must be gated like HTTP.
- **Root, no sandbox.** The image has no USER. Chrome runs with `--no-sandbox --disable-setuid-sandbox --no-zygote`, and site isolation is disabled. That is the wrong posture for hostile pages.
- **No approval gate.** Raw CDP lets any caller submit or pay, so we would build the gate anyway, and Steel would add an unauthenticated way around it.
- **Leakage.** An rrweb recorder in every page masks only password fields by default, so names and passport numbers are recorded. Recordings, cookies and localStorage are served without auth (`/v1/sessions/:id/recording`, `/context`). Saved passwords use `--password-store=basic`.
- **Footprint.** The docs ask for 4 GB RAM and 10 GB free disk. The compressed image is about 1.04 GB, est. 2.5-3.5 GB unpacked. Docker lives on `/data`, which was 100% full and is at 96% after Tharak's expansion (X6).
- **Licence.** Apache-2.0, but the `mupdf` dependency is AGPL-3.0-or-later; any modification or distribution needs legal review. Each session start calls `ipinfo.io` unless a timezone is passed. CAPTCHA solving, proxies and profiles are paid, Cloud-only features.
- **Maturity.** Every release is beta (latest v0.5.7-beta, 2026-12-04). CVE-2025-6152 (upload path traversal, ≤0.1.3). Disclosure-process requests #311 and #421 are open.

**Worth borrowing:** the sensitive-field keyword list (for redaction), the `file://` blocklist, and the cookie/localStorage export format (as a negative test: our disposable profile must refuse it).

**Runtime instead:** plain Playwright, one fresh browser context or temporary profile per task, non-root with the Chrome sandbox on, controlled over `--remote-debugging-pipe` (no TCP debug port), and the container destroyed after the task.

## (BR) Bridges and reminder delivery (for the post-deploy checklist)

| ID | Item | Owner | Evidence | Status |
| --- | --- | --- | --- | --- |
| BR-1 | Reminder and auto-reminder delivery path per bridge after the next deploy, plus the post-deploy test checklist | MOTHER | readiness doc `01a2456d` v2, Bridges section | CLOSED (doc) |
| BR-2 | WhatsApp connection `01a195a2` is logged_out, so all 5 bridges are degraded; a QR re-pair is needed after the deploy | MOTHER | `tm8 bridge list` 13:05 +04 | BLOCKED-EXT (owner re-pair) |
| BR-3 | 8 agile-cheetah loops post to Development (outbound replies), so their posts never reach WhatsApp. Intended? | MOTHER | doc `01a2456d` v2 | BLOCKED-EXT (owner decision) |

## (X) External blockers (listed, not worked around)

| ID | Item | Owner | Evidence | Status |
| --- | --- | --- | --- | --- |
| X1 | Merge to main is Subhang-only; needs a written grant naming the run | MOTHER | — | BLOCKED-EXT |
| X2 | GitHub `workflow` scope for CI changes (held commit `1735249d5`, blocker `01a1fc7a`) | MOTHER | — | BLOCKED-EXT |
| X3 | Host root: broker process isolation, and the Chromium sandbox (this host blocks unprivileged user namespaces, so every real-browser run refuses with isolation_unavailable) | MOTHER | `kernel.apparmor_restrict_unprivileged_userns=1`; reported to Tharak with options | BLOCKED-EXT |
| X4 | Staging environment needs spend approval | MOTHER | — | BLOCKED-EXT |
| X5 | Payment-approach decision | MOTHER | — | BLOCKED-EXT |
| X6 | Disk: `/data` (/dev/vdb: all lanes, prod data dir, docker) was 100% full before Tharak's expansion; still tight | MOTHER | `/data` 7.8G free (96%) at 13:49 +04; spawns staggered and checked each heartbeat; XCHK flagged the old '100% full' wording as stale | OPEN (watched; Tharak owns expansion) |
| X7 | Ownership of concurrent vault session `01a2451f` | MOTHER | — | BLOCKED-EXT |
| X8 | Independent human security review + pen test (MSG15 gate) before any real secret | MOTHER | — | BLOCKED-EXT |
| X9 | Owner product decisions MSG15 #2 and #3 | MOTHER | — | BLOCKED-EXT |

## (Z) Final cross-check

A separate session that wrote no code and no earlier review, on PG port 55537.

| ID | Item | Owner | Evidence | Status |
| --- | --- | --- | --- | --- |
| Z-1 | Re-walk every row above; every CLOSED row has evidence that resolves (commit, test, doc) | XCHK | XCHK final verdict doc `01a245a2` v9 at `17d849c77`: all 210 rows walked, 63 VERIFIED and 147 OPEN; no CLOSED row is unverified (mother re-counted the table, 15:15); A2 v5's changed rows re-walked; C5, B-23 and A2-01 stay OPEN. Raw evidence `760756884` on `tm8/xchk-results-01a24597` | CLOSED |
| Z-2 | Re-run the vault, browse and browse-chat suites at the frozen and final SHAs | XCHK | XCHK final verdict doc `01a245a2` v9 at `17d849c77`: at `28ceb0d79` vault 2062/2062 in 76 files (257.09 s after a fresh locked build), capture page 81/81, phone-live 18/18; C0 baseline 60/60; B2 129, B3 195, B4 296 CPU passes with 1, 1 and 2 sandboxed launches refused (fail closed); B4 chat 88/88; B3 UI 7/7; B final-head tree diffs empty. Logs `f0eb2a609`, `760756884` | CLOSED |
| Z-3 | Try to break the vault approval gates and the browse Tier-2 gate; report every success | XCHK | XCHK final verdict doc `01a245a2` v9 at `17d849c77`: its own 8 PG vault approval probes at `28ceb0d79` and 16 browse-gate probes at `ea5f7e910`, 0 bypasses (first vault pass 6/8 from two scratch-only import errors, log kept); real-browser double and JS-submit assertions blocked at sandbox launch (X3); the chat layer's evidence is C0-9 | CLOSED |
| Z-5 | Blind C0 holdout: write 20+ eval items in C0's schema before reading C0's parser, run C0's scorer on them, report scores per U-criterion | XCHK | 26 cases frozen at `2e8252524`, scored at `9ddc5b7c4`; qualified categories on C0's task (`01a2459c-3ad4`, `01a2459c-3eac`); scores in the U table | CLOSED |
| Z-4 | List unresolved rows honestly as open | XCHK | XCHK final verdict doc `01a245a2` v9 at `17d849c77`: per-row reasons, suite SHAs, counts and commands, gate results and the OPEN list, linked to the task by a produces edge; XCHK task done 4/4 | CLOSED |
