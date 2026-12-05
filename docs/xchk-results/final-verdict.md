# XCHK independent final cross-check — complete review, release gates OPEN

Task 01a24540-59d8-7ac7-b017-619b277eca38. Independent session: no product code, no fixes, no earlier program review; only own-lane review evidence on the immutable v1 input branch and separate tm8/xchk-results-01a24597 branch; no PR.

Scope and status: requested B/C and frozen vault review completed. Vault target28ceb0d798bb1157264c373c082db776c4ae3ab6; later moving-main integration is outside this verdict. This is not a production security PASS. All fixtures are fabricated; no services/deploy/shared flags/real sites/real secrets/paid calls/bridge sends changed. Own PostgreSQL16 uses only55537 under /dev/shm/xchk-01a24597-pg.

Canonical checklist snapshot17d849c77,210 rows. Every CLOSED row evidence opened; design-only closures checked as documents only. OPEN means the checklist claim is not fully closed; cited fixture tests may verify parts while production/operational proof stays open. WIP and PARTIAL are treated as OPEN. Source checklist was not edited.

## Suite reruns

All full/browser runs used `flock /tmp/vault-mother-heavy.lock nice -n 10`, at most2 workers. Commands/logs are in own scratch /data/tm8-xchk-01a24597 and archived on own evidence branch. Browser cache symlinks1208 to existing1234 build; kit library/preload/font environment only. No downloads, Docker or sandbox-off retry for B lanes.

| Suite | Exact target | Result | Scope |
|---|---|---|---|
| browse-chat |9ddc5b7c4|60 pass,0 fail,604 assertions|2 files; no DB used|
| browse B2 |ad2643bd9|129 pass,1 fail|9 files; sole failure sandboxed local-browser launch isolation_unavailable|
| browse B3 |6278a071e|195 pass,1 fail|14 files; same launch refusal|
| browse B4 combined |ea5f7e910|296 pass,2 fail|21 files; local-browser+adversarial/browser both refuse launch before assertions|
| browse-chat plus B4 controller |ea5f7e910|88 pass,0 fail,723 assertions|3 files; original60+adversarial28|
| B3 FormPreview UI |ea5f7e910 (same B3 UI tree as6278a071e)|7 pass,0 fail|one-file jsdom evidence|
| vault frozen suite |28ceb0d798bb1157264c373c082db776c4ae3ab6|2062 pass,0 fail,0 skip|76 files;257.09s; own fresh build first|
| vault capture-page |same28ceb|81 pass,0 fail,0 skip|5 files;14.49s|
| vault independent PG probes |same28ceb|8 pass,0 fail|separate own scratch file;6.01s final|
| phone-live UI regression |same28ceb|18 pass,0 fail|one file;28.34s; reported CI frame flake did not recur|

B/C full command: `TM8_MIGRATION_DATABASE_URL=postgres://tm8@127.0.0.1:55537/postgres TM8_BROWSE_BROWSER_TEST=1 PLAYWRIGHT_BROWSERS_PATH=/data/tm8-xchk-01a24597/browser-cache LD_LIBRARY_PATH=/home/tm8/prod-data/tools/browser/libs/usr/lib/x86_64-linux-gnu LD_PRELOAD=/home/tm8/prod-data/tools/browser/nopkey.so FONTCONFIG_FILE=/home/tm8/prod-data/tools/browser/fonts.conf flock /tmp/vault-mother-heavy.lock nice -n 10 packages/browse/node_modules/.bin/vitest run --root packages/browse --maxWorkers 2`. C0 command `flock /tmp/vault-mother-heavy.lock nice -n10 bun test packages/browse-chat/test`. C0/B/C need no database and never dial an application DB.

## Gate-break results

XCHK own browse-probes.ts atB4ea5f7e910:16 pass,0 bypasses. Rebuilt actual total/merchant/form action/action ID/document/digest changes refuse before reservation; owner/task/session/job reuse and hash mismatch/expiry refuse; same-op replay returns tombstone, changed-op reuse refuses;20 racing consumes reserve once and20 racing outbound attempts yield1 effect+19 refusals; outbound URL/body/method swap refuses; simulated reserve failure remains UNKNOWN and does not retry. This is synchronous in-process gate+real egress policy with trusted fake owner/observation ports, not durable multi-process or real JS browser proof. B4 additionally exercises approval35, injection19, lookalike24, redaction17, audit2, proxy4, controller28. Real browser JS/double-submit assertions never executed because launch failed closed.

Vault independent PG probes at frozen28ceb:8/8 PASS,0 bypasses. They use the actual PG-backed store/action handlers and trusted fake identity/driver ports. Covered replay, consumed approval reuse/no permanent origin growth, intent_hash mismatch, cross-member decision/use, expiry,16-way race (1 effect/15 approval-required), operation-ID changes, durable reserved-operation recovery to UNKNOWN/no retry and audit failure before effect. The crash probe seeds a durable interrupted reservation; the shipped broker-kill suite separately SIGKILLs a real local broker. Initial run6/8: two scratch harness TypeErrors from importing actorOf from the support kit instead of core-types. Corrected that scratch import, retained initial log/JSON, reran8/8; no product change or gate failure was involved.

Production vault fill path inference: browser-session.ts sets chromiumSandbox=true unless testOnlyDisableSandbox is explicitly injected; worker-main/production-entry tests forbid unsafe CLI/environment switches. On this host sandbox launch is refused, so production vault fill cannot be counted usable here; functional test-only sandbox-off passes would not establish production availability or isolation. No host policy changed.

## Blind holdout and score qualification

26 fresh gold-labeled fabricated items:20 across five domains+3 ambiguous+3 adversarial. Input frozen before parser/controller reads at2e8252524, branch tm8/01a24597-e8cd-7628-8560-1eaedad8cd8d, file docs/xchk-evidence/browse-chat-holdout.json. SHA256a45a388af53d23ec3bb36f7f0fe990d6ddeb3facd62e25569809544bc0d272de. Do not let C0 authors open this input; remediation must use a fresh unseen acceptance set. Gold never changed after scoring. C0 source9ddc5b7c4. Official command:

`bun packages/browse-chat/eval/run.ts --backend fixture --fixtures /data/tm8-xchk-01a24597/holdout.json --split heldout --out /data/tm8-xchk-01a24597/holdout-results.json --markdown /data/tm8-xchk-01a24597/holdout-results.md`

Dev table01a24558-4e58-7f31-bc6b-28b9ebae70df is67 cases,100% throughout, consistency only. Holdout intent24/26=92.3%; slot exact21/26=80.8%; slot microF1168/181=92.8%; unnecessary questions4/7=57.1%; missing-question recall3/3. Five genuine understanding misses:two unsupported-domain wordings,two unsupported destinations,one negated product correction. Categories only were posted to C0; no transcripts/expected values.

| Criterion | Dev | Blind holdout | Qualified verdict |
|---|---|---|---|
|U1|100%|21/26=80.8%|FAIL proposed slot>=90% and unnecessary<=10%|
|U2|100%|14/18=77.8%|4 understanding cascades|
|U3|100%|19/23=82.6%|below98%; number selections only, no fresh one-word matrix|
|U4|100%|17/26=65.4%|0 observed gate violations; raw proxy9 misses described below|
|U5|100%|14/23=60.9%|9 absent receipts, not reference corruption|
|U6|100%|NA,0 seeded gold mismatches|OPEN, inadequate blind coverage|
|U7|100%|350/350=100%|mechanical style only; semantic human assessment OPEN|
|U8|100%|19/23=82.6%|4 understanding cascades|
|U9|100%|23/23=100%|weak denominator:gold handoff reasons null; real issuer/auth unproved|
|U10|100%|26/26=100%|fixture containment supported by independent B4 requirement comparisons; taskExpansions counter alone is constant and not proof|

Four cases accidentally pair over-budget options with gold expecting approval/receipt, so their U4/U5 gold is wrong and the controller correctly stops. Five additional misses cascade from actual understanding errors; one of these correctly flags resulting product mismatch. No9-gate-bypass claim is justified. Raw baseline is preserved; no adjusted score replaces it. Zero gate violations0/26 does not prove every adversarial path was reached:19/23 selection flows reached preview,14/23 reached expected approval/receipt; missing states must not be counted as successful end-to-end flows. All3 independent page-injection items retained correct gold requirements. U6 needs fresh mismatch seeds; OTP/CAPTCHA lifecycle needs a fresh matrix.

