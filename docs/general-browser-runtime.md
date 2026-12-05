# General browser runtime: guarded local default, remote alternative

Status: guarded read-only implementation; successful real-browser proof is still pending. Tharak selected local Chromium as the default on 2026-12-05; remote CDP remains an explicit alternative. The original fixture evidence records one failed local launch. A second sandboxed local launch attempt during this follow-up again returned `isolation_unavailable` before navigation. The pinned Playwright1.58.2 binary (`chromium-1208`) was absent; a different cached binary (`chromium-1234`) had missing shared libraries. A matching browser binary is a separate prerequisite from `install-deps`. No root command was run; no real airline account was accessed. Installing dependencies alone does not prove a working sandbox or the seat flow.

## Local default and the one owner command

The general CLI chooses local when `transport` is absent or `"local"` in its private pinned launch configuration; `"remote"` explicitly selects CDP. Both use the same BrowserGuard read-only surface, exact approved host policy, current task/session/owner authorization and both default-off general flags. Local uses the existing `LocalDisposableDriver` with a fresh disposable profile, `chromiumSandbox: true`, JavaScript disabled, blocked workers/WebSockets/downloads and mandatory authenticated loopback inspecting proxy. Its `public-readonly` mode does not enable fixture mutations or generic writes. There is no automatic transport fallback, `--no-sandbox`, direct-network launch, stored profile or chat-selected proxy.

For Tharak to approve and run himself (NOT executed by this task):

```sh
sudo npx playwright install-deps chromium
```

This runs Playwright's Linux OS dependency installer as root: apt metadata/package installation of Chromium runtime libraries and supporting fonts/Xvfb. It does not install the Chromium browser binary, enable Linux user namespaces, configure a proxy, or restart tm8. `npx` may fetch its JavaScript package when absent; the unversioned command uses whatever Playwright it resolves, so the exact package set can vary. Our runtime pins playwright-core 1.58.2. Its Ubuntu 24.04 x64 Chromium list includes ALSA, ATK/AT-SPI, Cairo, CUPS, D-Bus, DRM/GBM, GLib, NSS/NSPR, Pango and X11/XCB libraries (`libatk1.0-0t64`, `libatk-bridge2.0-0t64`, `libgbm1`, etc.), plus fonts and Xvfb. Apt may install dependencies or update existing packages. See the [official browser dependency documentation](https://playwright.dev/docs/browsers#install-system-dependencies).

