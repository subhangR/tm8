# Independent WhatsApp browser and seat-agent review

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

## Follow-up: read-only remote runtime at 7fd7b5954

Reviewed `7fd7b5954012e070edde2795ef4036fc2e14a4e7` independently of the seat head. Five existing runtime tests and one temporary independent failure-characterization test passed against an isolated archive of that exact SHA. No endpoint was contacted. The passing characterization confirms the defect below; it is not a passing safety requirement.

**P2 — failed owned-context cleanup is forgotten.** `packages/mcp/src/browser/remote-runtime.ts:55` sets `closed = true` before awaiting `context.close()`. If the close rejects, the first public `runtime.close()` rejects with the scrubbed cleanup error, but a second close resolves without another context-close attempt. Reproduction: make the fake context's close always reject; create the runtime; assert first runtime.close rejects, second resolves, and context.close was called only once. This permits a cleanup consumer to observe false success without confirmed disposal. Separate refusal/revocation from cleanup success; retry or retain failure until disposal is confirmed. Reported promptly to the parent. Implementation was not changed.

The runtime creates a fresh context, blocks service workers and page JavaScript, routes requests through an exact-origin GET/HEAD filter, blocks WebSockets and offers only navigation/snapshot/screenshot/close. It refuses arbitrary tool/input arguments before recording. Tests establish these local boundaries with fake transports. GET is not intrinsically side-effect-free; the target must be an approved public read-only staging site. No generic active-write capability is exposed, but arbitrary-site read-only semantics are not proven.

CDP transport is not disposed by this API, including failures after connect. Its documentation explicitly limits use to a short-lived host and says not to embed unbounded sessions in a long-lived service before transport disposal exists. Closing the owned context does not establish socket/process cleanup. The final service composition must supply an enforceable short-lived worker lifecycle or transport disposal before claiming cleanup.

`publicEgressEnforced: true` is a trusted operator attestation; route filters do not enforce DNS pinning or browser-process/background egress. The documented external gateway, public-address restrictions, per-owner/task/session authorization, TTL and process-death cleanup remain infrastructure prerequisites, untested here. No approved endpoint or real-service proof exists in this review. Final frozen integration SHA remains pending.

Reproduction runner: archive the exact SHA's mcp/contract/integrations directories and root tsconfig, link existing dependencies, alias the archived contract/integrations sources in a temporary Vitest config, then run `packages/mcp/test/browser-remote-runtime.test.ts` with the failure-characterization case appended only in `/tmp`. Six cases passed. Temporary resolver/tsconfig setup failures were corrected before execution; they are not product test failures.
