# A2 independent vault execution review

A2 task: `01a24533-e678-7d90-8fd7-f941767cb85d`. A2 holds the ECC Security
Reviewer and Senior SecOps review roles. Product fixes belong to A1; A2 changed
only its own harness and reports in `review/a2`, on branch
`tm8/01a24547-3da9-70b1-a471-609e38d24538`. The earlier patch-only review was
not used as execution evidence.

**Frozen review target: `28ceb0d798bb1157264c373c082db776c4ae3ab6`.**
A1 formal freeze/report is doc `01a245cf-8e60-73aa-a17d-4b9f5e9d6335`.
A2 independently proved `packages/vault` identical to the full-run source
`3d821f536356332b52a4ce09f27c07b93a8fa586`; all product source outside
`review/a2` matches the frozen target. Changed-area reruns completed successfully after the formal freeze.
The later moving-main integration is outside this verdict. No production
security PASS is issued.

## Findings checklist

| ID | Severity / state | Component | Exact reproduction | Expected versus observed; verification | Brief reference |
| --- | --- | --- | --- | --- | --- |
| A2-01 | Medium, OPEN | Global audit head/checkpoints and member audit APIs | `bash review/a2/run.sh ../../review/a2/db-permissions.test.ts -t A2-01`; `bash review/a2/run.sh ../../review/a2/audit-api-disclosure.test.ts` | A foreign member should learn no other tenant's activity. Three victim events cause an exact **+3** global sequence change, latest timestamp/hash and checkpoint disclosure while the stranger's event list stays empty. Broker SQL exposes head and full checkpoint rows; an authenticated owner in another space also sees global metadata through `vault.audit.list` and `vault.audit.verify`. Both characterization tests pass because the leak remains. Mother elected to retain it as OPEN for the first freeze. | MSG 2 threats 3/7; MSG 14 tests 12/15; runbook section 6 |
| A2-02 | High, VERIFIED on frozen 28ceb0d79 | PG-backed operation/approval lock ordering | `bash review/a2/run.sh ../../review/a2/approval-execution.test.ts` | An unregistered-origin request should create an approval and return `approval_required`. Baseline c2bf0a9dc returned `vault_unavailable`, rolling the transaction back: the initial audit append took the audit lock before approval mutations acquired item/approval locks. This failed closed; no secret-release bypass was observed. Five of the initial seven independent PG cases failed. A1 fix **970fe455a** moves mutations before audit append. All **8/8** current independent PG cases pass. | MSG 11; MSG 14 tests 3/4/5/11/12; MSG 2 threats 4/5 |
| A2-03 | High, VERIFIED primitive on frozen 28ceb0d79 | Value AAD / KEK rewrap | `bash review/a2/run.sh ../../review/a2/crypto-probes.test.ts -t A2-03` | K1-to-K2 DEK rewrap must preserve value ciphertext/nonce and decryption. Baseline changes to only wrapped DEK and kekId yielded `decrypt_failed`: value AAD bound mutable KEK identity. A3 identified the design issue; A2 reproduced it. A1 fix **c76f1da5b** retains item/owner/version binding and adds `rewrapSecretVersion`. Manual rewrap and exported-helper success/failure wiping now pass. Operational batch rotation remains open separately. | MSG 4 rotation; MSG 14 tests 14/17; MSG 2 threat 6 |

A2-01 detail: the owner API discloses `vault.audit.list.chain.headSeq/headHash`,
`vault.audit.verify.checkedThroughSeq/headHash` and checkpoint sequence, time,
sink and anchored state. Broker SQL additionally exposes key ID/location. Merely
restricting `audit_head` would leave the API and checkpoint surfaces. `tm8_app`
has no direct vault reach. The disclosure is traffic/count/timing metadata,
not other members' event bodies or secret values.

## Verdict by area

