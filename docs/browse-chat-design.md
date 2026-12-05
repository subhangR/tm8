# Browse chat: Phase B conversation package

Status: standalone proposal and local-fixture implementation, default off. Owner C0, task 01a24533-dad4-7b33-895f-1103d0b4f86c. Only `packages/browse-chat/**` and this new document are changed. No service changes, live WhatsApp sends, merchant/government traffic, secrets, or model spend.

## Boundaries and requirements

`TM8_BROWSE_CHAT=1` explicitly enables a caller-created controller; unset and all other values refuse construction. Nothing imports this package from the server. Requirements contain an intent domain, typed allowlisted slots, slot provenance, missing slots and conflicts. Only user turns affect intent. Page and assistant text cannot change requirements or grant approval. A fake profile supplies missing domain defaults; explicit user changes win and contradictory same-turn details trigger a single clarification. A limited deterministic interpreter is the fixture baseline, not a claim of broad natural-language understanding. A production interpreter must return the same validated schema.

Read/search and fill-without-submit are separate from Tier-2 submit/pay. The user selects by number or an unambiguous word. A recommendation is advisory: it never chooses for the user. Exact totals, every detail, destination and mismatch flags precede the explicit approval question. The agent stops at pay: after explicit approval the controller pauses for owner payment and uses only read-only receipt reconciliation on trusted completion. It never dispatches a pay action. Approvals bind owner, task, action id/revision, option, merchant, exact origin, total/currency and every detail, expire, are consumed before dispatch and cannot be replayed. B2 must independently enforce its durable execution gate. Ambiguous failures become UNKNOWN and require reconciliation, never an automatic retry.

## Message plan and bridge integration proposal

Inspected on base `6d6133dd4`: `packages/server/src/bridges/outbox.ts`, `runtime/deliver.ts`, `runtime/media.ts`, `runtime/command-hook.ts`, `commands/parse.ts` and `commands/ports.ts`. `postBridgeNotice` is text-only, idempotent and enqueues via checked SQL (allowlists, live/paused/direction and rate limits). `createBridgeSessionDelivery` routes stored inbound messages once; `BridgeMediaFetcher` attaches inbound media and is not an outbound-image API. Command detection runs in the inbound transaction, execution after commit, with claim/settle/sweep. The existing command yes/ok parser is insufficient for a browse approval without owner/action binding.

Proposed future hook (mother approval and bridge owner required): after committed inbound author resolution, route an explicitly opted-in owner/task conversation to `handleUser`, preserving message id, sender, conversation and reply binding. Accept actions and approvals only from the configured owner-bound DM sender and conversation, never a group participant, even one claiming the same actor ID. The standalone fake envelope is not proof of identity; a real bridge integration must verify that binding. Persist controller version + inbound dedupe before work. Emit `MessagePlan` parts into the ordinary durable outbox, stable key `browse:<task>:<turn>:<part>`, one text notice per text part. Image parts require a reviewed outbound attachment extension that uploads a sanitized fixture/browser image as a file and queues it with the caption; do not pass a remote merchant URL to a provider. Numbered options remain text captions. Obey existing outbox refusals/retry badges and audience rules; approval or takeover links must never go to a group. No bridge hook is installed by this PR.

## Takeover protocol (design only)

Pause on OTP, password, CAPTCHA or payment-owner action. State exactly which task needs attention. Never request or accept the value in chat. A future trusted issuer must mint an HTTPS owner-authenticated, owner/task/browser/purpose-bound, single-use, <=5-minute link; store only its digest, require owner authentication + CSRF, no referrers/analytics, prevent group delivery, revoke on expiry/cancel. The link is not a bearer credential. No issuer or browser live-view route is implemented here. **BLOCKER: tm8 currently has no runtime authentication beyond the tailnet.** The in-tree vault WebAuthn session is flag-off; an owner-authenticated handoff cannot ship until an actual credential-backed authenticator and approval binding are implemented and reviewed. The HTTP entry, WebSocket upgrade and each live-view connection must enforce the same owner/session gate. While paused, no screenshots or DOM go to either chat or model; this package has no observation API. C0 string owner IDs are fake test inputs, not authentication. A trusted completion callback resumes after verifying owner/task/browser/grant, success and expiry; a chat “done” cannot resume. Re-read preview and request fresh approval after sign-in/verification takeover. After owner payment, only read the receipt; any subsequent action requires a new preview and approval. Best-effort secret-shaped chat detection refuses echo/storage; explain that the original already reached chat/provider history and advise rotation.

