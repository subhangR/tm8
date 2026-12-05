# Independent WhatsApp browser and seat-agent review

Latest code review: local frozen `941478555018d6a652b29a54e6fa0aea5a68da8a`; cleanup finding resolved, no new blocking code defect established in reviewed scope. Real-CDP/staging proof remains absent. See final follow-up below; earlier unresolved transport/cleanup notes describe earlier SHAs.

Seat/privacy review: `4f8c2e28aa47879ca6b499385d64f5d9ad0045d0`. Reminders review: `520e8f35e2606341b998630f1577da5155992996` (#1548), separately; it is not an ancestor of the seat head. No implementation was modified.

## Verdict and evidence limits

The reviewed seat fixture wiring passes the checks below. The earlier initial-request filtering, terminal controller reference retention, and payment-handoff cancellation findings are fixed at the seat SHA. No additional blocking defect was established in the reviewed changes. This is a fixture verdict, not launch approval or a general browser readiness verdict.

The connected integration test runs a real local HTTP fixture and guarded proxy with production seat browser and bridge adapters. Its Page, ask persistence, approval verifier and notification sink are doubles. The free commit uses the guarded fixture transport; it does not prove a browser clicked a form. No Chromium process, real WhatsApp delivery, database-backed end-to-end token lifecycle, authenticated private capture, real airline, account, booking or payment was exercised. The host sandbox refusal remains a failed launch attempt, not successful browser evidence.

General runtime work is outside these exact SHAs. A later frozen general SHA and an actual real non-airline staging browser run are required before a general READY FOR REVIEW verdict. Live isolation, authenticated owner-only private capture, reviewed site adapters and explicit activation remain gates.

## Checks run

- Controller suite: 36 passed, including exact zero/paid totals, stale review refusal, owner/task/browser/reason callback binding, paid canonical-token consumption, no automatic payment, uncertain outcomes and disabled gates.
- Independent controller regression suite: 4 passed. Initial synthetic private input never reaches inspection; successful terminal cleanup exposes no request; payment handoff cancellation stays unknown; cancellation interrupts delayed inspection before selection. Tests are under `packages/browse-chat/test/independent-seat/controller.test.ts`.
- Server suites: 57 passed across private-input guards, dynamic browser admission, seat bridge adapter and connected HTTP fixture. These cover trusted dynamic session bindings, duplicate admission, revoked authorization, private DM/evidence capabilities and the connected exact-receipt happy path.
- Reminders at isolated exact SHA: all 230 existing WhatsApp bridge tests passed. Separate TypeScript check result is recorded in the review receipt.

Source review confirms runtime inbound applies the private guard before persistence and browser admission only follows a stored person message, excluding commands, ask replies, hidden input and duplicates (`packages/server/src/bridges/runtime/routes.ts:300,386`). Outbound runtime frames pass the private guard (`runtime/hub.ts:377`). Private recognition is best effort: these tests do not establish universal detection or erase provider copies. One-time chat capture is disabled; private capture availability is an injected trusted capability.

The concrete provider requires remote-CDP runtime and matching owner/task/session scope before composing the flow (`seat-conversation-provider.ts:31`). Authorization and feature flags are rechecked by the bridge capability. The fixture executor re-reads the exact review, consumes the canonical verifier binding and burns the attempt before dispatch. Evidence uses an injected checked publisher; no real screenshot authorization or delivery was exercised here. Restart/revocation unit coverage cannot establish live remote-lease isolation across a server restart.

## Earlier findings resolved

Initial filtering now precedes parsing, supplied known values are checked, and terminal cleanup clears request/booking/pending-field references (`packages/browse-chat/src/seat-change.ts:71,96,285`). This clears reachable controller references; it is not secure erasure of JavaScript memory. Payment handoff marks possible effect before private delivery (`seat-change.ts:231`), so cancellation correctly warns to check the booking and preserves unknown outcome.

## Reminders scope

Reviewed #1548 by `git show` and tested a separate `git archive` of `520e8f35e`, with existing dependencies linked in. It adds proactive-follow-up briefing text, server command ownership/reference information and a per-name migration marker. New main chats and sessions mark the current briefing; legacy live names receive an update without token rotation. Tests cover both briefing forms and once-per-marker successful migration. The marker follows successful posting, so a crash between posting and marking can repeat a briefing; exactly-once delivery is not established. No reminders implementation was changed and no real messages were sent.

## Reproduction

No installs, downloads, container starts, service restarts, flag changes, vault access or live accounts were used. Ignored dependency links reuse `/home/tm8/seat-agent` and the existing WhatsApp bridge installation. Graphify was consulted first; the graph predates new seat symbols, so commit diffs supplied their paths.

Controller commands: `bun test --tsconfig-override /tmp/seat-integrated-review-tsconfig.json packages/browse-chat/test/seat-change.test.ts` and the same command targeting `packages/browse-chat/test/independent-seat`. The temporary config maps workspace contract/integrations source; Bun 1.3.14 prints its external-config directory diagnostic but executes all tests successfully.

Server command: `node packages/server/node_modules/vitest/vitest.mjs run --config /tmp/seat-independent-vitest.config.mjs`. The temporary config selects the four listed suites and aliases this checkout's contract/integrations source. Vitest 4.1.11 passed; it prints a poolOptions deprecation warning.

Reminders: archive the exact SHA's `integrations/whatsapp-bridge`, link existing `/home/tm8/prod-data/wa-bridge/node_modules`, run `tsx --test test/*.test.ts` and `tsc -p . --noEmit` inside that isolated directory. The 227-test run on seat-head bridge files was only a dependency smoke check; the reminders verdict uses the separate 230-test exact-SHA run.

## Historical follow-up: read-only remote runtime at 7fd7b5954

Reviewed `7fd7b5954012e070edde2795ef4036fc2e14a4e7` independently of the seat head. Five existing runtime tests and one temporary independent failure-characterization test passed against an isolated archive of that exact SHA. No endpoint was contacted. The passing characterization confirms the defect below; it is not a passing safety requirement.

**P2 — failed owned-context cleanup is forgotten.** `packages/mcp/src/browser/remote-runtime.ts:55` sets `closed = true` before awaiting `context.close()`. If the close rejects, the first public `runtime.close()` rejects with the scrubbed cleanup error, but a second close resolves without another context-close attempt. Reproduction: make the fake context's close always reject; create the runtime; assert first runtime.close rejects, second resolves, and context.close was called only once. This permits a cleanup consumer to observe false success without confirmed disposal. Separate refusal/revocation from cleanup success; retry or retain failure until disposal is confirmed. Reported promptly to the parent. Implementation was not changed.

The runtime creates a fresh context, blocks service workers and page JavaScript, routes requests through an exact-origin GET/HEAD filter, blocks WebSockets and offers only navigation/snapshot/screenshot/close. It refuses arbitrary tool/input arguments before recording. Tests establish these local boundaries with fake transports. GET is not intrinsically side-effect-free; the target must be an approved public read-only staging site. No generic active-write capability is exposed, but arbitrary-site read-only semantics are not proven.

CDP transport is not disposed by this API, including failures after connect. Its documentation explicitly limits use to a short-lived host and says not to embed unbounded sessions in a long-lived service before transport disposal exists. Closing the owned context does not establish socket/process cleanup. The final service composition must supply an enforceable short-lived worker lifecycle or transport disposal before claiming cleanup.

`publicEgressEnforced: true` is a trusted operator attestation; route filters do not enforce DNS pinning or browser-process/background egress. The documented external gateway, public-address restrictions, per-owner/task/session authorization, TTL and process-death cleanup remain infrastructure prerequisites, untested here. No approved endpoint or real-service proof exists in this review. Final frozen integration SHA remains pending.

Reproduction runner: archive the exact SHA's mcp/contract/integrations directories and root tsconfig, link existing dependencies, alias the archived contract/integrations sources in a temporary Vitest config, then run `packages/mcp/test/browser-remote-runtime.test.ts` with the failure-characterization case appended only in `/tmp`. Six cases passed. Temporary resolver/tsconfig setup failures were corrected before execution; they are not product test failures.


## Final local integration follow-up at 941478555

Reviewed local frozen `941478555018d6a652b29a54e6fa0aea5a68da8a`. The parent checkout `/home/tm8/seat-agent` was clean and at that SHA before and after the test runs. Parent reports the push was rejected due to workflow-token scope; this review does not claim that the SHA is published remotely. Any follow-up CI or runtime commit is outside this exact verdict until its diff is checked.

**The P2 cleanup finding is resolved.** Runtime cleanup caches the cleanup promise separately from the closed/refusal state, preserves rejection across repeated/concurrent calls, attempts owned-context cleanup and CDP disconnect even if one fails, and disconnects after context creation/setup failure. Independent tests verified repeated/concurrent failure remains visible, disconnect failure remains visible after successful context cleanup, and route-setup failure closes both resources with scrubbed diagnostics. Client cleanup still does not prove remote service destruction; gateway TTL/process-death cleanup remains external.

Independent verification:

- 92 execution tests passed across general-browser, general-browser-manifest, general-browser-service, Claude/Codex harness adapter and harness-surface suites (6 files). This broader selection includes the requested harness coverage. It tests descriptor/config propagation and authorization boundaries, not a real model process browsing a site.
- 16 chat harness composition tests passed, including trusted browser capability wiring for both Claude and Codex, retained connector authorization, revalidation and lease release.
- 49 MCP browser tests passed across five browser suites, including configuration, runtime, canonical bridge verifier and existing guard behavior.
- Isolated archive of the exact frozen SHA: 6 existing runtime cases plus 3 independent cleanup failure cases passed. The additional cases were appended only to the temporary archive; no implementation was edited.

Reviewed the owner-only O_NOFOLLOW config file, pinned SHA-256, exact owner/session/task binding, expiry, host containment, credential-free CDP URL, same-service HTTPS authorization URL, redirect refusal, bounded authorization response, live exact-binding lease response and per-call/request authorization. Bridge approval redemption uses existing canonical token/digest semantics over CLI stdin. No active write tool is exposed. GET remains safe only for an approved read-only staging target. The CLI rejects model-supplied configuration flags and rechecks trusted configuration before remote attach and live authorization.

Reviewed trusted worker spawn/resume preparation and both chat harness launch paths. Existing profile/connector admission remains ahead of capability preparation; binding and config are supplied by trusted providers, never inferred from chat text. The default bootstrap has no approved remote provider/lease by itself. Injection points and passing doubles do not establish a deployed authorization gateway or working approved endpoint. No endpoint credential or real service was accessed during this review.

The docs explicitly preserve public staging-only scope, external public-DNS/egress attestation and the missing actual CDP proof. This code review finds no additional blocking code defect in the reviewed scope. **No general READY FOR REVIEW or launch verdict is issued:** the user's required actual real non-airline staging-browser proof is still blocked on an approved endpoint. Account access, active writes/payments and private capture are not established by this runtime.

Reproduction: existing dependencies only; run Vitest with temporary `/tmp/final-review-{execution,server,mcp}.config.mjs` configs selecting the above suites and aliasing contract/integrations/execution/mcp/prompt/jev to source in the frozen parent checkout. Cleanup checks use `/tmp/final-review-cleanup.config.mjs` against `/tmp/readonly-review-941478555`. No install, browser launch, real message, restart, deploy, flag change or account access occurred.

## Final CI follow-up at e0435b90c

Independently diff-reviewed `e0435b90c750298ef25e9c2754c2fc80f189c479` against `941478555`. There are no changes under `packages/`; the runtime/CLI/config/launch code verdict and passing tests above therefore remain applicable. The follow-up restores active workflow/check catalog entries, preserves the proposed browser gates as `docs/general-browser-ci-wiring.patch`, and corrects the runtime documentation. The preserved patch exactly matches the diff restoring the reviewed workflow/check changes.

The active pipeline does not run the standalone browse/browse-chat suites. Those gates require the documented owner-authorized patch and subsequent CI run; local passing results do not substitute for active CI coverage. Unified-diff context blank lines produce whitespace diagnostics inside the stored patch; these are patch context, not a runtime code finding. No additional tests were needed for this documentation/CI-only follow-up after confirming package source is unchanged.

Final independent **code review complete** for the scope above; no unresolved blocking code finding established. Actual approved non-airline staging-browser evidence remains missing, so no general READY FOR REVIEW or launch claim is made. Parent owns final task acceptance/status decisions and infrastructure next steps.