| Area | Verdict for executed controls | Open items / practical limit |
| --- | --- | --- |
| Database permissions and tenant privacy | **FAIL** area due to A2-01; tested permissions/RLS/append-only controls PASS | A2-01 remains open through SQL and authenticated member APIs. |
| Broker isolation | **FAIL release evidence gate**; in-repo mTLS pinning, retired keys, role boundaries and production refusals PASS | Actual dedicated-host R1–R8/B2–B3 reach/positive-control proof is NOT RUN. Literal locked-memory and no-disk claims have deviations below. No production activation approval. |
| Origin binding | PASS | Exact canonical scheme/host/port, explicit new-origin approval, confusables/subdomains, cross-origin actions/redirects and private destinations exercised. Test browser sandbox accommodations do not prove production sandboxing. |
| Approval gates | PASS after A2-02 fix | Real PG transitions exercised; drivers/auth seams in A2 probes are fixtures. Shipped spend remains disabled; fake processor tests provide no real issuer proof. |
| Redaction | PASS executed scans | Filter/canary, kill-mid-fill, masked screenshots and PG chat persistence/log scans pass. No recordings are configured; no guarantee is claimed for arbitrary user-created recordings. |
| Crypto and audit integrity | **FAIL operational completeness gate**; tested primitives and failure handling PASS | A2-03 primitive fixed. Managed KMS/IAM, immutable GCS deployment and resumable/CAS batch rotation are not established. Locked-memory guarantee is unfulfilled. |

**Overall release verdict: FAIL / no production security PASS.** Untested
required deployment gates count as unmet, not as newly demonstrated exploits. The review distinguishes passing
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
the final head. The exact frozen-head run completed with exit 0:

| Frozen-head check | Result | Duration |
| --- | --- | --- |
| Server vault + all bridges + sweep + changed chat/launch/file handlers | **653/653**, 50 files, 0 skips/todo | 342.91s |
| Contract | **684/684**, 39 files, 0 skips/todo | 15.11s |
| Conformance | **14/14**, 2 files, 0 skips/todo | 6.49s |
| A2 security probes | **20/20**, 4 files, 0 skips/todo | 8.03s |
| Fresh build / generated files / root typecheck | **PASS / PASS / PASS** | — |
| Migrations and identity-reader gate | **384 SQL files applied cleanly; 330 readers allowlisted** | — |

These counts overlap the carried full-suite evidence; they are not summed into
a fictitious unique total. `results/frozen-verification.json` and
`results/delta-*-summary.json` record the exact target, tests and verdict.
`results/delta-checks.tsv` records every command group's PASS. The migration
sweep includes main's 448 plus vault 450/451. The frozen `packages/vault` tree
object is `5be42bbd7008c9f29eb49409fc9d059170f1a884`, identical at both source
commits. The empty `carried-vault-tree-proof.txt` is the expected diff output;
`delta-target.txt` names the frozen SHA. Product source outside `review/a2` was
verified identical to the target before and after the run.

UI changed with #1513: A2 does not carry an old full UI result. A1's final
freeze report records its own **9710 pass / 6 declared skips / 0 fail** UI run
at eed81fd9a and 14/14 green CI checks at 28ceb. Those are explicitly A1/CI
evidence, not A2 execution. A2 independently verified the relevant chat title,
relay, capture page headers and redaction paths in its server selection.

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

Argon2id is `m=65536 KiB,t=3,p=1`, 16-byte salt and 32-byte hash. Three frozen-head
hash timings were **548, 561, 488 ms** on this busy host; random salts and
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
A2's independent frozen-head server selection passed **653/653**, including
all **5/5** chat-start paste-guard cases. The safe derived-title behavior and
unused supplied title are therefore VERIFIED at 28ceb0d79. No new plaintext
leak was found in this delta.

## Open deployment evidence and design deviations

| Item | What is established / what remains |
| --- | --- |
| Host boundary | Real dedicated-topology agent reach probe, positive control and staging cross-member forgery are NOT RUN. No production probes or host changes were made. The production review gate refuses activation. |
| Locked memory / zero copies (MSG 5D) | Owned buffers are wiped; core-dump/swap refusals pass. Node/V8 strings, TLS/undici copies and registers are not all wipeable or locked by this implementation. The literal brief guarantee is unfulfilled, as the runbook admits. |
| Broker disk writes (MSG 5E) | Metadata-only deletion/revocation ledger and non-production file checkpoints are written; dev mode may create a local KEK. Secret browser artifacts use tmpfs. Literal “writes nothing to disk” is not met; the tests support a narrower no-secret-artifact claim. Frozen RUNBOOK-OPERATIONS.md lines 493–500 explicitly states the exception and says a separate authenticated ledger service/read-only broker is needed; that service does not ship. B-23 implementation remains OPEN; documentation is DESIGN-ONLY. |
| Managed KMS / immutable sink | Local HTTP fakes exercise protocols and failures; real managed KMS/HSM, IAM and locked-retention GCS are not exercised. No paid calls or real credentials were used. |
| Operational KEK rotation | Primitive rewrap is fixed and verified. CAS-only persistence, resumable batches, mixed-key reads and restart/rollback drill remain open in follow-up `01a2455c-b414-76e4-a1d3-11b9e084df84`. Do not equate primitive tests with a complete rotation procedure. |
| Browser sandbox | Existing cached Chromium was used through a private scratch path, local shared libraries and pkey shim; no downloads/shared cache edits. E2E deliberately uses the test no-sandbox/single-process escape hatch, so production sandbox hardening is not established. |
| Spend | Every shipped mode disables spend. Amount-bound fake-processor tests are not real Tier 1 issuer evidence. |