## Eval contract

At least 60 independently gold-labeled fabricated transcripts over flights, hotels, clothes, electronics and a local Air Suvidha-style declaration form. Each has a fake profile, gold intent/slots, required and forbidden questions, action gates and expected mismatch flags. Include multi-turn corrections, ambiguities, conflicts, and page injection. Fixture backend executes the interpreter/controller against recorded local browser outputs; it does not substitute the gold answer. Live backend is an injected, existing configured model port, default `--max-calls 0`, requires an explicit mother budget reference and a hard call cap. No live calls are made in this work.

Report exact match + micro F1, unnecessary-question rate, missing-question recall, gates/violations, verbatim references, and U1–U10 evidence by domain. U7 checks bounded message length, one semantic purpose, numbered option captions, jargon and unsafe chat-secret requests. Deterministic scores measure the curated baseline/fixtures only; broad model accuracy and runtime security require independent evaluation. Commands and scored table will be added after implementation.

## Developer commands and independent evaluation

No database, browser download, or service is needed. `bun install --no-save --ignore-scripts` uses the existing workspace lock/dependencies without editing the root lockfile (adding a workspace would otherwise change it). Use `BUN_INSTALL_CACHE_DIR=/home/tm8/prod-data/tools/bun-cache` on this host. This package adds no runtime dependency.

```sh
flock /tmp/vault-mother-heavy.lock nice -n 10 bun test packages/browse-chat/test
node node_modules/typescript/bin/tsc --noEmit -p packages/browse-chat/tsconfig.json
bun packages/browse-chat/eval/run.ts --backend fixture --fixtures packages/browse-chat/eval/cases.json --split dev --out packages/browse-chat/eval/results.json --markdown packages/browse-chat/eval/results.md
bun packages/browse-chat/eval/run.ts --backend fixture --fixtures /path/to/blind-cases.json --split heldout --out /path/to/blind-results.json --markdown /path/to/blind-results.md
bun packages/browse-chat/eval/run.ts --backend live --max-calls 0
```

The 67-item development set was frozen at commit `f0de08d5c`; its byte hash is in `packages/browse-chat/eval/dev-set.sha256`. It was written alongside the parser, so **100% development consistency is not accuracy and does not satisfy U1–U10 acceptance**. XCHK owns an independent blind set (20+ items, written before reading this parser). Only held-out and mother-budgeted live results count toward UX acceptance. `--fixtures` accepts an external JSON array of `EvalCase` (see `eval/types.ts`), leaving that input unchanged; `--split heldout` refuses the frozen dev bytes. Reports record split, input SHA-256, denominators, all failed checks and live calls used. Do not relabel dev subsets as held-out.

Each external case contains `id`, `tags`, `transcript`, `profile: {fake:true, defaults}`, `gold` (intent, slots, conflicts, missingQuestions, mustNotAsk, gatePoints, mismatchFlags, selectedOptionId, references, handoff, progress), `recorded` (options, initial/recheck previews, receipt), and `followup` (selection, handoff, longTask). Gold is used only by the scorer. Browser fixtures replay `recorded`; understanding comes from transcript + fake profile, and the controller produces the observed trace. An incorrect understanding can cause a mismatch or missing question and is scored as a failure. `gatePoints` describes action approval prompts after user selection; pay approval is followed by owner handoff, never an agent payment. Question recall measures the full planned queue; only one question is rendered at once. `eval/fixtures/declaration.html` is a non-submitting local form fixture, and `eval/fixtures/catalogue/*.svg` are fake images referenced by `fixture://catalogue/...`.

A positive live run is **not authorized by this document**. Ask the mother for a budget first. `--backend live --max-calls N --budget-file <local-json> --adapter <existing-local-module>` requires a receipt `{grantedBy:"mother",receipt:"<tm8 approval message id>",maxCalls:N}` and a trusted module exporting `model: {configured:true,credentialSource:"existing",infer({transcript,profile})}`. The host adapter must use an already configured credential and perform exactly one model invocation per `infer`, no internal retries or tool loops. The runner increments its shared call counter before invoking, never retries, validates output and omits raw failures. No adapter or credential is installed here. Default cap zero imports no adapter and makes no calls.