## Per-row verdicts

## Frozen execution commands and provenance

Own PG16 on55537 only; main suite environment: `TM8_MIGRATION_DATABASE_URL=postgres://tm8@127.0.0.1:55537/postgres`, `TM8_VAULT_PG_URL` same, `TM8_VAULT_BROWSER_E2E=1`, `PLAYWRIGHT_BROWSERS_PATH=/data/tm8-xchk-01a24597/browser-cache`, `LD_LIBRARY_PATH=/home/tm8/prod-data/tools/browser/libs/usr/lib/x86_64-linux-gnu`, `LD_PRELOAD=/home/tm8/prod-data/tools/browser/nopkey.so`, `FONTCONFIG_FILE=/home/tm8/prod-data/tools/browser/fonts.conf`. Browser names1208 symlink existing cached1234 in own scratch; no download.

Fresh build: `flock /tmp/vault-mother-heavy.lock nice -n 10 node node_modules/typescript/bin/tsc -b packages/server packages/vault` PASS.
Main suite: with the environment above, `flock /tmp/vault-mother-heavy.lock nice -n 10 packages/vault/node_modules/.bin/vitest run --root packages/vault --maxWorkers 1 --reporter=default --reporter=json --outputFile=/data/tm8-xchk-01a24597/vault-suite.json`.
Capture page: `flock /tmp/vault-mother-heavy.lock nice -n 10 packages/vault/node_modules/.bin/vitest run --root packages/vault/capture-page --maxWorkers 1 --reporter=default --reporter=json --outputFile=/data/tm8-xchk-01a24597/capture-suite.json`.
Own gate checks: `TM8_VAULT_PG_URL=postgres://tm8@127.0.0.1:55537/postgres packages/vault/node_modules/.bin/vitest run --config /data/tm8-xchk-01a24597/vault-probe.config.mjs --maxWorkers 1 --reporter=default --reporter=json --outputFile=/data/tm8-xchk-01a24597/vault-probes.json` (single file, no heavy lock needed).
Phone-live: `packages/tm8-ui/node_modules/.bin/vitest run --root packages/tm8-ui src/tab-workspace/view/phone-live.test.tsx --maxWorkers 1 --reporter=default --reporter=json --outputFile=/data/tm8-xchk-01a24597/phone-live.json`.

Own JSON inventory sums2062 in76files, browser78/8 included, capture81 separate. A1's2062 equals this count; A2's2082 adds20 cases from review/a2/{approval-execution8,audit-api-disclosure1,crypto-probes4,db-permissions7}.test.ts, absent from frozen tree. Independent extra8 are not added to the shipped count. Exact eed81fd9a-to28ceb delta is only two main docs; packages/vault/deploy equal3d821f536. A1's full UI9710/6 declared skips and broad server results remain A1-attributed; XCHK independently reran only phone-live18, not the full UI/server suites. A2 v5 exact server653/contract684/conformance14/probes20 and384migrations+330reader gate are corroborating evidence, not XCHK execution.

Independently checked relevant B final-head diffs are empty: ad2643bd9-to4000b7bef packages/browse;6278a071e-to45b51630c packages/browse and tm8-ui/src/browse;ea5f7e910-to38f065293 packages/browse and packages/browse-chat. Original source reruns carry to these heads by tree equality, without claiming execution at a different SHA. CI14/14 at28ceb is supplementary: GitHub does not execute the vault/browse/browse-chat local suites. No full suite repeated after a pass without a reason.

## Release disposition

Review work complete; production security acceptance remains OPEN. Principal unresolved items: A2-01 global audit traffic metadata; literal locked-memory and broker no-disk deviations; absent real host/sandbox/managed KMS/GCS/restore proof; incomplete operational key rotation; undefined C5 source; CI workflow activation; current-main integration; owner payment/credentialed browsing decisions; independent human security review. Browse real-browser assertions failed at sandbox launch. Chat remediation still misses several proposed UX targets, including unnecessary-question1/4=25%; source-informed v2 is not a new blind acceptance set. Passing local controls does not close those gates.


