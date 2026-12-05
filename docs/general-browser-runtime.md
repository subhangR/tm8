# General remote browser runtime

Status: implemented read-only adapter, not live-proven or ready for production. No approved remote CDP endpoint was available in this task. No browser/service was started, installed or contacted. The fixture seat driver remains separate.

`createRemoteBrowserRuntime` in `packages/mcp/src/browser/remote-runtime.ts` returns a BrowserGuard-backed MCP port plus `close`. The trusted service supplies owner/session/task binding, per-call authorization callback, BrowserTaskPolicy, StepRecorder, remote credentials, exact public HTTPS origins and explicit `publicEgressEnforced: true` infrastructure attestation. It optionally supplies the canonical ApprovalTokenVerifier; no separate approval format is introduced. Both `TM8_GENERAL_BROWSER=1` and `TM8_GENERAL_BROWSER_READONLY=1` are required; default is off.

Available calls are `browser_navigate({url})`, `browser_snapshot({})`, `browser_take_screenshot({})`, `browser_close({})`. This release supports public staging pages only, with no accounts or mutation capability. Generic actions are refused, including typing, clicking, Enter, upload, arbitrary evaluation, console/network readers and model-selected file paths. Future mutations must use BrowserGuard canonical GatedActionFields and ApprovalTokenVerifier; this adapter does not bypass that boundary or claim generic action readiness.

The host connects using existing playwright-core over CDP, never local launch or browser installation. All endpoint configuration and binding come from trusted service configuration, environment or a protected secret file loaded by the service, never chat/model arguments. This adapter deliberately accepts credential headers and credential-free HTTPS/WSS URLs, not provider query-string keys; providers requiring query keys need an approved trusted gateway to translate credentials. Provider exceptions are scrubbed.

A NEW nonpersistent context is required even if stock Steel exposes a default context. Preexisting contexts are never read, reused or closed. Teardown closes only the owned context; the runtime never calls browser.close against a shared server. The CDP transport can remain connected until the short-lived host process exits; do not embed unbounded sessions in a long-lived process until explicit public transport disposal is implemented. Isolation means separate cookies/cache in the newly created context, not a dedicated browser process, container or hardened tenant boundary.

JavaScript and service workers are disabled. Context routing allows only GET/HEAD requests to exact vetted origins, without query/fragment/URL credentials. WebSockets are blocked; dialogs dismissed; downloads cancelled; extra pages closed. All snapshot and screenshot observations are suppressed when any input, textarea, select or contenteditable element is present. This conservative staging capability is unsuitable for private pages. Do not put passport, ID, card, password or OTP values into chat. Pages may still mutate server state on GET: use an owner-approved public read-only target, not an arbitrary authenticated service.

CDP routing does NOT prove public DNS resolution or protect against DNS rebinding/browser-process egress. Before attesting publicEgressEnforced, the operator must provide external default-deny egress: allow only vetted origins, resolve/pin public addresses, deny loopback, RFC1918, link-local/metadata, IPv6 local ranges and all direct bypasses, including DNS and browser background traffic. An authenticated TLS CDP gateway must allow only the approved agent service, map the session/task/owner authorization, use short-lived credentials and enforce expiry/cleanup on process death. No service may reuse a logged-in profile. A boolean from a model is not an attestation.

## Approved staging prerequisite and owner-review plan

Owner Tharak must approve an endpoint or a fresh dedicated staging service and its resources. Existing ig-browser has a logged-in persistent profile and is excluded. Unrelated active Playwright containers are excluded. No new spend, installation, container start, production change, merge or restart is authorized by this document.

Concrete proposal: dedicated Steel Browser staging host using `ghcr.io/steel-dev/steel-browser`, resolved and pinned to an owner-reviewed immutable digest before execution. Steel documents API port 3000 and CDP port 9223, at least 4 GB memory and 10 GB disk. Reserve 2 vCPU for one probe (a proposed allocation, not a vendor minimum), 4 GB container memory and 1 GB shared memory. Host ports bind loopback only. Put the authenticated TLS gateway in front of CDP, provision the external egress controls above, and issue a fresh short-lived service credential. Keep the API private, disable Commands API, mount no profiles or production secrets. Confirm the selected image supports newContext over CDP before declaring it usable.

Single optional provisioning command, FOR OWNER REVIEW ONLY, NOT RUN; replace the digest placeholder after approval and registry verification. This starts only the service; gateway/egress provisioning must already exist and is not accomplished by Docker flags:

```sh
docker run --rm --name tm8-general-browser-staging --cpus=2 --memory=4g --shm-size=1g -p 127.0.0.1:3000:3000 -p 127.0.0.1:9223:9223 ghcr.io/steel-dev/steel-browser@sha256:OWNER_REVIEWED_DIGEST
```

The tm8 agent client itself needs no root, Docker socket or browser binary. Staging service provisioning is an owner infrastructure operation. Stock Steel default-context examples do not satisfy our isolation requirement; the adapter always calls newContext and fails if unsupported.

## Probe

After approval, build mcp using the existing workspace dependencies. Run `node tools/rigs/general-browser-readonly-probe.mjs` from an unprivileged short-lived process with trusted env:

- `TM8_GENERAL_BROWSER=1`, `TM8_GENERAL_BROWSER_READONLY=1`
- `TM8_GENERAL_BROWSER_STAGING_APPROVED=1`, `TM8_GENERAL_BROWSER_PUBLIC_EGRESS_ENFORCED=1` only after the operator verifies both conditions
- `TM8_GENERAL_BROWSER_TASK_ID`, `TM8_GENERAL_BROWSER_SESSION_ID`, `TM8_GENERAL_BROWSER_OWNER_ID`
- `TM8_GENERAL_BROWSER_CDP_URL`, credential-free TLS URL; `TM8_GENERAL_BROWSER_CDP_ORIGIN`, exact trusted service origin
- `TM8_GENERAL_BROWSER_CDP_HEADERS_JSON`, secret header JSON from trusted environment; never echo it
- Optional `TM8_GENERAL_BROWSER_PROBE_OUT`, trusted private output directory

The probe visits only https://example.com/, asserts Example Domain title and heading through the guarded snapshot, saves PNG and SHA-256 receipt, and closes its owned context before writing a success receipt. The receipt omits endpoint/credentials. Failure never reports ready. Publish evidence through `tm8 artifact publish` only after a successful approved run. Unit tests use fake transports and are not real CDP proof.

Official API sources checked 2026-12-05: [Playwright CDP/default-context semantics](https://playwright.dev/docs/api/class-browsertype#browser-type-connect-over-cdp), [newContext isolation](https://playwright.dev/docs/api/class-browser#browser-new-context), [context close](https://playwright.dev/docs/api/class-browsercontext#browser-context-close), [Steel Docker prerequisites and ports](https://steel.dev/docs/self-hosting/docker), [Steel configuration](https://steel.dev/docs/self-hosting/configuration). Image latest tags are mutable; no unverified digest is claimed here.