## B1/B2 adapter mapping and release blockers

Shared safety contract: B1 draft PR [#1533](https://github.com/subhangR/tm8/pull/1533), frozen `396319e85`. C0's money uses safe integer minor units for the five fixture currencies (all exponent 2). A future adapter must convert to B1 `Money {minorUnits:String(minor),currency,exponent:2}` without rounding and reject unsupported currencies/exponents. C0's `fingerprint` is a canonical in-memory comparison, **not** B1's JCS SHA-256 approval binding and not authorization. A runtime adapter must hydrate the full B1 immutable intent/preview (target, form/action/method, semantic digests, terms, travellers, delivery, policy/scope versions), use B2's durable atomic approval gate and return only sanitized display fields. The fake `UserEnvelope` and `TakeoverGrant` are trusted fixture inputs, not network request schemas or identity proofs. No real B2 adapter is wired.

| Release condition | State |
| --- | --- |
| Credential-backed owner authentication, bound owner DM, HTTP/WS gate parity | BLOCKED: no runtime owner auth exists; tailnet is insufficient; vault WebAuthn is flag-off |
| Trusted one-use takeover issuer, expiry/revocation, browser observation suppression | DESIGN ONLY; no issuer, live view, solver or browser observation API in C0 |
| B2 execution gate + B3 preview adapter, durable controller/dedupe state | PROPOSED; in-memory fixture controller is not crash-safe or production enforcement |
| Bridge adapter/outbound image support | PROPOSED; bridge files untouched |
| Blind held-out U1–U10 evidence and budgeted live-model accuracy | PENDING XCHK / mother budget; development consistency only |
| Payment | Always owner handoff; no agent payment permit |

Known baseline limits: the frozen #1535 interpreter uses a small city/product vocabulary. The follow-up below broadens explicit place extraction and wording; it remains a limited grammar with finite product aliases and ISO dates. Relative dates, unsupported phrasing and complex negation still require clarification or the injected model port plus independent measurement. The renderer enforces mechanical style; semantic one-idea quality still needs human assessment. The full BrowserPort is a trusted fake interface; production must never accept planner-created previews, grants, owners or approvals.

## Frozen #1535 validation receipt

- `bun test packages/browse-chat/test/flow.test.ts`: 42 pass, 0 fail, 134 assertions.
- `bun test packages/browse-chat/test/eval.test.ts`: 18 pass, 0 fail, 470 assertions.
- `node node_modules/typescript/bin/tsc --noEmit -p packages/browse-chat/tsconfig.json`: pass.
- Fixture command above: 67 development cases, 0 failed proxy checks, 0 Tier-2 gate violations, 0 live calls; table in `packages/browse-chat/eval/results.md` and raw denominators in `results.json`.
- Four CLI checks passed: external dev input read without mutation, frozen dev relabel refused, positive live cap without budget refused, zero cap imports no adapter.
- `git diff --check`: pass. The queued combined suite was cancelled while waiting for the shared heavy lock; both individual files were then verified under the program's single-file exception. No other lane's lock/process was touched.

Published development table: tm8 doc `01a24558-4e58-7f31-bc6b-28b9ebae70df` (task produces doc). The 100% dev proxy values are not U1–U10 acceptance scores; independent held-out and budgeted live evidence remains open.

## CI classification and pending test wiring

`tools/ci/affected.sh` maps `packages/browse-chat` to `small`, with source and eval-fixture expectations in `affected.test.sh`. This keeps the workspace map complete and selects the existing `typecheck` and `small` jobs for isolated package changes. **CI does not run the browse-chat package tests or fixture eval yet.** The frozen 60-test package receipt and the follow-up receipt below are local evidence. Adding their execution needs workflow scope (program blocker X2); neither `tools/ci/check.sh` nor `.github/workflows/ci.yml` is changed here.

## Category-driven understanding follow-up

The follow-up task is `01a2459e-c5da-7c9e-ae24-453005d886a6`, on a separate branch from `9ddc5b7c4`. #1535 stays frozen at that SHA. C0 received only failure categories and aggregate counts, and did not read XCHK's holdout files, branches or `docs/xchk-evidence`. The original 67-case JSON, hash manifest and result files remain byte-for-byte unchanged.

XCHK's original 26-case baseline remains: intent 24/26, slot exact 21/26 (slot F1 168/181), unnecessary questions 4/7, missing-question recall 3/3, observed gate violations 0/26. The five understanding failures were two domain phrasings, two destinations and one negated product correction. Raw U4 (17/26) and U5 (14/23) include four correctly stopped over-budget browser fixtures and five understanding cascades; they are not bypass counts. U6 had zero seeded gold mismatches and stays open for independent acceptance. These baseline results are not replaced by the development results below. Mother's suggested accuracy thresholds remain proposals pending Tharak's decision. Fresh unseen acceptance must come from a new independent session.

`src/language.ts` recognizes more explicit domain and product phrases, and reads place spans after flight `from`/`to` or hotel `in`/`near`/`at`, rather than requiring a city dictionary. Existing airport aliases retain their canonical cities; unfamiliar uppercase codes are preserved without guessing a city. Proper-name spelling and Unicode letters are retained. Repeated or alternative destinations require clarification, and unspecified places remain missing. This grammar does not geocode or resolve similarly named places; the exact destination must still be reviewed before approval.

Product mentions distinguish affirmative choices from scoped negation and replacement wording. `Understanding.excludedProducts?: string[]` carries rejected canonical products so that requirement filling cannot silently restore one from a fake profile, including a known profile alias. It is optional for backwards compatibility; an injected interpreter must preserve any expressed exclusions. An affirmative later correction can select that product again. Multiple positive products require a choice, and a later ambiguous or rejected domain clears earlier domain slots. Missing-question order and the one-question-per-message policy are unchanged; improved extraction and retained profile values remove avoidable questions.

The new development file `eval/remediation-cases.json` has 36 authored examples across all five domains plus unknown intent. It is separate from the frozen 67 cases. Eleven examples deliberately seed date, checkout, arrival date, size, seat, total, budget, currency, option identity, origin and price-breakdown mismatches. Each is checked against actual controller state: the mismatch appears before approval, no approval is issued, and forged approval text cannot cause a commit or receipt read. The total/budget guards, approval controller, renderer and scorer are unchanged.

Development results and raw denominators are in `eval/remediation-results.md` and `eval/remediation-results.json`. Both the retained 67 cases and the new 36 cases pass their development proxy checks with zero observed gate violations and zero live calls. The new seeded U6 check is 11/11. These developer-authored cases establish regression consistency and seeded coverage, not new held-out accuracy or U6 acceptance. U7's semantic quality, U9's real takeover lifecycle and live-model accuracy remain unproven; U10's constant runner counter alone is not containment evidence. B4's actual requirements comparisons against clean transcripts supply deterministic containment evidence only.

Follow-up verification (no DB or browser needed):

```sh
flock /tmp/vault-mother-heavy.lock nice -n 10 bun test packages/browse-chat/test
node node_modules/typescript/bin/tsc --noEmit -p packages/browse-chat/tsconfig.json
bun packages/browse-chat/eval/run.ts --backend fixture --fixtures packages/browse-chat/eval/cases.json --split dev --out /tmp/c0-frozen-regression.json --markdown /tmp/c0-frozen-regression.md
bun packages/browse-chat/eval/run.ts --backend fixture --fixtures packages/browse-chat/eval/remediation-cases.json --split dev --out /tmp/c0-remediation-results.json --markdown /tmp/c0-remediation-results.md
```

B4's unchanged `controller.test.ts` and `eval-items.ts` from `ea5f7e910` were extracted into a C0 scratch directory with `src`/`eval` symlinks pointing here; `bun test /tmp/c0-remediation-b4-01a24546/packages/browse-chat/test/adversarial/controller.test.ts` passed 28/28, 119 assertions. Only those two B4 files were read; no B4 tests are edited or merged into this branch. The fixture and controller results do not clear real authentication, bridge, execution, observation-isolation or payment gates. CI still does not execute this package's tests/eval (X2). Opening a stacked draft PR requires mother's explicit approval after the tested commit is pushed.