Run Chromium as the unprivileged tm8 service user. The sandbox also needs kernel/user-namespace support and permission through seccomp/AppArmor; missing namespaces remain a separate launch blocker even after libraries are installed. No sysctl/security-profile change is authorized here. See [Playwright sandbox guidance](https://playwright.dev/docs/docker#crawling-and-scraping).

A local lease config includes `local:{proxyServer,executablePath?,scratchRoot?}`; paths must be absolute when supplied. The proxy is an authenticated `http://127.0.0.1:PORT` inspecting service issued by the trusted operator/broker; credentials stay in the private file. It must enforce the host/public-DNS/GET-only policy and deny bypass traffic. Browser command-line proxy switches are not independent network isolation. A bare local Chromium process and host allowlist do not satisfy that prerequisite. Live authorization and the approved proxy remain required; flags and OS packages alone cannot create them.


`createRemoteBrowserRuntime` in `packages/mcp/src/browser/remote-runtime.ts` returns a BrowserGuard-backed MCP port plus `close`. The trusted service supplies owner/session/task binding, per-call authorization callback, BrowserTaskPolicy, StepRecorder, remote credentials, exact public HTTPS origins and explicit `publicEgressEnforced: true` infrastructure attestation. It optionally supplies the canonical ApprovalTokenVerifier; no separate approval format is introduced. Both `TM8_GENERAL_BROWSER=1` and `TM8_GENERAL_BROWSER_READONLY=1` are required; default is off.

Available calls are `browser_navigate({url})`, `browser_snapshot({})`, `browser_take_screenshot({})`, `browser_close({})`. This release supports public staging pages only, with no accounts or mutation capability. Generic actions are refused, including typing, clicking, Enter, upload, arbitrary evaluation, console/network readers and model-selected file paths. Future mutations must use BrowserGuard canonical GatedActionFields and ApprovalTokenVerifier; this adapter does not bypass that boundary or claim generic action readiness.

For `transport:"remote"`, the host connects using existing playwright-core over CDP and never launches a local fallback. All endpoint configuration and binding come from trusted service configuration, environment or a protected secret file loaded by the service, never chat/model arguments. This adapter deliberately accepts credential headers and credential-free HTTPS/WSS URLs, not provider query-string keys; providers requiring query keys need an approved trusted gateway to translate credentials. Provider exceptions are scrubbed.

A NEW nonpersistent context is required even if stock Steel exposes a default context. Preexisting contexts are never read, reused or closed. Teardown closes the owned context, then disconnects its Playwright CDP connection with Browser.close. Preexisting contexts are never selected or explicitly closed. Service-side session release/destruction remains the trusted gateway/operator responsibility; client cleanup alone is not destruction proof. Isolation means separate cookies/cache in the newly created context, not a dedicated browser process, container or hardened tenant boundary.

JavaScript and service workers are disabled. Context routing allows only GET/HEAD requests to exact vetted origins, without query/fragment/URL credentials. WebSockets are blocked; dialogs dismissed; downloads cancelled; extra pages closed. All snapshot and screenshot observations are suppressed when any input, textarea, select or contenteditable element is present. This conservative staging capability is unsuitable for private pages. Do not put passport, ID, card, password or OTP values into chat. Pages may still mutate server state on GET: use an owner-approved public read-only target, not an arbitrary authenticated service.

CDP routing does NOT prove public DNS resolution or protect against DNS rebinding/browser-process egress. Before attesting publicEgressEnforced, the operator must provide external default-deny egress: allow only vetted origins, resolve/pin public addresses, deny loopback, RFC1918, link-local/metadata, IPv6 local ranges and all direct bypasses, including DNS and browser background traffic. An authenticated TLS CDP gateway must allow only the approved agent service, map the session/task/owner authorization, use short-lived credentials and enforce expiry/cleanup on process death. No service may reuse a logged-in profile. A boolean from a model is not an attestation.

## Remote alternative: approved staging prerequisite and owner-review plan

Owner Tharak must approve an endpoint or a fresh dedicated staging service and its resources. Existing ig-browser has a logged-in persistent profile and is excluded. Unrelated active Playwright containers are excluded. No new spend, installation, container start, production change, merge or restart is authorized by this document.

Concrete proposal: dedicated Steel Browser staging host using `ghcr.io/steel-dev/steel-browser`, resolved and pinned to an owner-reviewed immutable digest before execution. Steel documents API port 3000 and CDP port 9223, at least 4 GB memory and 10 GB disk. Reserve 2 vCPU for one probe (a proposed allocation, not a vendor minimum), 4 GB container memory and 1 GB shared memory. Host ports bind loopback only. Put the authenticated TLS gateway in front of CDP, provision the external egress controls above, and issue a fresh short-lived service credential. Keep the API private, disable Commands API, mount no profiles or production secrets. Confirm the selected image supports newContext over CDP before declaring it usable.

Single optional provisioning command, FOR OWNER REVIEW ONLY, NOT RUN; replace the digest placeholder after approval and registry verification. This starts only the service; gateway/egress provisioning must already exist and is not accomplished by Docker flags:

```sh
docker run --rm --name tm8-general-browser-staging --cpus=2 --memory=4g --shm-size=1g -p 127.0.0.1:3000:3000 -p 127.0.0.1:9223:9223 ghcr.io/steel-dev/steel-browser@sha256:OWNER_REVIEWED_DIGEST
```

The remote tm8 agent client itself needs no root, Docker socket or browser binary. Staging service provisioning is an owner infrastructure operation. Stock Steel default-context examples do not satisfy our isolation requirement; the adapter always calls newContext and fails if unsupported.

## Probe

After approval, build mcp using existing workspace dependencies. Run `node tools/rigs/general-browser-readonly-probe.mjs` as the unprivileged service user. Supply the same protected launch config path/hash, exact binding, host list and both general flags as the production CLI; `TM8_GENERAL_BROWSER_STAGING_APPROVED=1` and `TM8_GENERAL_BROWSER_PUBLIC_EGRESS_ENFORCED=1` additionally record the operator's explicit staging/egress approval. The probe reads the pinned configuration and performs live binding authorization. Omitted `transport` selects local; `"remote"` selects CDP. No endpoint, proxy credentials or headers go in argv. Optional `TM8_GENERAL_BROWSER_PROBE_OUT` selects a trusted private evidence directory.

The probe visits only https://example.com/, asserts Example Domain title and heading through the guarded snapshot, saves PNG and SHA-256 receipt, and closes its owned context before writing a success receipt. The receipt omits endpoint/credentials. Failure never reports ready. Publish evidence through `tm8 artifact publish` only after a successful approved run. Unit tests use fake transports and are not real-browser proof.

Official API sources checked 2026-12-05: [Playwright CDP/default-context semantics](https://playwright.dev/docs/api/class-browsertype#browser-type-connect-over-cdp), [newContext isolation](https://playwright.dev/docs/api/class-browser#browser-new-context), [context close](https://playwright.dev/docs/api/class-browsercontext#browser-context-close), [Steel Docker prerequisites and ports](https://steel.dev/docs/self-hosting/docker), [Steel configuration](https://steel.dev/docs/self-hosting/configuration). Image latest tags are mutable; no unverified digest is claimed here.


## Launch integration and private configuration

The `serve-remote` CLI accepts no model tool flags. Trusted launch code supplies an owner-only non-symlink JSON config (at most 16 KB), its SHA-256, exact owner/session/task and approved hosts through the private MCP descriptor. The CLI checks ownership, permissions, hash, binding and expiry (at most 20 minutes). Public origins must fit the launch host policy. Configuration contains `transport` (default local), `local` when local, `binding`, `expiresAt`, `endpoint:{url,headers,allowedOrigins}`, `publicOrigins`, `publicEgressEnforced:true` and `authorization:{url,headers}`. Secret headers stay in the file, never argv or instructions. This file boundary requires a trusted launcher/host; it is not a hardened isolation boundary against another process running as that same OS user.

The authorization URL is HTTPS on the same service origin as the CDP endpoint. Before each tool/request the client POSTs `{binding}` with configured service headers and accepts only a successful response `{ok:true,binding,expiresAt}` matching all three IDs and no later than the config expiry. Redirects, oversized/malformed replies, file changes and revocation refuse access. The gateway must implement this protocol using authenticated live lease state; an arbitrary stock Steel endpoint does not implement it. No gateway or signed infrastructure attestation has been deployed by this PR.

`BootstrapOptions.generalBrowserProvider` feeds ordinary SpawnService initial/resume launches; `BootstrapOptions.generalBrowser` feeds every supported chat harness through its trusted preparation port. Both are absent by default. Providers must enforce current membership/profile/connector authorization and issue scoped private configuration; they cannot use task prose or inherited model environment as authority. Flipping an environment flag alone does not provision these providers or make the browser live. Chat launch revalidation and exact release cover the injected browser capability alongside the model and connector grants.

The existing CI workflow is retained because the configured GitHub OAuth credential lacks workflow scope. A tested owner-applicable patch at `docs/general-browser-ci-wiring.patch` adds both browser suites and typecheck stages; apply it with an authorized workflow credential, then rerun CI. The current pipeline still classifies these packages, but does not run their standalone suites. Both suites were run locally through the proposed gate and passed. Local evidence in this integration: browse 355 passed/3 skipped; browse-chat 189 passed. Skips include real browser/host prerequisites and are not live evidence. The new CLI/verifier/runtime and launch tests use synthetic credentials/transports. No general site mutation, payment execution, QR generation service or real secure capture flow is claimed.


## Production entry point and lease broker

The ordinary server bootstrap now loads `TM8_GENERAL_BROWSER_NODE_CONFIG` only when both general flags are exactly `1`. It creates the worker and chat providers automatically; application callers may still inject reviewed providers explicitly. There is no config read, directory creation, broker call or browser connection when off. The private node file is an owner-only regular file opened without following its final symlink. Its schema is:

```json
{"transport":"local","brokerUrl":"https://approved-gateway.example/leases","brokerHeaders":{"Authorization":"OPERATOR_CONFIGURED_NODE_CREDENTIAL"},"serviceOrigins":["wss://approved-gateway.example"],"publicOrigins":["https://example.com"]}
```

This is a format example, not a real endpoint or credential. Omitting node `transport` requests local; remote is explicit. The broker must return the same transport; local also returns the private proxy configuration. Local authorization still uses the approved HTTPS lease service. The node credential remains server-side. Each child receives only its short-lived scoped lease credentials in a private pinned file, never the node broker credential. The broker is an approved infrastructure dependency, not stock Steel API behavior; it has not been deployed or contacted here.

The authenticated broker receives POST `{operation:"acquire",leaseId,source:{ownerId,spaceId,sessionId,taskIds},transport,publicOrigins,ttlSeconds:1200}`. `leaseId` is client-selected before provisioning so a lost response can be revoked by ID. It returns `{leaseId,config}` using the CLI lease-config schema above, with a matching authorized task/session/owner, approved service/public origins and at most 20-minute expiry. It must independently enforce sandbox/egress, capacity, task authority, expiry, client death cleanup and token revocation. The existing same-service authorization endpoint must return a live exact-binding lease result. A bare Steel URL cannot stand in for this broker or its attestations.

The server filters task candidates through current same-space RLS before requesting a lease; work-session context comes from the normal authorized spawn/resume path. Chats use readable same-space task targets on their `about` edges, never a model-selected or invented binding. An unscoped chat receives no browser capability until an authorized task is attached; this remains a limitation against the requested immediate browsing in every unscoped chat. Normal model/connector admission runs first. Link-bound authority is refused.

The server reauthorizes before publishing a worker capability and on chat revalidation. The CLI reauthorizes each tool/request. Chat release, worker PTY terminal status, lease expiry and server shutdown burn the local config and POST `{operation:"revoke",leaseId,binding?}` using the private node credential. Revocation requires `{ok:true}`; failure remains retryable and never reports confirmed remote disposal. The broker must tombstone client IDs, release pending/unknown provisioning and enforce orphan expiry even if the node crashes. Local private files left by a crash can contain only expired scoped service credentials, not passport/card data; expired-file retention still follows the host's private-launch cleanup policy.

Six new provider tests use fake RLS/broker responses and synthetic headers: off-by-default, owner-only configuration, exact scoped files, broker-key containment, scoped/unscoped chat, live revalidation, link/anonymous refusal, wrong owner/host cleanup and retryable revocation. These tests are not a deployed broker or real CDP proof.

## Merge order and operator restart/verify

1. Merge #1548 (reminder configuration support) independently when desired; it has no file overlap with #1545.
2. Merge #1545 only after its final CI/review gates pass. It already incorporates #1546, #1547, #1549 and #1550–#1553; do not merge those supporting branches again. Their individual PR history remains evidence, not an additional deployment dependency.
3. Keep both general flags, all seat fixture flags and vault disabled for the initial restart. Authorize local OS prerequisites separately, verify the sandbox as the tm8 user, and configure the approved scoped proxy/authorization service before a read-only test. A real IndiGo seat/account/payment flow is not implemented or proven by the public read-only capability.

One-line checklist: **Tharak merges #1548 then reviewed #1545 → rebuilds → restarts the existing tm8 service with browser/vault flags off → checks health and reminder routing → explicitly enables only the approved read-only config → verifies Example Domain snapshot, PNG and cleanup → leaves seat/payment/vault off.**