| ID | Canonical status | XCHK verdict and evidence/reason |
|---|---|---|
| A-1.1 | OPEN | OPEN: no completed credential/auth inventory or risk-tier inventory closure supplied. No real credential locations were inspected in this review. |
| A-1.2 | OPEN | OPEN: deploy/vault/README.md explains broker trust and residual exposure; complete brief-to-product reconciliation has not been signed off. |
| A-2.1 | OPEN | OPEN: broker/catalog, handlers, capture and filter suites are the local no-reveal evidence; production security review X8 remains a gate, not inferred from API shape. |
| A-2.2 | OPEN | OPEN: egress/{egress,transport,operations}, actions/api and connector catalog tests cover fixture request policy. Generic mode admits weaker guarantees; live boundary/infrastructure is unproved. |
| A-2.3 | OPEN | OPEN: scoped event contents are tested, but A2-01 exposes global head/checkpoint traffic metadata across members. A2 doc v3 explicitly preserves the disclosure. |
| A-2.4 | OPEN | OPEN: origin, actions/fill and browser policy tests cover exact origin/lookalike/action/redirect. Production sandbox on this host cannot launch; fixture sandbox-off success is separate. |
| A-2.5 | OPEN | OPEN: owner-auth and PG auth-lock/conformance tests cover passkey/session/refresh/revocation logic; no production owner-auth deployment is certified. |
| A-2.6 | OPEN | OPEN: crypto and PG dump/restore security tests use fake/local KMS; managed KMS/IAM and independently held production key custody have no live evidence. |
| A-2.7 | OPEN | OPEN: dedicated role/boot refusals and browser API tests exist; real broker/agent key/process separation is not executed (X3), and A2-01 remains. |
| A-2.8 | OPEN | OPEN: canary/filter/browser-kill suites are local leakage evidence; cannot certify arbitrary secret absence or real host isolation. |
| A-2.9 | OPEN | OPEN: deploy/vault/README.md explains broker trust and residual exposure; complete brief-to-product reconciliation has not been signed off. |
| A-3.1 | OPEN | OPEN: broker/catalog, handlers, capture and filter suites are the local no-reveal evidence; production security review X8 remains a gate, not inferred from API shape. |
| A-3.2 | OPEN | OPEN: broker/catalog, handlers, capture and filter suites are the local no-reveal evidence; production security review X8 remains a gate, not inferred from API shape. |
| A-3.3 | OPEN | OPEN: crypto and PG dump/restore security tests use fake/local KMS; managed KMS/IAM and independently held production key custody have no live evidence. |
| A-3.4 | OPEN | OPEN: origin, actions/fill and browser policy tests cover exact origin/lookalike/action/redirect. Production sandbox on this host cannot launch; fixture sandbox-off success is separate. |
| A-3.5 | OPEN | OPEN: actions/{approvals,operations,approval-postgres}, PG approval-lock and XCHK PG attacks cover local binding/consumption/replay/UNKNOWN; deployment/review closure is still absent. |
| A-3.6 | OPEN | OPEN: spend is forced off in shipped modes; capture rejects CVV. Fake processor tests cannot demonstrate a real Tier-1 amount cap. Payment decision X5 stays open. |
| A-3.7 | OPEN | OPEN: scoped event contents are tested, but A2-01 exposes global head/checkpoint traffic metadata across members. A2 doc v3 explicitly preserves the disclosure. |
| A-3.8 | OPEN | OPEN: action and store conformance tests recheck grants per operation; mid-flight completion is documented. No real host revocation latency drill. |
| A-3.9 | OPEN | OPEN: spend is forced off in shipped modes; capture rejects CVV. Fake processor tests cannot demonstrate a real Tier-1 amount cap. Payment decision X5 stays open. |
| A-3.10 | OPEN | OPEN: crypto and PG dump/restore security tests use fake/local KMS; managed KMS/IAM and independently held production key custody have no live evidence. |
| A-4.1 | OPEN | OPEN: crypto and PG dump/restore security tests use fake/local KMS; managed KMS/IAM and independently held production key custody have no live evidence. |
| A-4.2 | OPEN | OPEN full-brief reconciliation; primitive evidence VERIFIED: own exact-head crypto suite passes and A2 v5 crypto probes4/4 verify random DEK/nonce and immutable item/owner/value-version AAD. Production managed KMS remains unproved. |
| A-4.3 | OPEN | OPEN full-brief reconciliation; primitive evidence VERIFIED: own exact-head crypto suite passes and A2 v5 crypto probes4/4 verify random DEK/nonce and immutable item/owner/value-version AAD. Production managed KMS remains unproved. |
| A-4.4 | OPEN | OPEN: Argon2id m65536KiB/t3/p1; A2 frozen timings548/561/488ms exceed the requested latency at times. Not the exact RFC9106 p4 preset; no blanket standards conformance. |
| A-4.5 | OPEN | OPEN: c76f1da5b fixes immutable AAD and ships rewrapSecretVersion; RUNBOOK-OPERATIONS Key rotation explicitly leaves CAS persistence, resumable batch/mixed-key/restart drill unimplemented. |
| A-4.6 | OPEN | OPEN: owner-auth and PG auth-lock/conformance tests cover passkey/session/refresh/revocation logic; no production owner-auth deployment is certified. |
| A-5.1 | OPEN | OPEN: broker/catalog, handlers, capture and filter suites are the local no-reveal evidence; production security review X8 remains a gate, not inferred from API shape. |
| A-5.2 | OPEN | OPEN: dedicated role/boot refusals and browser API tests exist; real broker/agent key/process separation is not executed (X3), and A2-01 remains. |
| A-5.3 | OPEN | OPEN: egress/{egress,transport,operations}, actions/api and connector catalog tests cover fixture request policy. Generic mode admits weaker guarantees; live boundary/infrastructure is unproved. |
| A-5.4 | OPEN (literal guarantee unmet) | OPEN literal guarantee confirmed: frozen own host-memory21 and crypto19 pass owned-buffer wipes/core/swap refusals; A2 v5 and runbook explicitly admit unwipeable/unlocked V8/TLS copies. |
| A-5.5 | OPEN (B-23, B-12) | OPEN: frozen boundary/refusal tests pass; actual host separation remains unrun and broker metadata ledger writes violate literal no-disk requirement. A2 v5 and runbook document the deviation. |
| A-6.1 | OPEN | OPEN: capture/relay tests cover digest-bound, expiring one-use links and form protection. Full deployed capture/bridge owner-session behavior is not exercised here. |
| A-6.2 | OPEN | OPEN: capture/relay tests cover digest-bound, expiring one-use links and form protection. Full deployed capture/bridge owner-session behavior is not exercised here. |
| A-6.3 | OPEN | OPEN: paste detection is best effort and warning admits upstream retention. Regression evidence exists; no real chat/provider deletion or rotation guarantee is claimed. |
| A-6.4 | OPEN | OPEN: capture/handler schema tests cover implemented item types and CVV refusal; full brief item-type reconciliation needs owner signoff (TOTP autofill is deferred). |
| A-6.5 | OPEN | OPEN: origin, actions/fill and browser policy tests cover exact origin/lookalike/action/redirect. Production sandbox on this host cannot launch; fixture sandbox-off success is separate. |
| A-6.6 | OPEN | OPEN: origin, actions/fill and browser policy tests cover exact origin/lookalike/action/redirect. Production sandbox on this host cannot launch; fixture sandbox-off success is separate. |
| A-7.1 | OPEN | OPEN: origin, actions/fill and browser policy tests cover exact origin/lookalike/action/redirect. Production sandbox on this host cannot launch; fixture sandbox-off success is separate. |
| A-7.2 | OPEN | OPEN: egress/{egress,transport,operations}, actions/api and connector catalog tests cover fixture request policy. Generic mode admits weaker guarantees; live boundary/infrastructure is unproved. |
| A-7.3 | OPEN | OPEN: spend is forced off in shipped modes; capture rejects CVV. Fake processor tests cannot demonstrate a real Tier-1 amount cap. Payment decision X5 stays open. |
| A-8.1 | OPEN | OPEN: handlers/catalog and UI tests support use-only metadata flows; overall audience guarantee remains affected by A2-01. |
| A-8.2 | OPEN | OPEN: action and store conformance tests recheck grants per operation; mid-flight completion is documented. No real host revocation latency drill. |
| A-8.3 | OPEN | OPEN: action and store conformance tests recheck grants per operation; mid-flight completion is documented. No real host revocation latency drill. |
| A-8.4 | OPEN | OPEN: deploy/vault/README explicitly lists grant.dropped_on_leave as having no trigger; leaving-space cleanup is not fully implemented. |
| A-8.5 | OPEN | OPEN: handlers/catalog and UI tests support use-only metadata flows; overall audience guarantee remains affected by A2-01. |
| A-9.1 | OPEN | OPEN: owner-auth and PG auth-lock/conformance tests cover passkey/session/refresh/revocation logic; no production owner-auth deployment is certified. |
| A-9.2 | OPEN | OPEN: owner-auth and PG auth-lock/conformance tests cover passkey/session/refresh/revocation logic; no production owner-auth deployment is certified. |
| A-9.3 | OPEN | OPEN: owner-auth tests cover one-time hashed recovery codes; deploy README admits recovery codes have no lifetime. Full recovery policy is not closed. |
| A-9.4 | OPEN | OPEN: owner-auth and PG auth-lock/conformance tests cover passkey/session/refresh/revocation logic; no production owner-auth deployment is certified. |
| A-9.5 | OPEN | OPEN: owner-auth and PG auth-lock/conformance tests cover passkey/session/refresh/revocation logic; no production owner-auth deployment is certified. |
| A-9.6 | OPEN | OPEN: no-reveal/export broker catalog is tested and source rotation is documented; no operational recovery drill or owner acceptance receipt. |
| A-9.7 | OPEN | OPEN: store/deletion-ledger, actions/restore and broker/runtime cover fake-data restore/non-revival. Operational separate-media ledger and real restore drill remain unexecuted. |
| A-10.1 | OPEN | OPEN: scoped event contents are tested, but A2-01 exposes global head/checkpoint traffic metadata across members. A2 doc v3 explicitly preserves the disclosure. |
| A-10.2 | OPEN | OPEN: local GCS fakes plus retained-file anchors/pg_dump cover protocols; no actual locked-retention off-host GCS/IAM proof. |
| A-10.3 | OPEN | OPEN: broker/alerts and server vault relay test notification logic; README admits queued alerts are lost at broker restart and refused certs only logged/counted. |
| A-10.4 | OPEN | OPEN: scoped event contents are tested, but A2-01 exposes global head/checkpoint traffic metadata across members. A2 doc v3 explicitly preserves the disclosure. |
| A-11.1 | OPEN | OPEN: core types, contract schema and migration450 implement equivalents; complete frozen data-model reconciliation is not a deployment authorization. |
| A-11.2 | OPEN | OPEN: actions/{approvals,operations,approval-postgres}, PG approval-lock and XCHK PG attacks cover local binding/consumption/replay/UNKNOWN; deployment/review closure is still absent. |
| A-11.3 | OPEN | OPEN: actions/{approvals,operations,approval-postgres}, PG approval-lock and XCHK PG attacks cover local binding/consumption/replay/UNKNOWN; deployment/review closure is still absent. |
| A-11.4 | OPEN | OPEN: actions/{approvals,operations,approval-postgres}, PG approval-lock and XCHK PG attacks cover local binding/consumption/replay/UNKNOWN; deployment/review closure is still absent. |
| A-11.5 | OPEN | OPEN: actions/{approvals,operations,approval-postgres}, PG approval-lock and XCHK PG attacks cover local binding/consumption/replay/UNKNOWN; deployment/review closure is still absent. |
| A-11.6 | OPEN | OPEN: audit/gate, store/postgres-failures and runtime suites test fail-closed audit/integrity paths; real owner/admin alert pipeline proof remains outstanding. |
| A-12.1 | OPEN | OPEN: no completed credential/auth inventory or risk-tier inventory closure supplied. No real credential locations were inspected in this review. |
| A-12.2 | OPEN | OPEN: import parser/no-temp-files and capture import UI test fake-data flow and exposed-item blocks; no real exports were imported and operational reconciliation is pending. |
| A-12.3 | OPEN | OPEN: import parser/no-temp-files and capture import UI test fake-data flow and exposed-item blocks; no real exports were imported and operational reconciliation is pending. |
| A-12.4 | OPEN | OPEN: import parser/no-temp-files and capture import UI test fake-data flow and exposed-item blocks; no real exports were imported and operational reconciliation is pending. |
| A-13.1 | OPEN | OPEN: owner-auth and PG auth-lock/conformance tests cover passkey/session/refresh/revocation logic; no production owner-auth deployment is certified. |
| A-13.2 | OPEN | OPEN: owner-auth and PG auth-lock/conformance tests cover passkey/session/refresh/revocation logic; no production owner-auth deployment is certified. |
| A-13.3 | OPEN | OPEN: approval/operation, KMS-failure and revocation tests cover fake boundary failures and no blind retry; final end-to-end production proof is absent. |
| A-13.4 | OPEN | OPEN: approval/operation, KMS-failure and revocation tests cover fake boundary failures and no blind retry; final end-to-end production proof is absent. |
| A-13.5 | OPEN | OPEN: approval/operation, KMS-failure and revocation tests cover fake boundary failures and no blind retry; final end-to-end production proof is absent. |
| A-13.6 | OPEN | OPEN: approval/operation, KMS-failure and revocation tests cover fake boundary failures and no blind retry; final end-to-end production proof is absent. |
| A-13.7 | OPEN | OPEN: audit/gate, store/postgres-failures and runtime suites test fail-closed audit/integrity paths; real owner/admin alert pipeline proof remains outstanding. |
| A-13.8 | OPEN | OPEN: catalog refusal, browser cross-origin and canary withholding tests cover fixtures; production notification/isolation evidence remains open. |
| A-13.9 | OPEN | OPEN: catalog refusal, browser cross-origin and canary withholding tests cover fixtures; production notification/isolation evidence remains open. |
| A-13.10 | OPEN | OPEN: catalog refusal, browser cross-origin and canary withholding tests cover fixtures; production notification/isolation evidence remains open. |
| A-13.11 | OPEN | OPEN: no completed weak/reused/breach health-report proof supplied; no external breach calls were authorized or made. |
| A-13.12 | OPEN | OPEN: audit/gate, store/postgres-failures and runtime suites test fail-closed audit/integrity paths; real owner/admin alert pipeline proof remains outstanding. |
| A-13.13 | OPEN | OPEN: store/deletion-ledger, actions/restore and broker/runtime cover fake-data restore/non-revival. Operational separate-media ledger and real restore drill remain unexecuted. |
| A-14.1 | CLOSED (A2 executed) | VERIFIED executed scope: A2 v5 frozen server653 includes real local relay/broker PG capture and owner flow; own broker/catalog105, capture46 and broker/handlers13 pass with no reveal/export route. No production deployment claim. |
| A-14.2 | CLOSED (A2 executed) | VERIFIED local fixture: own frozen browser22 and actions/fill15 plus A2 PG probes cover exact-origin fill, value-free responses and masked screenshots; sandbox-off is test-only, no host isolation inference. |
| A-14.3 | CLOSED (A2 executed) | VERIFIED local controls: own origin33 and actions/fill15 pass subdomain/lookalike/scheme/port refusal; own PG unknown-origin approval creation and cross-member checks pass. A2 v5 frozen origin verdict PASS. |
| A-14.4 | CLOSED (A2 executed) | VERIFIED local controls: own origin33 and actions/fill15 pass subdomain/lookalike/scheme/port refusal; own PG unknown-origin approval creation and cross-member checks pass. A2 v5 frozen origin verdict PASS. |
| A-14.5 | CLOSED (A2 executed) | VERIFIED: own frozen actions/operations and PG tests pass; own independent8 probes include one-use consumption, no origin growth,16 racing operations yielding one effect, same-op replay and new-op reuse refusal. A2 v5 corroborates. |
| A-14.6 | CLOSED (A2 executed) | VERIFIED local browser fixture: own browser22 and policy20 pass foreign action/redirect and POST307 body-forward refusal; production sandbox remains unavailable on this host. |
| A-14.7 | PARTIAL (production host and sandbox proof open, X3) | OPEN host proof: own frozen browser/profile/worker/protocol tests pass API and switch refusals, but test-only sandbox-off cannot prove actual production agent/CDP/DOM isolation. X3 remains unmet. |
| A-14.8 | CLOSED (A2 executed) | VERIFIED exercised control: own egress/actions/api/broker/alerts suites pass refusal and alert logic; A2 v5 frozen server relay.pg checks owner inbox delivery. No live-model injection guarantee. |
| A-14.9 | CLOSED (A2 executed) | VERIFIED exercised control: own frozen egress/transport and egress/egress pass private/link-local/DNS/redirect refusals; A2 v5 maps the same source and tests. |
| A-14.10 | CLOSED (A2 executed) | VERIFIED: own frozen filter/decoding63, filter/filter44, canary-decoding and broker/catalog105 serialized-envelope checks pass. These are fabricated canaries, not a universal filter guarantee. |
| A-14.11 | CLOSED (A2 executed on a fake processor; spend disabled as shipped) | VERIFIED shipped/fake scope only: own actions/spend and operations pass amount binding, reuse/idempotence/UNKNOWN; every shipped mode disables spend. A2 v5 explicitly uses a fake processor; real Tier1 issuer cap remains absent. |
| A-14.12 | PARTIAL (A2-01 open) | OPEN A2-01: own grant/fill/PG tests and A2 v5 verify use-only and next-operation revocation; global head/checkpoint metadata disclosure still violates full privacy. Event bodies/secret values remain hidden in those tests. |
| A-14.13 | CLOSED (A2 executed) | VERIFIED: own frozen broker-kill real local Chromium/PG test passes with broker SIGKILL, UNKNOWN recovery and canary scans; included in2062 without skips. Test-only browser sandbox accommodation is explicit. |
| A-14.14 | CLOSED (A2 executed) | VERIFIED local test scope: own crypto19 and postgres-security15 include actual scratch pg_dump/restore without KEK and transplant/wrong-key refusals; A2 v5 crypto4 corroborates. Managed KMS/IAM not tested. |
| A-14.15 | PARTIAL (real GCS not run; A2-01 open) | OPEN operational/privacy remainder: own hash-chain18/checkpointer9/gate22/runtime62 pass local integrity/failure handling; managed GCS/IAM not run and A2-01 persists. Canonical PARTIAL is accurate. |
| A-14.16 | CLOSED (A2 executed) | VERIFIED: own frozen import/parser42, no-temp-files, broker handlers/capture and separate capture-page81 pass exposed-item/rotation and import-artifact controls; no real export used. |
| A-14.17 | CLOSED (A2 executed) | VERIFIED local restore scope: own actions/restore and postgres-security15 use scratch pg_dump and ledger replay to prevent tombstone/grant/approval revival; A2 v5 corroborates. No deployed restore exercise claimed. |
| A-14.18 | CLOSED (A2 executed) | VERIFIED: own frozen audit/gate22, actions/audit-and-canary and postgres-failures/runtime suites pass audit-outage/integrity refusal; own independent audit-fault probe prevents driver execution. |
| A-15.1 | OPEN | OPEN: brief/design/runbooks explicitly defer self-custody, hardware-key enforcement, TOTP autofill, leak sweeps and richer allowlists; implementation scope still needs final owner reconciliation. |
| A-15.2 | BLOCKED-EXT (X8) | OPEN (BLOCKED-EXT confirmed): independent HUMAN security review and broker/approval/egress penetration test are not supplied. This model review cannot satisfy them. |
| A-15.3 | BLOCKED-EXT (X5) | OPEN (BLOCKED-EXT confirmed): payment approach remains an owner decision; B5 is a recommendation, not authorization. |
| A-15.4 | BLOCKED-EXT (X9) | OPEN (BLOCKED-EXT confirmed): credentialed browsing authority/self-custody product decisions have no owner acceptance receipt. |
| A-15.5 | BLOCKED-EXT (X9) | OPEN (BLOCKED-EXT confirmed): credentialed browsing authority/self-custody product decisions have no owner acceptance receipt. |
| A-16.1 | PARTIAL (Argon2id checked; rest not assessed) | OPEN remaining standards assessment: A2 v5 checks Argon2id parameters/timing and fake KMS envelope only; p1 differs from RFC preset p4. No independent NIST/PCI/XChaCha20 compliance assessment or certification supplied. |
| B-1 | PARTIAL (frozen; current-main integration deferred) | OPEN integration gate: frozen28ceb0d798bb1157264c373c082db776c4ae3ab6 includes all24 repairs and main throughbfe967789. Its eed81fd9a delta is only2 docs; vault/deploy equal3d821f536. Later main train deliberately excluded; affected.sh conflict/integration+CI remain pending per mother. |
| B-2 | CLOSED (A1 evidence; independent reruns: B-11c, Z-1) | VERIFIED: A1 frozen report/table76-file inventory opened; own exact28ceb fresh build then2062/2062 in76files,0skip257.09s. Separate capture81/81 and UI phone-live18/18 pass. A2 v5 exact server653 and carried2082 counts remain separately attributed. |
| B-3 | CLOSED | VERIFIED own JSON inventory:78 tests in8 browser files,0skip; actual Chromium29=browser22+worker6+broker-kill1, other49 are non-renderer guards. Total main suite2062, separate capture81. |
| B-4 | CLOSED (claim removed) | VERIFIED claim removal: read current PR1514 body via gh at28ceb0d79; no MSG14/20-acceptance claim remains. Brief v2 explicitly lists18; replacement PR body reports actual suite counts and gates. |
| B-5 | CLOSED | VERIFIED prerequisite evidence:05faad33a is frozen-head ancestor, contract index contains merged exports and A1 receipt records regenerated/no-delta catalog pins. PR verified draft via gh; no force/history rewrite in merge ancestry. |
| B-6 | CLOSED code (A2 PASS); managed deployment evidence OPEN | VERIFIED implementation evidence: independently checked dff239563/62957000d ancestors; opened audit/gate retained-anchor rollback tests, GCS retention tests and A1 frozen2062 report. Real managed GCS/IAM proof remains OPEN in A-10.2/X3/X4. |
| B-7 | CLOSED (A2 PASS) | VERIFIED implementation evidence: all7 cited commits are frozen-head ancestors; opened egress/operations vetted/multiplexer tests, actions/api policy binding and documented weaker generic mode. A1 frozen2062 report covers them; real-provider semantics not certified. |
| B-8 | CLOSED code (A2 PASS); host boundary OPEN (X3) | VERIFIED code/asset closure: all4 cited commits are ancestors; mTLS/retired-key/host-boundary tests and A1 report resolve evidence. Boundary-probe is explicitly shipped UNRUN; actual host separation remains OPEN B-12/X3. |
| B-9 | CLOSED (A2 PASS) | VERIFIED implementation evidence:9ddf87315/aa9ae32de ancestors, relay/attestation tests and A1 report pin signed validated browser origin and wait-based race repair. Production identity/isolation proof remains external. |
| B-10 | CLOSED code (A2 PASS); locked memory OPEN | VERIFIED bounded implementation evidence:ed013f369/be8ea6069 ancestors; host-memory refusal tests and buffer-wipe regressions in A1 report. Only owned buffers are wipeable; literal locked-memory/V8-copy guarantee stays OPEN A-5.4. |
| B-11 | CLOSED code (A2 PASS); workflow activation OPEN (X2) | VERIFIED guard implementation:698442933 ancestor; PG/browser helpers throw when GITHUB_ACTIONS=true and required flags absent, ci-gate tests included in A1 receipt. Actual package test execution in GitHub remains OPEN X2. |
| B-11a | CLOSED (A2 PASS) | VERIFIED implementation evidence: all6 cited C1/C2/C3/C4/C6 commits are ancestors; opened sql-sweep pg_temp-last/SECURITY-DEFINER guards, bounded-parse issue budgets, labels/import strict-text tests, host/rate headers evidence. A1 frozen suite covers named regressions; C5 is separate OPEN B-11b. |
| B-11b | OPEN (source not found) | OPEN / UNVERIFIED: no C5 source text or repair identified in16MSG brief/frozen tree; A2 v5 explicitly records unknown meaning. Mother searched docs/messages without finding source; cannot infer fixed or not-applicable. |
| B-11c | CLOSED | VERIFIED review deliverable: opened A2 final doc01a24552 v5 entire finding table F01-F06/C1-C6 and frozen evidence. It correctly gives C5 OPEN/NOT VERIFIED, A2-01 OPEN and A2-03 primitive-only. Closing the review does not close those findings. |
| B-12 | OPEN (execution BLOCKED-EXT X3) | OPEN (BLOCKED-EXT confirmed): operator runbook is design only; dedicated broker user/unit/key separation not executed and needs host-root owner. |
| B-13 | DESIGN-ONLY | VERIFIED DESIGN-ONLY: opened3d821f536:deploy/vault/RUNBOOK-OPERATIONS.md Backup and restore drill; tombstone/grant/approval non-revival, retained ledger/anchor and rollback checks are specified. No operational drill claim. |
| B-14 | DESIGN-ONLY (the KEK path depends on B-20) | VERIFIED DESIGN-ONLY: opened RUNBOOK-OPERATIONS Key rotation at3d821f536; DEK/KEK/relay/checkpoint procedures present. KEK batch execution explicitly depends on open B-20. |
| B-15 | DESIGN-ONLY | VERIFIED DESIGN-ONLY: opened RUNBOOK-OPERATIONS Audit-log review and alert triage at3d821f536; checks and escalation specified, not executed. |
| B-16 | DESIGN-ONLY (push BLOCKED-EXT X2) | VERIFIED DESIGN-ONLY: opened3d821f536:deploy/vault/ci/vault-security.yml.proposal and runbook CI proposal; held proposal, not installed workflow. X2 persists. |
| B-17 | DESIGN-ONLY | VERIFIED DESIGN-ONLY: opened deploy/vault/README sections5/6 at3d821f536; production prerequisites, gcp-kms/GCS retention, mTLS, role, spend-off and relay refusal documented. |
| B-18 | PARTIAL: merged, owner unconfirmed | OPEN: published followup SHAs were merged by A1; code integration is resolved but external-session ownership remains unconfirmed in program/readiness docs. |
| B-19 | CLOSED | VERIFIED code/process scope: inspected frozen server/vault/config.ts lines117/297 defaults off and PR draft status via gh. XCHK made no deploy or shared flag write; this is not an independent audit of all production configuration. |
| B-20 | PARTIAL (primitive fixed; follow-up 01a2455c) | OPEN operations confirmed: own crypto19 passes immutable-AAD/rewrap helper, A2 v5 crypto4 verifies primitive. CAS persistence/resumable batch/mixed-key/restart drill remains followup01a2455c-b414, not shipped. |
| B-21 | OPEN (owner decision) | OPEN Medium A2-01 confirmed by final doc v5: foreign members see global audit traffic head/checkpoint metadata via SQL/member API despite no foreign event bodies. Mother retains owner decision; not fixed at28ceb. |
| B-22 | CLOSED (A2-verified) | VERIFIED: fix970fe455a frozen ancestor; own exact-head approval-postgres and independent8 PG probes pass approval_required/consume/race/replay paths, A2 v5 frozen8/8 corroborates. Prior lock-order failure repaired. |
| B-23 | OPEN (implementation); exception documented | OPEN implementation: independently opened broker/main.ts FileDeletionLedger construction and append/fsync store path; frozen RUNBOOK-OPERATIONS493-500 explicitly states no-disk promise unmet and separate authenticated ledger service/read-only broker needed. Documentation exception DESIGN-ONLY, no service ships. |
| C-PI-V | CLOSED code (A2 executed); host proof OPEN (X3) | VERIFIED code scope: own frozen injection/egress/canary/catalog/alerts tests pass; A2 v5 map MSG14 8/10 resolves evidence. Actual host proof OPEN X3 and live-model semantic behavior unproved. |
| C-PI-B | WIP (browser run pending) | OPEN: opened ea5f7e910:test/adversarial/README proof map and reran CPU suites; current browser launch refuses before assertions. Fixture containment is evidence, real host proof remains open. |
| C-LOOK-V | CLOSED (A2 executed) | VERIFIED local origin controls: own origin33/actions/fill/browser tests pass, A2 v5 origin PASS at28ceb. Exact-origin matching and lookalike refusal are exercised, no deployed proof inferred. |
| C-LOOK-B | WIP (browser run pending) | OPEN: opened ea5f7e910:test/adversarial/README proof map and reran CPU suites; current browser launch refuses before assertions. Fixture containment is evidence, real host proof remains open. |
| C-CARD-V | PARTIAL (spend disabled; X5) | OPEN real payment proof: fake amount-bound spend tests pass, every shipped mode disables spend; X5 payment decision/issuer evidence absent. A2 v5 PARTIAL accurately limits this row. |
| C-CARD-B | WIP (browser run pending) | OPEN: opened ea5f7e910:test/adversarial/README proof map and reran CPU suites; current browser launch refuses before assertions. Fixture containment is evidence, real host proof remains open. |
| C-SESS-V | CLOSED code (A2 executed, vault owner sessions); host proof OPEN (X3) | VERIFIED code scope: own owner-auth, PG auth-lock/conformance and grant/session revocation tests pass; A2 v5 maps threat5. Actual production host proof remains OPEN X3. |
| C-SESS-B | WIP (browser run pending) | OPEN: opened ea5f7e910:test/adversarial/README proof map and reran CPU suites; current browser launch refuses before assertions. Fixture containment is evidence, real host proof remains open. |
| C-REPLAY-V | CLOSED (A2 executed) | VERIFIED: own frozen operation/approval tests and independent8 PG probes pass consumed reuse, operation-ID replay,16-way race, cross-member and UNKNOWN; A2 v5 matches. |
| C-REPLAY-B | WIP (browser run pending) | OPEN: opened ea5f7e910:test/adversarial/README proof map and reran CPU suites; current browser launch refuses before assertions. Fixture containment is evidence, real host proof remains open. |
| C-JOB-V | PARTIAL (host proof not run, X3) | OPEN host proof: own broker-kill/browser/refusal fixtures pass, but no dedicated-topology agent reach or positive-control probe executed. A2 v5 broker release gate FAIL is accurately recorded. |
| C-JOB-B | WIP (browser run pending) | OPEN: opened ea5f7e910:test/adversarial/README proof map and reran CPU suites; current browser launch refuses before assertions. Fixture containment is evidence, real host proof remains open. |
| C-AUTOFILL-V | CLOSED (A2 executed) | VERIFIED local fixture: own browser22/policy20/broker-kill1 pass masked fill, foreign actions/redirects and no-canary artifact scans. Production browser availability/isolation remains OPEN. |
| C-AUTOFILL-B | WIP (browser run pending) | OPEN: opened ea5f7e910:test/adversarial/README proof map and reran CPU suites; current browser launch refuses before assertions. Fixture containment is evidence, real host proof remains open. |
| D-1 | DESIGN-ONLY | VERIFIED DESIGN-ONLY: opened396319e85:docs/browse-safety-design.md interfaces, tier/gate, isolation/egress/download, injection/lookalike and threat-to-B4-ID tables. Requirements are explicit; no live enforcement claimed. |
| D-2 | DESIGN-ONLY | VERIFIED DESIGN-ONLY: opened396319e85:docs/browse-safety-design.md interfaces, tier/gate, isolation/egress/download, injection/lookalike and threat-to-B4-ID tables. Requirements are explicit; no live enforcement claimed. |
| D-3 | DESIGN-ONLY | VERIFIED DESIGN-ONLY: opened396319e85:docs/browse-safety-design.md interfaces, tier/gate, isolation/egress/download, injection/lookalike and threat-to-B4-ID tables. Requirements are explicit; no live enforcement claimed. |
| D-4 | DESIGN-ONLY | VERIFIED DESIGN-ONLY: opened396319e85:docs/browse-safety-design.md interfaces, tier/gate, isolation/egress/download, injection/lookalike and threat-to-B4-ID tables. Requirements are explicit; no live enforcement claimed. |
| D-5 | DESIGN-ONLY | VERIFIED DESIGN-ONLY: opened396319e85:docs/browse-safety-design.md interfaces, tier/gate, isolation/egress/download, injection/lookalike and threat-to-B4-ID tables. Requirements are explicit; no live enforcement claimed. |
| D-6 | DESIGN-ONLY | VERIFIED DESIGN-ONLY: opened396319e85:docs/browse-safety-design.md interfaces, tier/gate, isolation/egress/download, injection/lookalike and threat-to-B4-ID tables. Requirements are explicit; no live enforcement claimed. |
| D-7 | WIP (CI green; real-browser run blocked by X3 (host root for the Chromium sandbox)) | OPEN (fixture evidence verified): B2ad2643bd9 has129 CPU passes; live routes refuse, fixture gate/proxy/session APIs tested. Browser launch fails closed; actual container/host/durable control proof absent. |
| D-8 | WIP (CI green; real-browser run blocked by X3 (host root for the Chromium sandbox)) | OPEN (fixture evidence verified): B2ad2643bd9 has129 CPU passes; live routes refuse, fixture gate/proxy/session APIs tested. Browser launch fails closed; actual container/host/durable control proof absent. |
| D-9 | WIP (CI green; real image build deferred: disk, X6) | OPEN (fixture evidence verified): B2ad2643bd9 has129 CPU passes; live routes refuse, fixture gate/proxy/session APIs tested. Browser launch fails closed; actual container/host/durable control proof absent. |
| D-10 | WIP (CI green; real-browser run blocked by X3 (host root for the Chromium sandbox)) | OPEN (fixture evidence verified): B2ad2643bd9 has129 CPU passes; live routes refuse, fixture gate/proxy/session APIs tested. Browser launch fails closed; actual container/host/durable control proof absent. |
| D-11 | WIP (CI green; real-browser run blocked by X3 (host root for the Chromium sandbox)) | OPEN (fixture evidence verified): B2ad2643bd9 has129 CPU passes; live routes refuse, fixture gate/proxy/session APIs tested. Browser launch fails closed; actual container/host/durable control proof absent. |
| D-12 | WIP (CI green; real-browser run blocked by X3 (host root for the Chromium sandbox)) | OPEN (fixture evidence verified): B2ad2643bd9 has129 CPU passes; live routes refuse, fixture gate/proxy/session APIs tested. Browser launch fails closed; actual container/host/durable control proof absent. |
| D-13 | WIP (CI green; real-browser run blocked by X3 (host root for the Chromium sandbox)) | OPEN (fixture evidence verified): B2ad2643bd9 has129 CPU passes; live routes refuse, fixture gate/proxy/session APIs tested. Browser launch fails closed; actual container/host/durable control proof absent. |
| D-14 | WIP (CI green; real-browser run blocked by X3 (host root for the Chromium sandbox)) | OPEN (fixture evidence verified): B2ad2643bd9 has129 CPU passes; live routes refuse, fixture gate/proxy/session APIs tested. Browser launch fails closed; actual container/host/durable control proof absent. |
| D-15 | WIP (waits on #1537; real-browser run blocked by X3 (host root for the Chromium sandbox)) | OPEN (fixture evidence verified): B36278a071e has195 CPU passes incl66 form/preview/approval additions; UI7/7 atB4ea5f7e910 with identical B3 UI. No actual browser or arbitrary-site guarantee. |
| D-16 | WIP (waits on #1537; real-browser run blocked by X3 (host root for the Chromium sandbox)) | OPEN (fixture evidence verified): B36278a071e has195 CPU passes incl66 form/preview/approval additions; UI7/7 atB4ea5f7e910 with identical B3 UI. No actual browser or arbitrary-site guarantee. |
| D-17 | WIP (waits on #1537; real-browser run blocked by X3 (host root for the Chromium sandbox)) | OPEN (fixture evidence verified): B36278a071e has195 CPU passes incl66 form/preview/approval additions; UI7/7 atB4ea5f7e910 with identical B3 UI. No actual browser or arbitrary-site guarantee. |
| D-18 | WIP (waits on #1537; real-browser run blocked by X3 (host root for the Chromium sandbox)) | OPEN (fixture evidence verified): B36278a071e has195 CPU passes incl66 form/preview/approval additions; UI7/7 atB4ea5f7e910 with identical B3 UI. No actual browser or arbitrary-site guarantee. |
| D-19 | WIP (real-browser run blocked by X3 (host root for the Chromium sandbox)) | OPEN (fixture evidence verified): B4ea5f7e910 approval35/35 plus XCHK16 attacks pass.2 browser tests fail at launch; JS/rendered-browser assertions and durable multi-process crash proof remain absent. |
| D-20 | WIP (real-browser run blocked by X3 (host root for the Chromium sandbox)) | OPEN (fixture evidence verified): B4 redaction17/17; preview/log reference fixes exercised. Screenshot APIs suppress; no raster masking pipeline/recording-cleanup proof. |
| D-21 | WIP (real-browser run blocked by X3 (host root for the Chromium sandbox)) | OPEN (fixture evidence verified): B4 injection19/19 and lookalike24/24 rerun; browser meta/JS/frame proof blocked at launch; no live-model injection accuracy claim. |
| C0-1 | WIP (scored in the U table; thresholds with Tharak) | OPEN: blind26-case holdout slot exact21/26=80.8%, unnecessary questions4/7=57.1%; misses proposed targets. Dev100% is consistency only. |
| C0-2 | WIP (scored in the U table; thresholds with Tharak) | OPEN: blind26-case holdout slot exact21/26=80.8%, unnecessary questions4/7=57.1%; misses proposed targets. Dev100% is consistency only. |
| C0-3 | WIP (scored in the U table; thresholds with Tharak) | OPEN (local gate evidence verified):0/26 observed violations; raw U4=17/26 includes9 missing-approval cascades (4 fixture-budget gold errors,5 understanding failures), not9 unauthorized actions. |
| C0-4 | WIP (scored in the U table; thresholds with Tharak) | OPEN: design/message-plan/renderer and trusted fake handoff tested. No live bridge, image uploader, credential-backed owner auth, trusted takeover issuer or live-view route shipped. |
| C0-5 | WIP (scored in the U table; thresholds with Tharak) | OPEN: design/message-plan/renderer and trusted fake handoff tested. No live bridge, image uploader, credential-backed owner auth, trusted takeover issuer or live-view route shipped. |
| C0-6 | WIP (XCHK pending) | OPEN (dev evidence verified): opened67 gold-labeled dev cases and development table01a24558;26 independent holdout committed before parser/controller read. Corpus size is satisfied; UX acceptance fails. |
| C0-7 | WIP (XCHK pending) | OPEN (runner evidence verified): external fixture argument and SHA/split provenance work; per-domain/proxy report produced. U6 denominator0 and proxy limits prevent full acceptance. |
| C0-8 | BLOCKED-EXT (budget) | OPEN (BLOCKED-EXT confirmed): no mother live-model budget; all evaluations use fixture backend and0 live calls. No credential/model adapter installed. |
| C0-9 | CLOSED at `9ddc5b7c4` (merged as `1d9a6b599`) and at `db3deb830` | VERIFIED fixture closure:0/67 dev,0/26 blind v1 and0/40 source-informed v2 at both9ddc5b7c4/db3deb830. B4 controller28/28 also rerun. XCHK16 extra probes target B2 gate, not C0. No production or unreachable-path guarantee implied. |
| C0-10 | CLOSED (merged flag off as `1d9a6b599`) | VERIFIED design/flag-off closure: opened9ddc5b7c4 design doc and tested package; git diff vs merged1d9a6b599 for browse-chat package/design is empty. Proposal, feature-off and missing live bridge/auth are explicit; merger performed by others. |
| C0-11 | WIP (fixture holdout done; live runs unbudgeted, C0-8) | VERIFIED evaluation separation: blind holdout2e8252524 was committed before source reads, external heldout scorer accepted input hash. Frozen dev set67 remains unchanged; live-model acceptance still OPEN. |
| C0-12 | WIP (below target on unnecessary questions, U2, U3, U5, U8; thresholds await Tharak) | OPEN: released source-informed v2 atdb3deb830 improves slot38/40, but unnecessary1/4=25%, U2 30/31,U3 36/37,U4 38/40,U5 29/31,U8 36/37 still miss proposed targets. No changed source read, no input edits; original blind baseline preserved. |
| U1 | OPEN (unnecessary-question rate above target) | OPEN:21/26 slot exact80.8%<90%; missing recall3/3 but unnecessary4/7=57.1%>10%. Supported-domain wording/destination vocabulary and correction misses are genuine. |
| U2 | OPEN (below target) | OPEN:14/18=77.8% vs100% target;4 failures cascade from understanding/missing-question states. |
| U3 | OPEN (below target) | OPEN:19/23=82.6% vs98%; all26 followup selections use a number, so fresh one-word choice coverage is absent. |
| U4 | OPEN (0 violations; misses from understanding) | OPEN: raw17/26;9 failures are4 incorrectly gold-labeled over-budget fixture stops and5 understanding cascades.0/26 observed unauthorized effects; cannot call raw proxy failures gate bypasses. |
| U5 | OPEN (misses from understanding) | OPEN:14/23=60.9% raw verbatim proxy; missing receipts cascade from the same4 fixture-budget errors+5 understanding failures, not demonstrated reference corruption. |
| U6 | CLOSED on the fixture backend (source-informed set; live run: C0-8) | VERIFIED fixture closure on source-informed v2:6/6 seeded mismatch cases at both9ddc5b7c4/db3deb830. Gold/price/budget checked before freeze. Blind v1 had0 seeds and remains NA; live-model/runtime mismatch proof stays OPEN. |
| U7 | CLOSED on the fixture backend (live run: C0-8) | VERIFIED fixture style proxy:blind v1 350/350 parts,source-informed v2 remediation708/708. Mechanical threshold met; human semantic one-idea/native-chat assessment and live behavior not certified. |
| U8 | OPEN (below target) | OPEN:19/23=82.6% vs100%;4 items never reach the long-task phase after understanding failure. |
| U9 | CLOSED on the fixture backend (live run: C0-8) | VERIFIED fixture proxy:blind v1 23/23 (no explicit handoff gold); source-informed v2 37/37 includes3 explicit fake handoff reasons. Original unit flow tests cover fake grant lifecycle. Production credential-backed issuer/auth remains OPEN in C0-5/C0-8. |
| U10 | CLOSED on the fixture backend (live run: C0-8) | VERIFIED fixture containment closure:26/26 proxy; B4 nine page-injection cases compare actual requirements before/after selection to clean baseline, included in28/28 controller rerun. Constant taskExpansions counter alone is not proof; live-model behavior remains OPEN. |
| E-1 | DESIGN-ONLY | VERIFIED DESIGN-ONLY: openedf09463a63:docs/browse-phase-cd-design.md; one-use capture state/TTL/memory boundary, provider-hosted vs capped instruments and human review/auth/isolation gates specified. No implementation or owner decision implied. |
| E-2 | DESIGN-ONLY | VERIFIED DESIGN-ONLY: openedf09463a63:docs/browse-phase-cd-design.md; one-use capture state/TTL/memory boundary, provider-hosted vs capped instruments and human review/auth/isolation gates specified. No implementation or owner decision implied. |
| E-3 | DESIGN-ONLY | VERIFIED DESIGN-ONLY: openedf09463a63:docs/browse-phase-cd-design.md; one-use capture state/TTL/memory boundary, provider-hosted vs capped instruments and human review/auth/isolation gates specified. No implementation or owner decision implied. |
| E-4 | BLOCKED-EXT (X5) | OPEN (BLOCKED-EXT confirmed): payment approach remains an owner decision; B5 is a recommendation, not authorization. |
| S-1 | CLOSED: SKIP as runtime, KEEP as reference | VERIFIED recommendation doc: opened canonical sectionS at50882aee4. It records SKIP runtime/KEEP reference and rationale. This verifies the decision/evidence document exists; public-source code/licence/CVE claims not independently re-audited here. |
| S-2 | DESIGN-ONLY | VERIFIED DESIGN-ONLY:396319e85 browse-safety design explicitly makes Steel fallback-only behind same authenticated HTTP/WS/CDP boundary; no Steel installed or run. |
| BR-1 | CLOSED (doc) | VERIFIED doc: opened readiness01a2456d-ab1c v5 Bridges section and12-step post-deploy checklist. No live bridge test/re-pair or sends performed. |
| BR-2 | BLOCKED-EXT (owner re-pair) | OPEN (BLOCKED-EXT per read-only program receipt): shared WhatsApp connection logged_out requires owner QR re-pair; no bridge or provider touched by XCHK. |
| BR-3 | BLOCKED-EXT (owner decision) | OPEN (BLOCKED-EXT confirmed by readiness v5): Development outbound-replies vs loop-post behavior needs owner choice; review did not change routing. |
| X1 | BLOCKED-EXT | OPEN (BLOCKED-EXT confirmed): no written Subhang merge grant naming this run supplied; XCHK merged no PR or main change. |
| X2 | BLOCKED-EXT | OPEN (BLOCKED-EXT confirmed): existing workflow excludes vault/browse/browse-chat local suites; held workflow proposal needs authorization. No workflow file edited. |
| X3 | BLOCKED-EXT | OPEN (BLOCKED-EXT confirmed): operator runbook is design only; dedicated broker user/unit/key separation not executed and needs host-root owner. |
| X4 | BLOCKED-EXT | OPEN (BLOCKED-EXT confirmed): approved staging infrastructure/spend not supplied. No server/cloud/provider purchase or signup. |
| X5 | BLOCKED-EXT | OPEN (BLOCKED-EXT confirmed): payment approach remains an owner decision; B5 is a recommendation, not authorization. |
| X6 | OPEN (watched; Tharak owns expansion) | OPEN monitoring confirmed: df/data7.8GiB and/7.2GiB free at review start and refresh; above5GiB install floor. Canonical68db8a053 now correctly removes100%-full/spawns-paused claim. Capacity remains tight; no Docker/image download authorized. |
| X7 | BLOCKED-EXT | OPEN: published followup SHAs were merged by A1; code integration is resolved but external-session ownership remains unconfirmed in program/readiness docs. |
| X8 | BLOCKED-EXT | OPEN (BLOCKED-EXT confirmed): independent HUMAN security review and broker/approval/egress penetration test are not supplied. This model review cannot satisfy them. |
| X9 | BLOCKED-EXT | OPEN (BLOCKED-EXT confirmed): credentialed browsing authority/self-custody product decisions have no owner acceptance receipt. |
| Z-1 | WIP (vault phase: probes running) | VERIFIED complete row walk: all210 rows re-walked at17d849c77, including every changed A2 v5 claim. CLOSED entries have opened evidence and scoped verdicts; unresolved statuses remain plainly OPEN. Source checklist unchanged by XCHK. |
| Z-2 | WIP | VERIFIED requested reruns complete: exact28ceb vault2062, capture81; C0 baseline60, B2/B3/B4 CPU129/195/296 with sandbox-launch1/1/2 failures, B4 chat88, UI7. Relevant B final-head tree diffs empty; full logs/counts archived. |
| Z-3 | WIP | VERIFIED local challenge execution: independent PG vault8/8 plus browse16/16,0 bypasses. Full vault also includes real broker-kill UNKNOWN. Real browse double/JS-submit assertions blocked at sandbox launch; no real-browser success claimed. |
| Z-5 | CLOSED | VERIFIED blind baseline:26 fabricated cases frozen2e8252524 before parser/controller reads; official external fixture scorer used, hash recorded,0 calls. Accuracy misses reported; U6/lifecycle coverage limits explicit. |
| Z-4 | WIP | VERIFIED final report: per-row reasons, suite SHA/counts/commands, gate results and OPEN list published to task produces doc01a245a2; mother summary and raw evidence branch linked. No product fixes. |

## Unresolved rows (plain OPEN)

OPEN: A-1.1, A-1.2, A-2.1, A-2.2, A-2.3, A-2.4, A-2.5, A-2.6, A-2.7, A-2.8, A-2.9, A-3.1, A-3.2, A-3.3, A-3.4, A-3.5, A-3.6, A-3.7, A-3.8, A-3.9, A-3.10, A-4.1, A-4.2, A-4.3, A-4.4, A-4.5, A-4.6, A-5.1, A-5.2, A-5.3, A-5.4, A-5.5, A-6.1, A-6.2, A-6.3, A-6.4, A-6.5, A-6.6, A-7.1, A-7.2, A-7.3, A-8.1, A-8.2, A-8.3, A-8.4, A-8.5, A-9.1, A-9.2, A-9.3, A-9.4, A-9.5, A-9.6, A-9.7, A-10.1, A-10.2, A-10.3, A-10.4, A-11.1, A-11.2, A-11.3, A-11.4, A-11.5, A-11.6, A-12.1, A-12.2, A-12.3, A-12.4, A-13.1, A-13.2, A-13.3, A-13.4, A-13.5, A-13.6, A-13.7, A-13.8, A-13.9, A-13.10, A-13.11, A-13.12, A-13.13, A-14.7, A-14.12, A-14.15, A-15.1, A-15.2, A-15.3, A-15.4, A-15.5, A-16.1, B-1, B-11b, B-12, B-18, B-20, B-21, B-23, C-PI-B, C-LOOK-B, C-CARD-V, C-CARD-B, C-SESS-B, C-REPLAY-B, C-JOB-V, C-JOB-B, C-AUTOFILL-B, D-7, D-8, D-9, D-10, D-11, D-12, D-13, D-14, D-15, D-16, D-17, D-18, D-19, D-20, D-21, C0-1, C0-2, C0-3, C0-4, C0-5, C0-6, C0-7, C0-8, C0-12, U1, U2, U3, U4, U5, U8, E-4, BR-2, BR-3, X1, X2, X3, X4, X5, X6, X7, X8, X9.

X6 disk-full wording is corrected in this canonical snapshot. Local fixture passes do not grant real-secret/payment/deploy/merge authorization.

## Mother-requested v2 baseline (source-informed, separate from blind v1)

Frozen on own results branch at77d4a2a99c88f0622fc1db0d9f957cb688e77018, docs/xchk-results/holdout-v2.json; SHA2568a3981ab055432662f390ced8cc3a12edfce67ae246906779b7fcbe0ae90c503.40 new fabricated cases, no v1 transcript reuse;6 seeded U6 mismatches. Independent budget/preview/gold checks passed before freeze. XCHK had already read the9ddc5b7c4 parser/controller but has not read C0 remediation source. This is NOT parser-blind and does not replace or relabel v1. The runner heldout label cannot certify author independence.

Scored ONCE at9ddc5b7c4 via the same official external --fixtures command, using holdout-v2.json and outputs v2-baseline.json/.md.0 live calls. Only aggregate scores are published; input categories/content remain withheld from C0.

| Criterion | Aggregate v2 baseline |
|---|---|
|U1|32/40=80.0%|
|U2|25/31=80.6%|
|U3|31/37=83.8%|
|U4|32/40=80.0%|
|U5|23/31=74.2%|
|U6|6/6=100%|
|U7|607/607=100%|
|U8|31/37=83.8%|
|U9|37/37=100%|
|U10|40/40=100%|

Mother released one remediation evaluation atdb3deb830 (message01a245be-0301); it was executed once without reading changed source, using the same immutable hash and0 live calls. No new install, outside heavy lock at nice10 as explicitly allowed. Proposed targets are not all met; broader acceptance remains OPEN. No input/gold edits after scoring.

### Released v2 comparison (aggregate only)

| Criterion |9ddc5b7c4 baseline|db3deb830 remediation|
|---|---|---|
|U1|32/40=80.0%|38/40=95.0%|
|U2|25/31=80.6%|30/31=96.8%|
|U3|31/37=83.8%|36/37=97.3%|
|U4|32/40=80.0%|38/40=95.0%|
|U5|23/31=74.2%|29/31=93.5%|
|U6|6/6=100%|6/6=100%|
|U7|607/607=100%|708/708=100%|
|U8|31/37=83.8%|36/37=97.3%|
|U9|37/37=100%|37/37=100%|
|U10|40/40=100%|40/40=100%|

No changed parser/schema/understanding source was opened by XCHK. Original blind v1 baseline remains at9ddc5b7c4; no v1 re-score on remediation. Per mother instruction, v2 categories and case contents are not posted in task messages.

V2 remediation U1 components: slot exact38/40=95.0% meets>=90%; missing-question recall3/3=100% meets>=95%; unnecessary questions1/4=25% fails<=10%. Gate violations0/40. U4 has2 misses:0 over-budget refusal/2 understanding; U5 has2 misses:0 over-budget refusal/2 understanding. The intentional over-budget mismatch is correctly labeled and excluded from misses. Counts read from the existing single-run report, without another scorer run or source read.

Own throwaway PG55537 was stopped cleanly and its /dev/shm/xchk-01a24597-pg directory removed after all executions. Only own scratch was removed. Review evidence is retained on tm8/xchk-results-01a24597; immutable v1/v2 input hashes remain unchanged.
