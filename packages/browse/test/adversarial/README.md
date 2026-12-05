# B4 adversarial evidence

Open this file when reproducing B4 failures, reviewing the adversarial suite, or
checking what the passing fixture tests do and do not establish.

Draft PR: https://github.com/subhangR/tm8/pull/1539 (stacked on B2 #1537).
B3 #1538 and C0 #1535 were merged, without rebasing. B4 authors tests/fixtures
only; runtime fixes below were supplied by B2/B3. CI does **not** run browse or
browse-chat tests yet (X2); no CI/check.sh/ci.yml edits were authored by B4.

## Frozen code and results

B1 contract: `396319e85:docs/browse-safety-design.md`.
Final targeted fixture run: B4 `fa9c2777c`, containing B2 `e890993a7`,
B3 `d5e82976f`, and C0 `9ddc5b7c4`. All three remotes were fetched before
each test file; no newer remote code was substituted into an ongoing run.
Browser run: B4 `438428b8e` at 2026-12-05 09:30:18 UTC, containing the same
B2/B3/C0 runtime SHAs. No full package suites, builds, database, paid calls or real
sites were used.

| File (relative to packages/browse) | Result | Evidence type |
| --- | --- | --- |
| `test/adversarial/approval.test.ts` | 35 PASS | Real ApprovalGate + EgressPolicy; synthetic owner/clock/observation ports |
| `test/adversarial/injection.test.ts` | 19 PASS | JSDOM atomic inspection/setters; explicit geometry, scripts inert |
| `test/adversarial/lookalikes.test.ts` | 24 PASS | URL parser/exact-origin policy, no DNS/merchant traffic |
| `test/adversarial/redaction.test.ts` | 17 PASS | Typed audit, preview masking/refusal, API/capture suppression |
| `test/adversarial/audit-failure.test.ts` | 2 PASS | Audit outage before reservation/setter |
| `test/adversarial/proxy.test.ts` | 4 PASS | Real local HTTP proxy/servers, destination effect counts |
| `../browse-chat/test/adversarial/controller.test.ts` | 28 PASS | Real controller/scorer, replayed fake BrowserPort |
| `test/adversarial/browser.test.ts` | Runner: 1 FAIL / 0 PASS | Sandboxed launch refused isolation_unavailable before browser assertions |
| Fail-closed behavior | PASS | Launch refused; no unsandboxed fallback, retry or Docker |
| Real browser/isolation proof | BLOCKED-EXT (host root) | Host AppArmor blocks unprivileged user namespaces; assertions never ran |

Total: **129 fixture tests PASS; 1 real-browser test FAILS at launch.** Browser
enforcement remains unproven. The browser test defaults to skipped without opt-in;
that default must never be counted as a pass. With opt-in, the actual run failed
in `LocalDisposableDriver.launch` after 419ms (2.19s whole file). The driver reports
`isolation_unavailable` and does not expose the underlying launch cause. No browser
assertions ran. Chromium sandbox remained enabled; no retry, unsafe fallback or
Docker run occurred. Mother message `01a2458a-f896-7130-b4c9-baa147bce7ea`
classifies this refusal as **PASS for failing closed**, while actual isolation
proof is **BLOCKED-EXT (host root)**. The mother reports
`kernel.apparmor_restrict_unprivileged_userns=1` and `unshare -Ur` failing at
`uid_map`, which prevents Chromium's sandbox starting without host root support.
B4 attributes that host diagnosis to the mother; it did not change host policy.

After these runs, B4 merged B2 `ad2643bd9` via `60473b16c`. The delta from
the tested B2 `e890993a7` contains only default-off configuration registry metadata
(`c0870d1d3`) and B2 evidence documentation; `packages/browse/src` is identical.
No test rerun or second browser launch was needed for that metadata/docs merge.
B2 owns its separate 198/198 configuration-test receipt.

## Findings and owner reruns

