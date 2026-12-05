# A2 independent vault execution review

A2 task: `01a24533-e678-7d90-8fd7-f941767cb85d`. A2 holds the ECC Security
Reviewer and Senior SecOps review roles. Product fixes belong to A1; A2 changed
only its own harness and reports in `review/a2`, on branch
`tm8/01a24547-3da9-70b1-a471-609e38d24538`. The earlier patch-only review was
not used as execution evidence.

**Current status: execution complete at 3d821f536; final exact-head delta
verification waits for A1's freeze receipt.** The pending target is
`eed81fd9a2ca12f86f03bb89f674c6c741004817`, including newer main prerequisites
and the stale chat-title test repair. No production security PASS is issued.

## Findings checklist

| ID | Severity / state | Component | Exact reproduction | Expected versus observed; verification | Brief reference |
| --- | --- | --- | --- | --- | --- |
| A2-01 | Medium, OPEN | Global audit head/checkpoints and member audit APIs | `bash review/a2/run.sh ../../review/a2/db-permissions.test.ts -t A2-01`; `bash review/a2/run.sh ../../review/a2/audit-api-disclosure.test.ts` | A foreign member should learn no other tenant's activity. Three victim events cause an exact **+3** global sequence change, latest timestamp/hash and checkpoint disclosure while the stranger's event list stays empty. Broker SQL exposes head and full checkpoint rows; an authenticated owner in another space also sees global metadata through `vault.audit.list` and `vault.audit.verify`. Both characterization tests pass because the leak remains. Mother elected to retain it as OPEN for the first freeze. | MSG 2 threats 3/7; MSG 14 tests 12/15; runbook section 6 |
| A2-02 | High, VERIFIED at 3d821f536; frozen-head confirmation pending | PG-backed operation/approval lock ordering | `bash review/a2/run.sh ../../review/a2/approval-execution.test.ts` | An unregistered-origin request should create an approval and return `approval_required`. Baseline c2bf0a9dc returned `vault_unavailable`, rolling the transaction back: the initial audit append took the audit lock before approval mutations acquired item/approval locks. This failed closed; no secret-release bypass was observed. Five of the initial seven independent PG cases failed. A1 fix **970fe455a** moves mutations before audit append. All **8/8** current independent PG cases pass. | MSG 11; MSG 14 tests 3/4/5/11/12; MSG 2 threats 4/5 |
| A2-03 | High, VERIFIED primitive at 3d821f536; frozen-head confirmation pending | Value AAD / KEK rewrap | `bash review/a2/run.sh ../../review/a2/crypto-probes.test.ts -t A2-03` | K1-to-K2 DEK rewrap must preserve value ciphertext/nonce and decryption. Baseline changes to only wrapped DEK and kekId yielded `decrypt_failed`: value AAD bound mutable KEK identity. A3 identified the design issue; A2 reproduced it. A1 fix **c76f1da5b** retains item/owner/version binding and adds `rewrapSecretVersion`. Manual rewrap and exported-helper success/failure wiping now pass. Operational batch rotation remains open separately. | MSG 4 rotation; MSG 14 tests 14/17; MSG 2 threat 6 |

A2-01 detail: the owner API discloses `vault.audit.list.chain.headSeq/headHash`,
`vault.audit.verify.checkedThroughSeq/headHash` and checkpoint sequence, time,
sink and anchored state. Broker SQL additionally exposes key ID/location. Merely
restricting `audit_head` would leave the API and checkpoint surfaces. `tm8_app`
has no direct vault reach. The disclosure is traffic/count/timing metadata,
not other members' event bodies or secret values.

## Verdict by area