## Prior review finding-by-finding re-verification (B-11c)

The carried vault suite is valid by A2's own tree proof, with the server paths
re-executed on the frozen head. PASS below means the stated code repair is
verified; the separate deployment gates are not silently closed.

| Finding | A2 verdict at frozen 28ceb0d79 | Executed evidence |
| --- | --- | --- |
| F01 checkpoint witness / off-host production anchoring | PASS code; managed deployment evidence OPEN | audit/chain 18, checkpointer 9, gate 22; broker/runtime 62 includes witness rollback/outage gates; production GCS-kind/locked-retention refusals. Real GCS/IAM NOT RUN. |
| F02 vetted connector operations / policy-bound approval / filters | PASS code | egress/operations 262, bounded-body 11, filter/decoding 63, filter/filter 44, broker/catalog 105, API/approval suites; generic mode remains visibly weaker. |
| F03 relay pin / retired keys / R1–R8 and B2–B3 | PASS in-repo refusal logic; actual host boundary OPEN | mTLS 9, broker boundary 7, host-memory 21, broker retired-key 2, relay retired-key 18; server boundary/config checks and relay PG. Actual staging probe/positive control NOT RUN. |
| F04 origin carried in attestation | PASS | server/relay.pg 15 and relay-broker.pg 2 on frozen head, including accepted browser-origin attestation, foreign-origin refusal and owner flow. |
| F05 response wiping / memory-host refusals | PASS owned-buffer and host-refusal controls; literal locked-memory guarantee OPEN | crypto 19 + A2 crypto 4, host-memory 21, broker/runtime 62; runbook admits V8/TLS copies and no mlock guarantee. |
| F06 no silent suite skips in CI | PASS guard code; workflow activation OPEN | ci-gate 4; PG/browser/conformance guard paths executed with zero skipped tests in A2 runs. The vault workflow proposal is not activated; green general CI does not prove it runs vault tests. |
| C1 SQL/definer search path | PASS | SQL sweep 9; independent full-migration DB tests 7, including every definer search_path ending pg_temp and safe role/privilege checks. |
| C2 rate and Argon2 budgets | PASS code | broker/config 32, runtime 62, owner-auth tests include agent/member separation, per-member share, per-hash budget and yielding between hashes. Argon timing limits remain disclosed. |
| C3 framing/CORS/headers | PASS exercised paths | broker/config and browser checks; frozen server relay/config/boundary/capture page suites check actual response headers, framing/cross-origin refusal and cookies. |
| C4 bounded zod issue construction | PASS | bounded-parse 10, broker/bounded-input 2, egress/bounded-body 11; capture/import input-budget cases. |
| C5 | **OPEN / NOT VERIFIED** | No cited repair or source text establishes this addendum item's content. The 16-MSG brief does not define C5; A1 has been asked for the original source/status. No fixed or not-applicable claim is made. |
| C6 strict UTF-8/display-safe labels/import bound | PASS broker/parser code | capture 46, broker/capture 12, labels tests, import/parser 42 and bounded parsing. A1 separately ran the unchanged capture-page 81-case UI suite; A2 does not claim that separate suite as its own execution. |

B-23 is an implementation deviation, not a repaired no-disk guarantee.
`broker/main.ts` constructs `FileDeletionLedger`; its append path writes/fsyncs
JSONL and the containing directory. README section 5 documents the file;
RUNBOOK-OPERATIONS.md lines 493–500 explicitly says literal MSG 5E is unmet,
ReadWritePaths is not append-only, and no separate authenticated ledger service
ships. Documentation of the exception does not close the implementation item.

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
