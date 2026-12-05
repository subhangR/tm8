# General browser agent surface

Open when wiring or reviewing general browser MCP capability for agent workers or shared chat harnesses. This document covers session material and agent instructions; the remote runtime, provider gateway and authoritative approval/configuration resolver are separate boundaries.

`generalBrowserSurface` in `packages/execution/src/spawn/general-browser.ts` supplies one `McpDescriptor`, allowed tool pattern and channel-neutral instructions. It does not select WhatsApp, a seat flow, merchant or domain. Both current shared harness adapters (Claude and Codex) consume this descriptor contract; the parent integrates it into `packages/server/src/chat/harness-composition.ts`. Existing connector and profile authorization must run before admitting this additional descriptor.

## Admission and CLI contract

The caller supplies trusted launch inputs, never task bodies, page text, persona capabilities or arbitrary model arguments:

- `env.TM8_GENERAL_BROWSER=1` and `env.TM8_GENERAL_BROWSER_READONLY=1`. Either missing or any other value returns `null`, even if configuration is present.
- Exact `sessionId`, `ownerId`, assigned `taskIds` and approved `binding: {sessionId, ownerId, taskId, allowedHosts}`. No implicit first-task fallback. DNS host policy is explicit, nonempty and cannot be `*` or an IP literal.
- An absolute `configPath` naming private approved remote configuration and its pinned 64-hex `configSha256`. This helper validates its shape; it does not read it or certify file permissions or authorization.
- Optional `cwd` and a trusted installed `cliPath` override.

The descriptor is named `browser`; it runs Node with `[packages/mcp/dist/browser/cli.js, serve-remote]`. Its private environment carries only `TM8_GENERAL_BROWSER`, `TM8_GENERAL_BROWSER_READONLY`, `TM8_BROWSER_CONFIG_PATH`, `TM8_BROWSER_CONFIG_SHA256`, `TM8_BROWSER_TASK_ID`, `TM8_BROWSER_ALLOWED_HOSTS` (JSON), `TM8_BROWSER_SESSION_ID` and `TM8_BROWSER_OWNER_ID`. It carries no browser endpoint credential in argv or instructions. The CLI must reject configured public origins outside the launch-pinned allowed hosts. It must load approved configuration and revalidate the binding using an authoritative server/gateway check before constructing the remote runtime. Matching ids in a model-writable file are not authentication. An absent resolver must fail closed.

The approved configuration/CLI must supply the runtime's endpoint URL, credential headers, exact allowed endpoint origins, public navigation origins and genuine gateway public-DNS/private-IP egress enforcement. The helper is not that gateway and its DNS host validation does not prove network isolation. Existing BrowserGuard and profile/connector approvals remain required. No persisted connector flag is changed.

## Worker hooks and current limits

`ResolvedLaunchConfig.generalBrowser` is an optional trusted surface. `buildAgentCommand` and `buildCodexArgs` include its command/args while excluding private environment values; Codex receives the required environment variable names. `composeEnv` accepts the surface as its final optional argument and passes its browser environment. `composeManifest` appends only instructions to the prompt. `SpawnServiceOptions.generalBrowserProvider(auth, context)` is the explicit trusted composition seam. SpawnService calls it with current graph-resolved session, space, teammate, task ids, cwd and resume state after token mint on both initial launch and resume, then sets the validated surface on the launch and passes it to composeEnv. The provider must authorize the requesting identity/profile and issue protected, expiring, pinned configuration. Enabled flags with a missing provider, declined authorization or missing configuration fail closed; no task/persona field populates the surface. The production provider composition is not included in this lane. A trusted caller outside SpawnService must supply the same surface to each step after authorization. An unused helper or command without its private environment is not an enabled capability.

Claude and Codex worker launch hooks are implemented. Legacy Gemini and Hermes worker command paths currently have no MCP launch adapter: an attempted enabled browser launch explicitly refuses with the missing adapter and a Claude/Codex fallback. They are not silently advertised as working. General access for those legacy paths requires a separately reviewed adapter. The helper and shared descriptor are independent of chat origin; actual origin routing and server binding/configuration admission must be integrated and tested by their owner.

The staging runtime supports read-only navigation, snapshots and screenshots on approved public origins. Writes, authenticated accounts, bookings, saved-card execution and payments are unavailable until their respective authenticated isolation and approval boundaries exist. The session wiring does not implement a payment or secure capture service, launch a browser container, install a provider, change flags, or prove connectivity to a real endpoint.

## Result and decision instructions

Agents return concise results through the originating chat's existing reply route. Safe screenshots and merchant-issued QR images use existing file upload plus message attachment ids; a task attachment or local path alone does not send an image to chat. Screenshots must be checked for private data before delivery.

Use existing bridge ask choice/approval APIs where available. Paid actions require explicit prior approval for the fresh exact merchant/action, amount, currency and fees, with renewed approval if anything changes. The guard must still consume a valid approval at execution time. Passport/ID/card/OTP capture requires an existing authenticated secure no-save handoff link scoped to owner/task/purpose. Raw values must never enter model-visible chat or generic chat `one_time_input`. The no-save store does not itself supply that link.

Payment handoff may use only merchant-issued QR/link instructions or a saved-card capability already available and authorized; do not enable a vault, invent a link, or claim payment was implemented. A blocked flow names the exact missing capability, states what was completed and gives one actionable fallback. It should ask only the next necessary question.

## Verification

Run the local execution Vitest binary directly for `test/general-browser.test.ts`, `test/general-browser-manifest.test.ts` and existing harness/manifest tests. Avoid package-manager test wrappers that automatically install dependencies. Tests cover exact opt-in flags, missing config, owner/session/task mismatch, explicit host policy, both shared harness descriptor shapes, private config exclusion from prompts/argv, worker hooks, unsupported legacy harness refusal and origin attachment/secure ask/payment/failure guidance. They are fixture/unit evidence, not a live endpoint, secure capture, chat send or payment test.
