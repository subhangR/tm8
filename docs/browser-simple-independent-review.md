# Independent simple browser review

Reviewed source: `8117d72d71f7851a89e11f33b98352d4e62385ad`, stacked on #1545. Review performed in an isolated detached worktree, with no implementation edits to the parent tree. No unresolved blocking code finding was established in the reviewed scope after the fixes below.

This is a code and synthetic behavior verdict. It does not establish successful Chromium launch, IndiGo compatibility, a completed booking flow, payment execution, or green remote CI. The parent owns CI and readiness decisions. The actual local launch/probe remains failed on host prerequisites; the operator recipe records that explicitly.

## Findings and verification

Seven independent safety regressions pass in `packages/mcp/test/browser-simple-independent.test.ts`:

1. **Private control labels cannot erase action semantics.** A payment control containing a private-shaped value was previously redacted to a generic label and clicked without approval. Sensitive/private-shaped controls now refuse before recording and again immediately before browser interaction.
2. **Redirected URL paths stay private.** Model observations and step evidence expose origins, excluding redirected paths, query strings and fragments.
3. **Unpunctuated private page content is suppressed.** A page containing `Passport number A1234567` is hidden from snapshots and causes whole-body screenshot masking. This conservative marker rule may also suppress harmless text mentioning private fields.
4. **Implicit form submission is gated.** Enter without a visible committing button receives the strict-mode generic submit gate; taskless sessions cannot invent a task approval.
5. **An awaited approval cannot silently authorize a changed review.** A changed price during token consumption causes refusal after a fresh snapshot; the consumed token remains spent.
6. **Typing and submission are separate operations.** Combined `browser_type` with `submit:true` refuses before recording. The agent must type first and then request a separately reviewed Enter action.
7. **Unavailable fresh review fails closed.** A control initially labelled Continue, changed to Pay while the fresh observation fails, no longer uses stale refs to execute the click. Strict gates refuse failed/missing fresh snapshots before classification.

The last regression failed against `4ef3c75740abf631aef9fdcbe7903d9944df15e4`: the click executed even though the tool eventually returned an error. The one-line strict fresh-review guard and its implementation regression in `8117d72d7` close that reproduced path.

## Scope checked

The runtime is default off, uses a new local profile and `chromiumSandbox:true`, and has no broker, proxy or no-sandbox fallback. It retains TLS verification, blocks downloads, extra pages, service workers and WebSockets, and exposes host-held refs rather than selectors, evaluation or network readers. Ordinary input-bearing pages remain observable with masked inputs. Profile deletion and context close are attempted independently, with sticky cleanup failure.

Launch composition was checked for existing admission, verified owner identity, both supported chat harnesses, initial/resume worker hooks, and taskless chat capability. SIMPLE accepts the database's bounded nonempty TEXT identity while rejecting Unicode control characters; sessions/tasks remain UUIDs. A session id is not issued as a fake task-bound approval. A real unique task is required for the existing canonical verifier; unattached chats stop classified commits at review/handoff.

The operator guide and fixed Example Domain probe accurately distinguish pinned browser installation, OS dependencies, sandbox namespace prerequisites and service activation. Probe success requires observed page content, a valid PNG and a receipt written only after successful cleanup. No broker/proxy/private node configuration is required for SIMPLE.

## Independently run checks

At exact reviewed source SHA, using existing cached dependencies and direct local test binaries:

- MCP runtime/policy/guard/unit suites plus seven independent regressions: **61 passed, 1 actual-browser opt-in skipped**, five files.
- Execution browser surface/provider/manifest/harness and shared chat composition suites: **92 passed**, five files.
- `git diff --check`: passed. Source SHA was checked before and after these runs.

No installs, root/sysctl commands, containers, live accounts, booking access, spend, sends, restarts, merges or deployment were performed by this reviewer. Tests use fake browser/authorization/process ports. Parent build/typecheck and remote CI results are separate evidence.

## Limits retained explicitly

Direct JavaScript-enabled public browsing is not a hardened multi-tenant network or transaction boundary. DNS preflight does not pin Chromium's later DNS resolution and does not prove rebinding-proof isolation. Control classification and private-content detection are semantic/pattern checks, not proof about arbitrary website JavaScript or images. Ordinary navigation/click/type may trigger site effects, including onchange or GET handlers. The fresh snapshot narrows the approval wait race but does not make merchant transactions atomic with DOM review.

Private input remains prohibited in chat/tool arguments. An existing authenticated secure no-save handoff is required for sensitive entry; this mode neither invents such a link nor enables a vault, saved-card executor or payment QR generator. Successful real public browsing requires the operator's subsequent PASS receipt, and real airline/account/payment acceptance is not inferred from these tests.
