# Fixture form filling

Open this file when wiring or reviewing the B3 fill/preview/choice flow. All code
here is executor-side, flag-off fixture functionality; no route or main package
export exposes browser control. Exact fake values remain in `FormSession`, while
the caller receives opaque IDs, structured questions and a redacted `Preview`.

`FixtureDomAdapter.attach` takes an executor-resolved form handle, a minted
document/form `Target`, and trusted field labels/classifications. It captures node
identities and detects every form control. `FormSession.plan` accepts only a
`synthetic_fixture` profile, asks one missing nonsecret choice at a time, and
produces a five-minute preview. `answer` requires the trusted fixture owner adapter;
this is **not** a production owner credential. Number, exact name and issued option
ID answers are supported. C0 approved the question/preview wording on 2026-12-05.

`apply(planId, previewId)` runs under three mandatory capabilities: current policy,
persisted reference-only audit, and `withEffectsBlocked`. The last capability must
block **all** transport, including reads, beacons, sockets, background requests,
popups and navigation for the entire operation. It must be independent of page
script and wait for in-flight effects to quiesce. The module does not invent an
insecure default for this capability. No input/change events, Enter, focus, click,
requestSubmit or submit is issued. DOM identity, visibility, overlay, destination,
all field values and submitter bindings are compared in the same DOM turn as the
setters. A failed or uncertain write cannot be retried through the same plan.

Supported forms are same-origin, top-frame synthetic `http://<name>.test` fixtures
with text/email/tel/textarea, date, single select and checkbox controls. Hidden,
disabled, read-only, covered, secret/file/ID controls, duplicate names, multiple
selects, unknown controls and named/overridden submitters refuse. A reviewed
fixture spec is required for every field. Text and synthetic personal values are
always masked before a preview leaves this module; screenshots are withheld.
Form actions use static ASCII fixture paths; secret-shaped paths/hosts and encoded
path aliases refuse before preview rendering. Query strings and fragments refuse.
Checkbox previews and bindings use the actual successful-control value (`on`,
`true`, `yes` or `1`); unchecked controls are explicitly marked as not submitted.

`FormApprovalBridge` takes commercial/travel details from a trusted task intent,
never the planner or page text. It adds every successful form field, exact action,
method, preview digest, body digest and B2-compatible outbound-request digest to an
immutable task-local `FixtureFormIntentStore`, then calls `ApprovalGate.request`.
Only URL-encoded POST is supported for this bridge; GET forms can be filled and
previewed but require a reviewed request adapter for approval. Unknown totals and
agent payments refuse. Repeated requests reuse the immutable intent. B3 never
approves, consumes, reserves, sends a request or submits. Authenticated owner review
must use B2's exact private binding; the new React preview component is redacted
and only requests that review. It is not the final authorization view.

The B2 executor must independently reconstruct the actual request and current
commercial details at consume, check the current task revision, and enforce the
one-use egress reservation. A new plan or answered choice invalidates B3's old
plan references. Task cancellation, takeover or intent revisions must also revoke
pending B2 approvals. Close the form adapter/session and clear the intent store on
runtime teardown. The enclosing B2 session supplies hard lifetime, revocation,
transport and browser/container cleanup; these modules do not deploy those ports.

Tests use only the local travel declaration fixture modelled on Air Suvidha and
fake values. The DOM tests use jsdom and mocked transport/effect guards. They prove
control detection, refusal, setter/event behavior, masking and gate composition;
they do not prove deployed browser isolation, a real independent network barrier,
live owner auth, arbitrary-site compatibility or takeover. B1 blockers R1/R2/R5
remain open. No live website, credentials or personal data are used.

Targeted commands from the repo root (each is a single file, one worker):

```sh
packages/browse/node_modules/.bin/vitest run packages/browse/test/forms/fill.test.ts --maxWorkers=1
packages/browse/node_modules/.bin/vitest run packages/browse/test/forms/dom.test.ts --maxWorkers=1
packages/browse/node_modules/.bin/vitest run packages/browse/test/preview/preview.test.ts --maxWorkers=1
packages/browse/node_modules/.bin/vitest run packages/browse/test/interaction/choices.test.ts --maxWorkers=1
packages/browse/node_modules/.bin/vitest run packages/browse/test/interaction/approval.test.ts --maxWorkers=1
bun run --cwd packages/tm8-ui test -- src/browse/FormPreview.test.tsx --maxWorkers=1
```