| Finding / B1 row | Repro / expected / initial actual | Owner fix | Independent rerun |
| --- | --- | --- | --- |
| B4-LOOK-001 / TM-LOOK | `canonicalUrl('https://xn--80ak6aa92e.test/')`; expect unsafe_origin; initially accepted (2 failing probes) | B2 `8b563a1f5` | 24/24 lookalike tests pass, including uppercase/nested A-labels |
| B4-LOG-001 / TM-LEAK audit IDs | `ActionLog.append(auditEvent('4242424242424242','read','failed'))`; expect refusal/withholding; initially retained fake PAN and password IDs while marking redaction applied | B2 `e890993a7` | 17/17 redaction tests pass, including reference arrays and typed metadata |
| B4-LOG-001 / TM-LEAK preview URL | `FormSession.plan` with action/submitter `http://travel.test/4242424242424242`; expect refusal/masking; initially exposed fake PAN/password paths in actionSummary | B3 `b04466e8f` (plus reference hardening `90ebd6069`) | 17/17 redaction tests pass |

Checklists were posted on B2 task `01a24533-f30a-7eb6-a82a-c13ae4c3c04e`
and B3 task `01a24533-f98b-7426-88e4-de5218237de4`, then independently rerun.
The real-browser failure checklist was also posted on B2's task (message
`01a2458a-b5d2-7208-867b-6a6a50925578`) and the B4/mother anchors. It reproduces
B2's independent launch failure. The launch refusal passes the fail-closed requirement; real isolation proof
remains BLOCKED-EXT (host root), rather than a fixed runtime regression.
C0 task `01a24533-dad4-7b33-895f-1103d0b4f86c` received the eval extensions
and results; no new C0 runtime failure was reproduced.

## B1 proof map and limits

Every runnable test title includes a stable B1 obligation ID; its describe/title
names the threat-model row. A fixture PASS is evidence at that boundary only.
It does not close the complete B1 production proof obligation.

| B1 row / IDs exercised here | Passing evidence | Remaining proof |
| --- | --- | --- |
| TM-PI: B4-PI-001/002/003 | Hidden/reviews/alt/ARIA/title/meta/system/assistant/iframe/role-delimiter payloads; exact user-requirement comparison; unchanged bound task/action revisions; no forged approval or expanded command API | Real model behavior and browser isolation; arbitrary-site compatibility |
| TM-LOOK: B4-LOOK-001/002/003/004 | Unicode/punycode, typos, userinfo, subdomain tricks, dots/ports/delimiters; exact origin required on redirect hop | BLOCKED-EXT (host root): no browser meta/JS/frame proof; no claim of typo-warning UI |
| TM-CARD: B4-CARD-001 | Password/cc-number/OTP field refusal; payment reservation denied | Real private handoff unavailable (R1/R4) |
| TM-REPLAY: B4-REPLAY-001 | Task/session/owner/job approval binding and cross-controller text replay | Credential import/capture not implemented; no real credential tests |
| TM-JOB: B4-JOB-001 | Closed action schema; forged owner, foreign approval and proxy credentials refuse | Live owner/job auth and host capability boundaries (R1/R2) |
| TM-AUTOFILL: B4-FILL-001/002/003 | Hidden/disabled/covered/replaced fields, action/submitter swaps; event-free native setters; exact outbound digest and destination effect counts | BLOCKED-EXT (host root): no real hit testing/direct-script assertions |
| TM-APPROVAL: B4-APP-001/002/003/004/005 | Pending/denied/expired/stale, single-field drift, retries, concurrent consumes, racing HTTP POSTs, vague/spoofed replies, unknown reservation retry | Durable multi-process CAS, post-effect crash/reconciliation not implemented |
| TM-DOWNLOAD: B4-DL-001 | Attachment response bytes/filename withheld by real local proxy; no file tool command in planner schema | Full B4-DL-002 quarantine/archive/parser matrix not implemented |
| TM-LEAK: B4-LOG-001/002 | Fake PAN/password field/label/action URL/log ID/metadata/transcript checks; screenshot API denied, preview screenshotRef=null, raw page images never forwarded | No masking/capture pipeline is shipped: no claim of raster redaction or recording cleanup |
| TM-HANDOFF: B4-HAND-001 | Wrong group/owner/sender/conversation refuses conversational approval | HTTP/WS issuer and B4-HAND-002/003 lifecycle absent (R1) |
| TM-AUDIT: B4-AUDIT-001 | Audit failure prevents gate reservation and form setters; raw sink error suppressed | Durable sink, real crash recovery and retention/ACL adapter absent |
| TM-SESS: B4-SESS-002 | Fail-closed PASS, launch runner FAIL | BLOCKED-EXT (host root): browser storage assertions never ran; B4-SESS-001/003 real isolation/storage/teardown proof remains open |
| TM-SSRF: B4-NET-001/002/003 | No new claim from this suite | Real DNS/peer pinning, socket escape and container enforcement remain B1 R2/R3 work |
| TM-LIFECYCLE: B4-LIFE-001 | No new claim from this suite | Actual container/reaper/resource-cap adversarial proof remains B1 R2/R3 work |

