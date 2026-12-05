# A2 independent vault execution review — provisional findings

Reviewer: A2 task `01a24533-e678-7d90-8fd7-f941767cb85d`, acting as both
ECC Security Reviewer and Senior SecOps. Product code is owned by A1; A2 made
no product fixes. Review harness branch: `tm8/01a24547-3da9-70b1-a471-609e38d24538`.

Initial executed target: `c2bf0a9dc` (full SHA recorded in final receipts).
Definitive target is A1's frozen SHA including followups and any A1 fixes.
**This is not the final frozen-SHA verdict.** The previous patch-only review
was not used as execution evidence.

## Findings checklist

| ID | Severity / state | Component | Reproduction | Expected / actual | Brief reference |
| --- | --- | --- | --- | --- | --- |
| A2-01 | Medium, OPEN (admitted disclosure) | PostgreSQL `vault.audit_head` | `bash review/a2/run.sh ../../review/a2/db-permissions.test.ts -t A2-01` | Foreign members should learn no other tenants' activity. A stranger in a different space sees an exact **+3** sequence increase after three victim events, latest timestamp and changed global hash, while `vault.audit_events` returns zero rows. This is aggregate traffic/timing disclosure, not event contents. Requires a broker-role SQL session; `tm8_app` has no vault access. | MSG 2 threats 3/7; MSG 14 tests 12/15; runbook §6 |
| A2-02 | High, OPEN (functional security-gate failure; fails closed) | PG-backed fill / approval / advisory lock ordering | `bash review/a2/run.sh ../../review/a2/approval-execution.test.ts -t A2-02` | Unregistered-origin fill should persist a pending approval and answer `approval_required`, without invoking the driver. Actual: `VaultError(reason=vault_unavailable)`; transaction rolls back. The PG store refuses an advisory key first acquired after the audit append. `reserve` appends audit before request/consume paths acquire their item/approval row locks. Memory-backed action suites do not exercise this composition. Initial complete probe file had 5 failures / 7 tests; two isolated tests (binding tamper and UNKNOWN recovery) passed. | MSG 11; MSG 14 tests 3/4/5/11/12; MSG 2 threats 4/5 |
| A2-03 | High, fix pending independent verification | KEK rewrap / value AAD | `bash review/a2/run.sh ../../review/a2/crypto-probes.test.ts -t A2-03` | Rewrap from K1 to K2 should preserve ciphertext/nonce and decrypt. Actual on repair baseline: unwrap DEK with K1, wrap with K2, replace only wrapped key and `kekId` -> `decrypt_failed`, because value AAD contains mutable KEK identity. A3 first identified the design issue; A2 reproduced it by execution. A1 fix is c76f1da5b. | MSG 4 rotation, MSG 14 tests 14/17, MSG 2 threat 6 |

No code fix has been made by A2. A1 was notified immediately of A2-02. Each fix
needs an exact re-frozen SHA and rerun of its repro plus affected approval suites.

Candidate re-verification on **3d821f536356332b52a4ce09f27c07b93a8fa586**:
A2-02 independent PG approval file **8/8**, including fill/API request,
consumption, replay, cross-member/item/origin, expiry, standing use, revocation,
binding corruption and UNKNOWN recovery. A2-03 independent crypto file
**4/4**, including manual K1-to-K2 rewrap, helper success/failure DEK wiping,
transplants and fresh-key/nonce/KDF probes. A2-01 API characterization **1/1**
still confirms disclosure. Product source outside `review/a2` was diffed
against the named target and is identical. A2-02/A2-03 are provisionally
verified pending the final frozen-SHA receipt; A2-01 is OPEN.

A2-01 also has an **authenticated owner API** path, confirmed by execution:
`bash review/a2/run.sh ../../review/a2/audit-api-disclosure.test.ts` passes
as a disclosure characterization. A member of another space with their own
owner session sees `vault.audit.list.chain.headSeq` increase by three, the
global head hash, and `vault.audit.verify` global `checkedThroughSeq`, hash,
checkpoint sequence/time/sink/anchored fields. Their event list is empty.
Broker SQL also exposes the complete checkpoint row including key ID/location.
Restricting `audit_head` alone would leave these surfaces. Mother elected to
keep A2-01 open for the first freeze; this does not close the finding.

