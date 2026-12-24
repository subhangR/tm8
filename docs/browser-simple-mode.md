# Simple local browser mode

> Written for our own server. To switch the browser on for yours, follow [Set up the browser](FEATURES.md#set-up-the-browser).
> Do not copy the `sysctl` line below: it weakens a protection of the whole computer.

This follow-up to #1545 makes ordinary public browsing available to authenticated worker and WhatsApp chat sessions, including chats with no task attachment. It uses a new disposable local Chromium profile for each browser child. It needs no broker, private launch JSON, remote service or separate proxy. It is off unless `TM8_BROWSER_SIMPLE=1` is set by the trusted server operator. Normal session, model, profile and connector admission still applies. Supported launch harnesses are Claude and Codex; this does not introduce a new custom-command harness.

The browser supports navigation, snapshots, clicks, non-sensitive typing, selection, keyboard navigation and masked screenshots with JavaScript enabled. It exposes host-held element refs, not arbitrary selectors, JavaScript evaluation, network readers, uploads or downloaded files. Safe screenshot results include a local file path for the existing file-upload/chat-attachment pipeline. Sending a path alone does not deliver an image to WhatsApp.

## Full mode (owner decision, 2026-12-07)

Website JavaScript now runs (`javaScriptEnabled: true`) and the request filter no longer limits
methods or resource types: scripts, XHR/fetch and POST all go through. What every request still
passes is `checkPublicDestination` - the lexical host check plus the DNS-answer check - and
`host.authorize()`, memoised for a second so a script-heavy page does not mean one authorize
round-trip per subresource. Loopback, private, link-local, carrier-NAT and cloud-metadata
destinations are refused, including the page's own `fetch`.

Submitting is free: `BrowserGuard` is constructed with `freeKinds: ['submit']`, so a native submit
control or Enter in a form needs no approval token. Everything else `classifyControl` recognises -
pay, checkout, book, check-in - stays gated, and in SIMPLE mode `readOnly` refuses gated actions
outright, pointing the agent at `browser_payment`. The sentence below about gated implicit Enter
describes the pre-full-mode behaviour and no longer applies to ordinary submission.

Unchanged: the secure no-save handoff for passport/ID, card, password and OTP, whole-page masking
once a private entry has happened (proven against real Chromium while the site's own script echoes
the field back into page text), the payment-link flow where the user pays in their own browser,
`chromiumSandbox`, `acceptDownloads: false`, blocked service workers, a fresh empty profile per
child, and requester binding. WebSocket routing is not intercepted and dialogs are still dismissed.

## Merge and server checklist

1. Merge independent reminders #1548, then merge #1545 using **Create a merge commit** (do not squash). Retarget #1554 from `feat/whatsapp-seat-agent` to `main` after #1545 lands, then merge #1554 using **Create a merge commit**. A squash merge of #1545 creates conflicts in seven files on this stacked branch; preserving its history avoids those conflicts. #1545 already contains the selected work from #1546, #1547, #1549 and #1550–#1553; do not merge those branches again. Tharak merges and deploys; this task does neither.
2. Deploy the merged source through the existing operator checkout, staging first and then prod: `./deploy/utho/deploy.sh staging main` and `./deploy/utho/deploy.sh prod main`. These existing scripts build, migrate and restart the selected environment, with the normal production confirmation. Canonical production checkout is `/opt/tm8/prod`, service `tm8-prod`, health port `17777`.
3. On the server, install the browser matching the pinned `playwright-core@1.58.2`, **as tm8**, using the deployed package's CLI:

   ```sh
   sudo -u tm8 -H node /opt/tm8/prod/packages/mcp/node_modules/playwright-core/cli.js install chromium --no-shell
   ```

   This installs regular Chromium revision 1208 in tm8's cache. The runtime explicitly chooses regular Chromium, so no headless-shell install is needed. Do not substitute a cached browser from another Playwright revision. Check the deployed package remains pinned before running this recipe after future upgrades.
4. If shared libraries are missing, the exact owner-run root command, using that same pinned CLI, is:

   ```sh
   sudo node /opt/tm8/prod/packages/mcp/node_modules/playwright-core/cli.js install-deps chromium
   ```

   This is the pinned equivalent of `sudo npx playwright@1.58.2 install-deps chromium`: it installs OS libraries, fonts and supporting Xvfb packages through apt. It does not install the browser binary or enable user namespaces. [Playwright's dependency documentation](https://playwright.dev/docs/browsers#install-system-dependencies) distinguishes these installations.
5. Chromium always launches with `chromiumSandbox:true`; there is no no-sandbox fallback. Check user namespaces as the service user:

   ```sh
   sudo -u tm8 -H unshare -Ur true
   ```

   On the inspected Ubuntu host, user namespaces were enabled generally, but AppArmor restricted unprivileged namespaces and this check failed with EPERM. If it still fails for that reason, the **single owner approval command**, not run by this task, is:

   ```sh
   sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0
   ```

   This relaxes Ubuntu's AppArmor user-namespace restriction host-wide until reboot; it does not disable Chromium's sandbox. A scoped AppArmor profile is a narrower alternative. This command is specific to the observed Ubuntu restriction, not a promise to fix every namespace failure. [Chromium's official guidance](https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md) describes both approaches. Do not run the agent as root or add `--no-sandbox`.
6. In root-owned `/etc/tm8/prod.env`, set these exact values (no broker/config JSON):

   ```dotenv
   TM8_BROWSER_SIMPLE=1
   TM8_BROWSER_EXECUTABLE_PATH=/home/tm8/.cache/ms-playwright/chromium-1208/chrome-linux64/chrome
   ```

   Keep vault and seat fixture flags off. Simple mode takes precedence over the older broker-backed general mode and does not read its node configuration. Worker/session/owner values come from trusted launch code; do not add fabricated task IDs to the env file. To disable simple mode, set `TM8_BROWSER_SIMPLE=0` and restart.
7. Before the chat test, run the fixed non-airline read-only diagnostic from deployed code, without changing service flags:

   ```sh
   cd /opt/tm8/prod
   sudo -u tm8 -H env TM8_BROWSER_SIMPLE=1 TM8_BROWSER_EXECUTABLE_PATH=/home/tm8/.cache/ms-playwright/chromium-1208/chrome-linux64/chrome node tools/rigs/browser-simple-probe.mjs
   ```

   Success must print `PASS` and a private receipt directory containing Example Domain's PNG and a receipt written after browser cleanup. Failure exits nonzero and prints `BLOCKED/FAIL`; do not call it proven. Then activate the changed service environment:

   ```sh
   sudo systemctl restart tm8-prod
   sudo systemctl is-active tm8-prod
   curl --fail --silent --show-error http://127.0.0.1:17777/health
   ```
8. Start a fresh WhatsApp agent turn, without attaching a task, and send:

   > Open https://www.goindigo.in/ in the browser. Read-only: report the page title and main heading, and send a screenshot here. Do not open my booking, log in, enter personal details, change a seat or pay.

   Verify the reply contains observed page information and an actual image attachment, not a claimed success or only a local path. A CAPTCHA or site refusal should produce the exact blocker and the airline link as fallback. Example Domain proof does not establish IndiGo compatibility or a real seat change. No real booking was used in tests.

One-line operator checklist: **merge #1548 → #1545 with a merge commit → retarget #1554 to main → #1554 with a merge commit; deploy/build; install pinned Chromium + missing OS dependencies; approve namespace change only if needed; run Example Domain probe; set the two env values; restart tm8-prod; check health; send the read-only WhatsApp prompt and verify its image.**

## Privacy, approvals and practical limits

Private fields (passport/ID, password, card, OTP and related labels/autocomplete) refuse typed values before recording. All inputs, selects, textareas and editable regions are masked in screenshots and removed from snapshots. Recognizable private text in body/title/control labels is suppressed; private page markers conservatively mask the whole body, including when a label and value are separated by whitespace or a newline. This can hide an otherwise harmless page mentioning private details. URL observations/evidence contain origins only. Raw secrets must never be supplied through chat, tool arguments, screenshots or logs. Secure input requires an already implemented authenticated no-save handoff; this mode does not invent a link or enable vault access.

The existing canonical single-use approval verifier remains the commit boundary. Fresh DOM refs determine classified submit/pay/book/check-in controls; changing the agent's target description does not override them. Implicit Enter submissions are gated, except explicit search inputs. Type first, then press Enter in a separate tool call so review sees the resulting form. Multiple distinct visible amounts now refuse before token consumption because a matching subtotal does not establish the exact payable total. After token consumption the observed page is reread; a changed review refuses execution with the token remaining spent. Taskless chats have session scope for ordinary interaction, not a fabricated task approval: when a real task-bound verifier is absent, classified commits stop at review/handoff. No payment QR generator or saved-card executor is introduced. Only merchant-issued QR/links may be returned through existing safe attachment paths.

Control classification and page redaction use semantics and patterns, not proof of arbitrary website JavaScript. Ordinary navigation, clicking or typing can have effects on some sites (including onchange/GET handlers). Do not treat simple mode as a transaction sandbox, or use it to bypass the requirement for explicit approval. A fresh profile has no saved login/card state. Downloads, extra pages, service workers, WebSockets and private field entry are blocked.

Public URL and DNS preflight reject loopback, private, link-local and metadata destinations. Chromium resolves again, so this is best-effort defense, not DNS-rebinding-proof egress isolation. Direct JavaScript-enabled Chromium is a deliberate operator choice for a trusted local agent, not a hardened multi-tenant boundary. No separate proxy/broker is required or claimed. OS processes running as the same user remain within the same host trust boundary. Browser context cleanup and profile deletion are attempted independently; cleanup failure stays failed on repeated close.

## Evidence

The implementation has fake-browser, guard, launch-surface and registry tests; these are not a real browser session. On this host the actual opt-in sandboxed launch and fixed public probe both failed before navigation. The pinned regular binary was absent; the different cached binary had missing libraries, and the unprivileged namespace check failed. No install, sysctl, container start, production restart, real booking or spend was performed by this follow-up. The earlier failed local attempt remains recorded in [seat browser evidence](whatsapp-seat-browser-evidence.md). Successful real browsing remains an operator verification step until a `PASS` receipt exists.