| Area | Verdict for executed controls | Open items / practical limit |
| --- | --- | --- |
| Database permissions and tenant privacy | PASS permissions/RLS/append-only controls; **FAIL tenant metadata confidentiality** | A2-01 remains open through SQL and authenticated member APIs. |
| Broker isolation | PASS in-repo mTLS pinning, retired keys, role boundaries and production refusals | Actual dedicated-host R1–R8/B2–B3 reach/positive-control proof is NOT RUN. Literal locked-memory and no-disk claims have deviations below. No production activation approval. |
| Origin binding | PASS | Exact canonical scheme/host/port, explicit new-origin approval, confusables/subdomains, cross-origin actions/redirects and private destinations exercised. Test browser sandbox accommodations do not prove production sandboxing. |
| Approval gates | PASS after A2-02 fix | Real PG transitions exercised; drivers/auth seams in A2 probes are fixtures. Shipped spend remains disabled; fake processor tests provide no real issuer proof. |
| Redaction | PASS executed scans | Filter/canary, kill-mid-fill, masked screenshots and PG chat persistence/log scans pass. No recordings are configured; no guarantee is claimed for arbitrary user-created recordings. |
| Crypto and audit integrity | PASS tested primitives and failure handling | A2-03 primitive fixed. Managed KMS/IAM, immutable GCS deployment and resumable/CAS batch rotation are not established. Locked-memory guarantee is unfulfilled. |

**Overall: no production security PASS.** The review distinguishes passing
local controls from the open audit disclosure and unverified deployment gates.
Completing this review does not authorize enabling the vault.

## Executed evidence and provenance

All DB work used A2's throwaway PG16 on loopback **55532**, data under
`/dev/shm/a2-pg`. Full repository migrations through **450 and 451** were applied
to `a2_full`; permission tests did not rely on a stub schema. No connection to
5442/5443/5444, shared environment mutation, deployment, paid infrastructure,
real credentials or real merchant traffic was used.

| Command / source | Result |
| --- | --- |
| Initial `bash review/a2/run.sh test/origin.test.ts ../../review/a2/db-permissions.test.ts`, c2bf0a9dc | **40/40**: 33 origin + 7 independent DB tests |
| `bash review/a2/run.sh`, repair baseline c2bf0a9dc | **2068 pass / 5 fail / 2073**, 78 files, zero skips, 154.91s. All five failures were A2's PG approval composition cases; all 2057 shipped cases passed. |
| `bash review/a2/final.sh 3d821f536356332b52a4ce09f27c07b93a8fa586` | Fresh `tsc -b packages/vault packages/server` PASS; **2082/2082 vault tests**, 80 files, zero skips, 143.98s; **185/185 server vault tests**, 9 files, zero skips, 64.29s. Exit 0; product source diff empty before and after. |
| A2's four independent files in the full 2082 | DB permissions **7**, PG approval execution **8**, crypto probes **4**, audit API disclosure **1** = **20**. Shipped vault cases = **2062**. |
| Browser directory within shipped suite | **78/78** across 8 files. Actual Chromium subset is **29**: browser.test 22 + worker.test 6 + broker-kill.test 1; the remaining 49 are policy/protocol/profile/production/flags tests. No hidden skips. |

Sanitized receipts: `results/repair-summary.json`, `results/final-summary.json`,
`results/server-summary.json`, `results/final-target.txt`. They retain test
names/statuses and target identity, without raw error traces or fixture values.
The full runner's lock covers build and both suites; single probe files can be
run with the listed commands. `review/a2/delta.sh <frozen-sha>` is prepared to
prove the unchanged vault tree and run changed server/bridge/sweep, contract,
conformance/generated, migrations, independent probes and typecheck checks on
the final head. Final delta results are pending, not counted as executed here.

The final full run includes:

- DB RLS on **17 populated member-data tables**, queried and deleted under a
  same-space stranger and another-space stranger; roles have all seven unsafe
  attributes false. `tm8_app` has no schema/relation/column/sequence/function
  access. Definer search paths end in `pg_temp`; direct session_hashes reads
  fail while the intended definer works. Audit UPDATE/DELETE/TRUNCATE fail with
  42501 as broker, schema owner and superuser. Unsafe pre-existing vault roles
  are refused by migration 450 (**10/10** role-guard cases).
