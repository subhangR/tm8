# Disposable browsing runtime, Phase B

`TM8_BROWSE_MODE` is off by default. Only the exact value `fixture` enables the
in-process test service. Every live `/v2/browse/**` route refuses: owner/job
credentials are not implemented (B1 R1). No live approvals, takeover, CDP, arbitrary
JavaScript, storage export or payment execution is offered. Tests use synthetic
owners and a fake merchant served by the test process. No DB is needed.

The planner receives typed policy decisions and redacted approval metadata. A
trusted executor injects current scope, owner proof, immutable intent storage,
independent actual-form reconstruction, site effects, audit sink, and one-shot
request reservation. `ApprovalGate` binds the entire B1 action and scope using
RFC 8785 serialization and SHA-256. An origin approval is separate from an action
approval. Payment always hands off. Reservations burn before external effects;
uncertain results remain terminal and cannot be blindly retried.

`EgressPolicy` checks exact origins and reviewed method/path/query/body rules.
The fixture HTTP proxy inspects requests and denies CONNECT/WebSocket, unsupported
transports, unreviewed side effects and duplicate/changed requests. The HTTPS
transport validates all DNS answers/CNAMEs, pins a public IP into the actual TLS
connection, retains hostname certificate verification and checks the peer.
FixtureTransport separately maps `.test` origins to explicit loopback listeners;
no live input can select that exception. Local driver tests require that proxy.

`LocalDisposableDriver` uses playwright-core 1.58.2, a fresh process/profile,
Chromium sandbox, blocked service workers/downloads/permissions, no inherited
credentials, at most three pages and no captures. BrowserSessions enforces 20-minute
hard/5-minute idle lifetimes, revokes network on teardown and blocks a worker after
cleanup failure. Its mocked tests cover fixture behavior. The sandboxed cached-
Chromium fixture attempt on this host at e890993a7 refused with
`isolation_unavailable` during launch (one failed test, zero passed). No
unsandboxed retry was attempted; real-browser lifecycle and isolation proof
remain BLOCKED-EXT (host root). The coordinator confirmed that this host's
AppArmor restriction on unprivileged user namespaces prevents the required
Chromium sandbox from starting. The launch refusal is evidence of failing
closed, not a successful browser lifecycle or isolation test.

`ContainerDriver` requires a preloaded pinned image, reviewed seccomp profile,
operator-attested proxy-only internal network, private worker pipe and independent
reaper. It has no fallback. Docker is mocked in all tests on this host. The supplied
Dockerfile is a launcher recipe for an operator-provided reviewed worker image;
this MVP does not provision that worker transport, network/firewall or reaper.
B1 R2 therefore remains open; no production isolation claim is made. Live audit
persistence/retention/ACLs and arbitrary-site adapter review also remain open.

Run `bun run --cwd packages/browse test` for unit/fixture-proxy tests (two workers).
Actual browser fixture test is opt-in:

```
TM8_BROWSE_BROWSER_TEST=1 TM8_BROWSE_EXECUTABLE=/path/to/already-cached/browser \
  flock /tmp/vault-mother-heavy.lock nice -n 10 \
  bun run --cwd packages/browse test -- test/local-browser.test.ts --maxWorkers=1
```

No image/browser download, container build/run, deployment, service restart or
real merchant request is part of this task. Audit and gate memory stores are
explicit fixture implementations; they cannot authorize live actions.

CI classification maps this workspace to `small`. The existing workflow does not
run the browse package tests or its dedicated typecheck yet; adding those stages
requires workflow scope (program blocker X2). Local targeted receipts are the
current evidence. The root build/typecheck scripts include browse for local builds.