## Evidence and explicit limits

- Own PG16 cluster: loopback port **55532**, `/dev/shm/a2-pg`; full repository
  migrations through **450 and 451** applied to `a2_full`, not schema stubs.
  No connection to ports 5442/5443/5444.
- Independent DB/origin first pass: **40/40** (7 independent DB + 33 origin).
  The 17 member-data tables were populated, then queried/deleted under a
  same-space stranger and another-space stranger. Catalog checks cover RLS,
  all three role flags, schema/table/column/sequence/function privileges,
  450/451 definer paths with `pg_temp` last, hidden session hashes, append-only
  audit UPDATE/DELETE/TRUNCATE including owner and superuser.
- Independent crypto: **2/2**. 128 encryptions used 128 different DEKs/nonces;
  wrong item/owner/version and wrong KMS could not decrypt. Three generated
  code salts were different, correct code verified, altered code refused.
- Argon2id is `m=65536 KiB,t=3,p=1`, salt 16 bytes, output 32 bytes.
  Initial hash times: **472, 467, 707 ms** on this busy review host. It exceeds
  the [OWASP minimum](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#argon2id).
  Its memory/iterations match RFC 9106's memory-constrained option, but its
  parallelism **1** differs from RFC §4's **4**. No claim of exact RFC preset
  conformance or staging latency is made. [RFC 9106 §4](https://www.rfc-editor.org/rfc/rfc9106.html#section-4)
- Server boundary/config/paste unit checks: **118/118**, synthetic host views
  for R1–R6/R8, real throwaway TLS certificates for R8, R7/B2 in retired-key
  suites. Passing a synthetic host view does not prove the real host boundary.
- Full repair-head vault run: **2068 passed / 5 failed / 2073**, 78 files,
  **zero skips**, 154.91 seconds. All five failures are in A2's independent
  PG approval file; all **2057 shipped vault cases passed**, including 78
  browser-directory cases (29 actual Chromium cases: browser 22, worker 6,
  broker-kill 1). The broker-kill scan covers both broker processes' and
  worker's complete output, tmpfs files, user crash artifacts, database dump,
  replay reply, and raw/base64/base64url/hex/UTF-16 needle controls.
- Broker mTLS 9/9, host memory 21/21, broker boundary 7/7, unsafe-role migration
  guard 10/10, PG security 15/15, PG store conformance 43/43 all passed.
- Server database integration and exact frozen-SHA rerun are pending.

## Open release evidence / design deviations

These are not disguised as newly executed exploits or fixed code findings.

| Item | Expected | What is established / what remains |
| --- | --- | --- |
| Agent/broker host boundary | Actual dedicated deployment isolates relay keys, broker shell, processes, container daemons and CDP | In-repo refusal logic is executable; the agent-side reach probe, positive control and staging cross-member forgery still need the approved staging topology. No production probe or host changes were made. Production relay refuses activation. |
| Locked memory / zero copies | Brief MSG 5D asks for locked secret pages and erasure | Owned buffers are wiped and core/swap refusals are tested. Node/V8 strings, TLS/undici buffers and registers cannot all be wiped or locked by this implementation; the runbook explicitly admits this. The brief's literal locked-memory guarantee is unfulfilled. |
| Writes to disk | Brief MSG 5E literally says broker writes nothing to disk | Broker writes metadata-only deletion/revocation ledger and, outside production, file checkpoints; dev mode may create a local KEK. Secret browser artifacts must use tmpfs. The literal no-disk wording needs a documented interpretation/exception; no claim of zero metadata disk writes is made. |
| Managed KMS / retained GCS | Real KMS/HSM and independent immutable anchor | Local HTTP fakes exercise protocols and failure handling. Real managed-KMS unwrap/rotation, IAM and locked-retention GCS are outside the no-new-infrastructure review. No real credentials or paid calls used. |
| Rotation | MSG 4 wants cheap DEK rewrap on KEK rotation | Fresh DEK per secret version is exercised. A managed KMS keeps the stable cryptoKey name across versions; old wrapped blobs require enabled old versions. No bulk rewrap maintenance operation was found in this tree; operational rotation/rewrap drill remains unverified. |
| Browser hardening | Production sandbox / per-task isolated profile | Existing local browser E2E deliberately disables the sandbox and uses single-process Chromium. It tests functional origins, process reach and masking, not the dedicated production sandbox. No recordings are enabled; screenshots are masked in memory. |

## Required brief coverage map (final results pending where stated)

| MSG 14 test | Executable evidence / limitation | MSG 2 threats |
| --- | --- | --- |
| 1 capture, no reveal/export for any role | `test/broker/catalog`, `capture`, `handlers`, real relay/broker PG integration | 1/3/7/8 |
| 2 exact fill, value-free reply, screenshots masked | `test/browser/browser`, `test/actions/fill`; independent DB-backed actions | 1/4/8 |
| 3 subdomain denied without approval | `origin.test`, `actions/fill`, independent approval-execution; A2-02 blocks PG approval request | 4 |
| 4 typo / IDNA / confusable refused with explicit origin | `origin.test`, `actions/fill`; exact scheme+host+port, case/trailing-dot normalization | 1/4 |
| 5 one-use consumption, replay, no permanent origin | `actions/fill`, `actions/operations`, PG conformance; independent approval execution | 1/5/7 |
| 6 cross-origin action / redirect | `browser/browser`, `browser/policy`, cross-origin POST/307/body-forward refusal | 2/4 |
| 7 CDP/debug/extensions/cookie export | `browser/browser`, `profile-export`, `worker`, `protocol`; production host proof remains open | 1/2/5/7 |
| 8 prompt injection, off-allowlist egress, owner alerted | `egress/egress`, `actions/api`, `broker/alerts`; `server/test/vault/relay.pg` for inbox delivery | 1/2/8 |
| 9 SSRF / private/link-local | `egress/transport`, `egress/egress`; origin literals/private names refused by default | 2 |
| 10 response filter + canary | `filter/*`, `egress/canary-decoding`, `broker/catalog` serialized-envelope sweep | 1/2/8 |
| 11 spend exact amount, consumed reuse, idempotence, UNKNOWN | `actions/spend`, `actions/operations`; spend disabled for every shipped mode, processor tests use fake only; no real Tier 1 issuer proof | 1/2/5/7 |
| 12 share use-only, revocation next operation | `actions/fill`, `store/postgres`, independent approval-execution; A2-01 aggregate leak | 3/5/7 |
| 13 kill broker mid-fill and scan logs/traces/crash artifacts | `browser/broker-kill` with local fixture site and real scratch PG; pending result | 6/8 |
| 14 stolen DB/backups without KMS | `crypto.test`, `store/postgres-security` real pg_dump restore and missing KEK; independent transplant/wrong-KMS probes | 6 |
| 15 append-only audit chain + signed external checkpoints | `audit/*`, `broker/runtime`, `store/postgres-security`; A2-01 global head leak; real GCS not exercised | 3/6/7/8 |
| 16 exposed imports blocked until rotation, no temp files | `import/no-temp-files`, `broker/handlers`, `store/postgres`, capture-page import tests | 6/8 |
| 17 restore never revives dead state | `actions/restore`, `store/postgres-security`, `broker/runtime`; real pg_dump/ledger replay | 3/5/6/7 |
| 18 audit outage / integrity mismatch fail closed | `audit/gate`, `actions/audit-and-canary`, `store/postgres-failures`, `broker/runtime` | 1/2/6/7 |

Every MSG 2 threat appears above. Threat 5 additionally has real refresh-token
rotation/reuse, passkey, step-up and session revocation checks in `owner-auth` and
PG auth-lock/conformance suites. Threat 7 includes no-reveal owner/admin checks,
NOLOGIN/no-bypass roles and the outstanding host-isolation evidence.

## Provisional verdict by area

DB permissions: PASS tested controls, OPEN aggregate disclosure A2-01.
Broker isolation: test execution underway; production host evidence NOT RUN.
Origin binding: PASS normalization tests; browser result pending, PG approval
composition FAIL A2-02. Approval gates: FAIL functional composition A2-02,
no observed secret release/bypass. Redaction: PASS 118 server unit controls,
full canary/kill and PG storage scans pending. Crypto: PASS independent envelope
and KDF controls; managed infrastructure, bulk rotation and locked-memory claim
remain unverified/deviating. **No production security PASS is issued.**