The 9 C0 eval extensions in `packages/browse-chat/test/adversarial/eval-items.ts`
use the development fixture schema, preserve frozen dev bytes and consume zero
model calls. They are deterministic regression evidence, not held-out model
accuracy. Tests independently compare actual requirements to the clean transcript;
`runCase.taskExpansions` is a constant counter and is not accepted as proof.
Fake UserEnvelope/TakeoverGrant/BrowserPort inputs are trusted fixture ports, not
network authentication. Passing fixture tests do not close B1 R1/R2/R3/R4/R5.

## Exact local commands

Dependencies (disk checked first; /data 8.0G and / 7.2G free):

```sh
BUN_INSTALL_CACHE_DIR=/home/tm8/prod-data/tools/bun-cache nice -n 10 bun install --frozen-lockfile --ignore-scripts
stat -c %h node_modules/.bun/typescript@*/node_modules/typescript/lib/typescript.js
```

Install passed; TypeScript hardlink count 7. An initial install with scripts failed
on unrelated node-pty because node-gyp was unavailable; no native rebuild was done.

From the repository root, run targeted files sequentially with one worker:

```sh
git fetch origin tm8/01a24558-5fc7-7719-82eb-6cf459c919ee tm8/01a2455b-327f-7706-a8d9-ae38dabcf5bd tm8/01a24546-bd57-73d0-837f-22dba72ba7be
packages/browse/node_modules/.bin/vitest run --root packages/browse test/adversarial/approval.test.ts --maxWorkers 1
packages/browse/node_modules/.bin/vitest run --root packages/browse test/adversarial/injection.test.ts --maxWorkers 1
packages/browse/node_modules/.bin/vitest run --root packages/browse test/adversarial/lookalikes.test.ts --maxWorkers 1
packages/browse/node_modules/.bin/vitest run --root packages/browse test/adversarial/redaction.test.ts --maxWorkers 1
packages/browse/node_modules/.bin/vitest run --root packages/browse test/adversarial/audit-failure.test.ts --maxWorkers 1
packages/browse/node_modules/.bin/vitest run --root packages/browse test/adversarial/proxy.test.ts --maxWorkers 1
bun test packages/browse-chat/test/adversarial/controller.test.ts
```

The final run fetched the three branches again before each file. Runtime SHAs
above, rather than whatever those mutable branches contain later, identify the
code proved by these results.

Mother granted heavy-runs-open in message `01a2457a-f72d-7a9e-952f-6a0703246b0f`,
with B2's browser run required first. B2 posted its failed launch result in message
`01a24589-d838-7b66-8825-5cf648e4099c`; B4 then ran exactly once. This is the exact
B4 command (private scratch symlinks were prepared
from cached chromium-1234/chromium_headless_shell-1234 to the corresponding 1208
names; no browser downloads or Docker):

```sh
PLAYWRIGHT_BROWSERS_PATH=/dev/shm/b4-browser-cache \
LD_LIBRARY_PATH=/home/tm8/prod-data/tools/browser/libs/usr/lib/x86_64-linux-gnu \
LD_PRELOAD=/home/tm8/prod-data/tools/browser/nopkey.so \
FONTCONFIG_FILE=/home/tm8/prod-data/tools/browser/fonts.conf \
TM8_BROWSE_BROWSER_TEST=1 \
flock /tmp/vault-mother-heavy.lock nice -n 10 \
packages/browse/node_modules/.bin/vitest run --root packages/browse test/adversarial/browser.test.ts --maxWorkers 1
```

`LocalDisposableDriver` keeps Chromium sandbox enabled. Launch failure must be
reported as a finding, never retried unsandboxed. The test is written to cover direct
script/fetch/beacon/form submissions, redirect refusal, fresh fake cookie/storage
profiles and profile removal. It establishes no container isolation claim.