- PG store conformance **43/43**, PG security **15/15** (including backup restore
  without KEK), approval/auth lock and transaction failure cases. New operation
  replay returns recorded outcome metadata without executing again; replayed
  API response bodies are intentionally withheld.
- A2 PG approval race: two concurrent consumes yield one execution; new
  operation ID needs a new approval; original operation ID replays. Bound
  params/intent hash tampering, foreign member/item/origin, expired approval,
  standing versus one-use, and grant revocation before the next operation
  (measured under 5 seconds) all pass. Durable interrupted operations recover
  UNKNOWN without invoking the driver. Shipped fake-spend cases test amount
  mismatch and irreversible-operation idempotence.
- Broker mTLS **9/9**, host-memory guards **21/21**, broker boundary **7/7**,
  retired-key broker **2/2** and relay **18/18**. Host views are synthetic for
  most R/B checks; these are checks of refusal logic, not proof of live host
  isolation. Server boundary-probe suite checks the probe statically and does
  not run it against production.
- Response decoding/filter tests, canaries and serialization sweeps pass.
  `browser/broker-kill` scans both brokers' and the worker's complete output,
  tmpfs artifacts, user crash artifacts, DB dump and replay reply, with
  raw/base64/base64url/hex/UTF-16 needle controls. Browser screenshots are
  masked in memory. Server `paste-guard.pg` **7/7** includes checking all tables,
  data-directory files and logged lines after fake human secret input. Paste
  guard was enabled only within these isolated test processes.
- Audit hash-chain **18/18**, checkpointer **9/9**, gate **22/22** and runtime
  integrity/outage cases pass. Signed checkpoints are checked against the
  local sink; rollback/invalid signature/unavailable sink fail closed.
- A2 crypto **4/4**: 128 encryptions produce 128 distinct DEKs and nonces;
  wrong item/owner/version and wrong KMS fail decryption. K1-to-K2 manual
  rewrap and helper preserve value ciphertext/nonce; observed unwrapped DEK
  buffers are zeroed on destination success and failure.

Argon2id is `m=65536 KiB,t=3,p=1`, 16-byte salt and 32-byte hash. Three final
hash timings were **613, 570, 497 ms** on this busy host; random salts and
correct/incorrect code verification passed. It exceeds the
[OWASP minimum](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#argon2id).
Memory/iterations match RFC 9106's constrained-memory option, but parallelism
**1** differs from its **4**; this is not the exact RFC preset. The brief's
latency target is not consistently met on this host. [RFC 9106 section 4](https://www.rfc-editor.org/rfc/rfc9106.html#section-4)

## Changed-main chat title delta

Main #1513 derives a default chat title from `shortIntentTitle` of the already
redacted opening message. The guard continues to discard the supplied title
when redaction changes that message. Commit **eed81fd9a** changes only the
stale test (+6/-4): expected title comes from the redacted body, `leaks()` must
be false and the supplied title must be unused. A1 reports 5/5 for that file.
A2's independent final-head rerun will cover this path in the server vault
suite; it is not yet counted as verified by A2 in this draft.

## Open deployment evidence and design deviations

| Item | What is established / what remains |
| --- | --- |
| Host boundary | Real dedicated-topology agent reach probe, positive control and staging cross-member forgery are NOT RUN. No production probes or host changes were made. The production review gate refuses activation. |
| Locked memory / zero copies (MSG 5D) | Owned buffers are wiped; core-dump/swap refusals pass. Node/V8 strings, TLS/undici copies and registers are not all wipeable or locked by this implementation. The literal brief guarantee is unfulfilled, as the runbook admits. |
| Broker disk writes (MSG 5E) | Metadata-only deletion/revocation ledger and non-production file checkpoints are written; dev mode may create a local KEK. Secret browser artifacts use tmpfs. Literal “writes nothing to disk” is not met; the tests support a narrower no-secret-artifact claim. |
| Managed KMS / immutable sink | Local HTTP fakes exercise protocols and failures; real managed KMS/HSM, IAM and locked-retention GCS are not exercised. No paid calls or real credentials were used. |
| Operational KEK rotation | Primitive rewrap is fixed and verified. CAS-only persistence, resumable batches, mixed-key reads and restart/rollback drill remain open in follow-up `01a2455c-b414-76e4-a1d3-11b9e084df84`. Do not equate primitive tests with a complete rotation procedure. |
| Browser sandbox | Existing cached Chromium was used through a private scratch path, local shared libraries and pkey shim; no downloads/shared cache edits. E2E deliberately uses the test no-sandbox/single-process escape hatch, so production sandbox hardening is not established. |
| Spend | Every shipped mode disables spend. Amount-bound fake-processor tests are not real Tier 1 issuer evidence. |

## Brief coverage map

Paths below are relative to `packages/vault/test` unless prefixed `server` or
`review/a2`. Every listed shipped suite executed in the full run; deployment
limitations remain explicit above.

| MSG 14 test | Executed evidence / remaining limit | MSG 2 threats |
| --- | --- | --- |
| 1 capture, no reveal/export for any role | broker/catalog, capture, handlers; server real relay/broker PG owner flow; no reveal/export route in catalog | 1/3/7/8 |
| 2 exact fill, value-free reply, masked screenshots | browser/browser, actions/fill, review/a2/approval-execution | 1/4/8 |
| 3 subdomain denied without approval | origin, actions/fill; A2-02 PG request fix verified | 4 |
| 4 typo/IDNA/confusables, explicit origin | origin, actions/fill; scheme/host/port, case/trailing-dot canonicalization, nonstandard port, HTTP/local/private refusals | 1/4 |
| 5 one-use, replay, no permanent origin | actions/fill, operations, store/postgres; A2 concurrent consume/replay | 1/5/7 |
| 6 cross-origin action/redirect | browser/browser, policy; POST/307 body-forward refusal | 2/4 |
| 7 CDP/debug/extensions/cookie export | browser/browser, profile-export, worker, protocol; actual production host/sandbox proof open | 1/2/5/7 |
| 8 injection/off-allowlist egress/owner alert | egress/egress, actions/api, broker/alerts; server/relay.pg inbox delivery | 1/2/8 |
| 9 SSRF/private/link-local | egress/transport, egress/egress; origin private literals/names denied by default | 2 |
| 10 response filter/canary | filter/*, egress/canary-decoding, broker/catalog serialized-envelope sweep | 1/2/8 |
| 11 exact spend amount/consumed reuse/idempotence/UNKNOWN | actions/spend, operations; fake processor only, shipped spend disabled | 1/2/5/7 |
| 12 use-only share/revocation | actions/fill, store/postgres, A2 PG probes; **A2-01 remains open** | 3/5/7 |
| 13 kill mid-fill/logs/traces/crash scan | browser/broker-kill, real local fixture and scratch PG; PASS | 6/8 |
| 14 stolen DB without KMS | crypto, store/postgres-security pg_dump restore; A2 wrong-key/transplant/rotation | 6 |
| 15 append-only chain/signed external checkpoint | audit/*, broker/runtime, store/postgres-security; local sink PASS, real GCS NOT RUN; A2-01 open | 3/6/7/8 |
| 16 exposed imports blocked until rotation/no temp files | import/no-temp-files, broker/handlers, store/postgres, capture-page import tests | 6/8 |
| 17 restore cannot revive dead state | actions/restore, store/postgres-security, broker/runtime; real pg_dump/ledger replay | 3/5/6/7 |
| 18 audit outage/integrity mismatch fail closed | audit/gate, actions/audit-and-canary, store/postgres-failures, broker/runtime | 1/2/6/7 |

Threat 5 additionally has refresh reuse, passkey, step-up and session revocation
checks in owner-auth and PG auth-lock/conformance suites. Threat 7 includes
owner/admin no-reveal checks, safe NOLOGIN roles and the outstanding host proof.
