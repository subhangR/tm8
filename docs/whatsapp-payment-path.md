# WhatsApp payment-link path

Stacked on #1557 (`fix/wa-browser-unmet`). Implements option (a): an approved merchant payment link that the requester completes themselves. No real payment, deployment or vault enablement was performed.

## Implemented path and enforcement

1. Open the merchant's public checkout URL read-only. `browser_payment(action="review")` uses the fixed [checkout v1 reader](../packages/mcp/src/browser/payment-page.ts), not model-supplied selectors, prices, item descriptions or JavaScript. It requires one visible summary, one final total, currency, merchant, item summary, checkout ID, and same-origin HTTPS payment link. Subtotal after discounts + tax + shipping + fees must equal the final total in integer minor units. Missing/ambiguous/unsupported data stops the path with the failed capability named.
2. The server sends the exact merchant, origin, checkout ID, items and final inclusive total to the original requester's WhatsApp chat. The existing bridge choice door resolves the linked member from the provider sender; another group member cannot answer for them. The requester replies **1** to approve this one handoff, **2** to decline. This is a structured host-generated approval, not an agent-written approval prompt. The full permitted prompt is rendered; summaries exceeding 1,000 characters refuse rather than being truncated.
3. Immediately call `browser_payment(action="handoff")` and keep that tool call waiting for the trusted chat answer (at most the five-minute approval lifetime). The call resumes automatically; a pending answer does not end the agent turn. The trusted child reloads the reviewed checkout with a GET immediately before release. [PaymentHandoffs.release](../packages/server/src/browser/payment-service.ts) is the host enforcement point: it checks the live checkout binding, original requester/member/space/chat/inbound/job, trusted chat answer, expiry, and unspent state before the outgoing link notice. Economic binding includes merchant, merchant origin, exact minor-unit total, currency, checkout ID, item summary and full payment URL. A random 256-bit host-held capability has a five-minute lifetime from review; it cannot activate without the requester's answer. Capabilities never enter page text or model arguments/results. Outbox keys use their hashes. The capability is spent before link enqueue; concurrent calls, changed prices/carts, expiry, revocation and uncertain delivery cannot reuse it. A new review needs a new human answer.
4. The host delivers the merchant link to the original chat, quoting the original inbound. The requester opens it in **their own browser** and completes payment on the merchant/PSP page. Arbitrary merchant JavaScript remains disabled in the agent's Chromium. The requester's browser can run the merchant's normal checkout and 3DS/OTP/CAPTCHA flow; card/CVV/OTP never crosses this payment feature's chat, MCP, logs or storage. No card or OTP is requested through generic secure input for this path.
5. Immediately call `browser_payment(action="receipt")`; it waits up to five minutes, performing read-only GETs until merchant confirmation. The handoff notice tells the user to complete any challenge on the merchant/PSP page; the tool resumes automatically only when the merchant reports paid, or returns a specific blocker/timeout. It never submits a payment. Chat “done”, injected page prose and a challenge completion claim do not mark a checkout paid. The same economic binding must now have status `paid` and a non-private receipt. The host sends the confirmation number **verbatim** to the originating chat. The tool returns the same confirmation plus a screenshot with all input/select/contenteditable fields masked (or the entire body when private content is detected), saved through the existing screenshot recorder. The briefing instructs the agent to deliver that file via the existing chat image route and verify its delivery. A local file alone is not evidence of WhatsApp image delivery.

There is **no agent charge submit click/request** in option (a). The machine-gated effect is release of a payment link, not a charge. The host cannot revoke a link already opened by the requester or constrain a merchant's later price change in that external browser. The notice requires the requester to stop if the final merchant/PSP total differs. Enforcing the exact approved amount at the PSP's eventual submit, or proving an immutable PSP session, needs a separately reviewed merchant/PSP adapter and is **not implemented**. No label, prompt, GET method or checkout markup is claimed to prove arbitrary merchant semantics.

## Supported checkout v1 contract

This initial adapter supports server-rendered, public, stable checkout summaries explicitly exposing the following visible metadata. It does not guess a final total from arbitrary pages, click checkout buttons, create a cart, authenticate accounts or drive arbitrary merchant payment APIs. An existing final checkout URL is the entry point. The merchant must keep its ID and economic fields consistent when returning paid/challenge status at the same URL. A direct cross-origin PSP link, login-only receipt, changed receipt URL or site without this contract is explicitly unsupported. Merchant status is observed evidence, not an independently authenticated PSP webhook.

```html
<section data-tm8-checkout="v1" data-status="unpaid">
  <span data-tm8-merchant>Fixture Books</span>
  <span data-tm8-checkout-id>cart-42</span>
  <span data-tm8-item>1 × Fixture book</span>
  <span data-tm8-currency>USD</span>
  <span data-tm8-subtotal>10.00</span>
  <span data-tm8-tax>1.25</span>
  <span data-tm8-shipping>2.00</span>
  <span data-tm8-fees>0.50</span>
  <span data-tm8-total>13.75</span>
  <a data-tm8-payment-link href="/checkout/cart-42">Pay securely</a>
</section>
```

After completion the server renders `data-status="paid"` and a visible `<span data-tm8-receipt>RCPT-fixture-0042</span>`. During a challenge it may render `data-status="challenge"`. Values are validated before entering approval/receipt notices; private-looking values refuse rather than being echoed or rewritten. Public link capabilities are intentionally sent to the originating chat; payment credentials are never accepted. UGX is intentionally unsupported because its zero-decimal page parsing differs from the existing shared chat formatter; the adapter refuses rather than showing a different approved amount. The reader accepts explicit decimal components and the existing supported currency/minor-unit conventions, not ambiguous currency symbols. Supported codes: USD, INR, EUR, GBP, AED, QAR, SAR, SGD, JPY, AUD, CAD, CHF, OMR, KWD, BHD, KRW, VND, CLP, ISK, JOD, TND.

## Restart and uncertain outcomes

Before publishing a link, the journal fsyncs a boolean indicating a possible handoff. It stores no card, OTP, payment URL, grant or receipt. Server/bridge restart, and replacement of an unfinished browser child in the same chat, invalidate the old job/capabilities and queue a durable notice to its original requester. It says a delivered or uncertain link **may have led to a charge if the user completed it**, and directs them to merchant checkout/order history, the receipt and bank/PSP statement. It never automatically retries a submit. Pending approval alone never causes a charge. A process killed without a replacement cannot deliver a notice by itself; recovery happens on the existing host/bridge boot or next child start. Existing outbox retries keep the same notice key.

The user-completed checkout can outlive the agent session. After browser state is lost, verify on the merchant page before starting any fresh payment. Memory-only grants are never reconstructed from a journal or a chat “yes”.

## Configuration and decisions

Tharak confirmed the public and capture origin is **https://tm8.sh**. These are the exact intended environment lines:

```dotenv
TM8_PUBLIC_ORIGIN=https://tm8.sh
TM8_BROWSER_CAPTURE_ORIGIN=https://tm8.sh
```

The live production `TM8_PUBLIC_ORIGIN` value **could not be read from this workspace**. It must equal the capture value exactly. A mismatch keeps secure entry unavailable by design; startup diagnostics name both configured values. Matching values must be an exact HTTPS origin, without a path, trailing slash or credentials. Existing tests use `https://tm8.sh`. No environment value was changed here.

The existing `TM8_BROWSER_SIMPLE=1` and `TM8_BRIDGE_ASKS=1` capabilities are required for this payment-link path; both retain their existing off defaults. Capture is a separate capability: user-completed merchant payment does not require tm8 to capture card/OTP. Missing requester-bound host/chat approval refuses explicitly.

Decisions still needed before any live rollout:

- Verify the live origin values equal the two lines above; separately authorize any deployment/configuration change. This PR performs none.
- Choose and review the first merchant integration exposing checkout v1, including stable public receipt lookup, final price semantics, payment-link handling in group chats and link lifetime. No real merchant compatibility is claimed by the fixture.
- If exact-amount enforcement must extend to the user's external submit after handoff, choose a PSP with an immutable amount-bound expiring session and review its adapter. This PR does not add one.
- Vault-added cards, vault request-link/fill and Link wallet mint-per-checkout are **not implemented**. Vault remains disabled. No new saved-card/secret capability is advertised.

## PASS/FAIL table

All PASS results below are fixture-scoped. Fake Chromium/Page, fake merchant/PSP and loopback HTTP are used; no real card, payment, browser launch, live WhatsApp delivery or live merchant is exercised.

| Requirement | Result | Evidence and limits |
|---|---|---|
| Read-only checkout, exact final amount/currency/merchant/items | PASS (v1) | P1/P8/P11: 10.00 subtotal + 1.25 tax + 2.00 shipping + 0.50 fees = **13.75 USD**. Missing/duplicate/inconsistent data refuses. Arbitrary merchant extraction is unsupported. |
| Single-use, short-lived approval bound to checkout and requester/chat | PASS (handoff) | P2–P4/P12/P13: pending, expiry, changed merchant/origin/cart/items/currency/total/link, concurrent consume, revocation, and uncertain delivery. Grant is host-held; only its bound choice response activates it. |
| Secure payment actually completes | PASS (fake PSP, user handoff) | P8: one manual fake-PSP payment, then fake challenge and paid receipt. No agent submit. Vault/wallet/direct cross-origin PSP adapters unavailable. |
| Host enforcement and JS-disabled coexistence | PASS (link release); unavailable for agent submit | P8/P9: live GET refresh + host guard before link delivery; JavaScript and mutation routes stay blocked. User's own checkout browser completes normally. External PSP submit amount enforcement is not implemented. |
| Challenge handoff and resume | PASS (fixture) | P8: the receipt tool stays pending through the challenge and resumes automatically only when the merchant renders paid. No OTP or trusted-user-secret capture is used. |
| Receipt verbatim + masked screenshot | PASS (tool/notice fixture) | P6/P8: `RCPT-fixture-0042` in chat notice and tool; screenshot image and saved file with input mask. Mask arguments asserted against canned PNG, not rendered pixels. Live WhatsApp image delivery unverified; existing image-route acceptance covers serialization separately. |
| Specific failure, changed price stops/re-asks | PASS | P3/P9/P11/P13: changed checkout invalidates grant even if restored; unsupported metadata names blocker. |
| Only original group requester approves | PASS (host/adapter fixture); existing PG guard retained | P4 + configured adapter test bind original member/requester/chat. Existing `bridge-asks.pg.test.ts` covers guest/foreign-member refusal at provider inbound and taskless choices; hosted CI must validate PostgreSQL behavior. |
| Page injection cannot approve or pay | PASS (fixture) | P10: injected “YES”, model-supplied token/approval/card args cannot activate handoff; no submit tool/JS route opens. |
| Restart and unknown charges, no submit replay | PASS (journal fixture) | P5/P12/P14: uncertain delivery and replacement child; possible charge notice, explicit merchant/receipt/statement verification, lost grants, no auto-submit. |
| Confirmed origin and mismatch diagnostic | PASS (unit) | `capture-origin.test.ts`: exact tm8.sh match accepted, differing values named, HTTP/path/trailing slash/credentials refuse. Live config not inspected. |

## Test-first evidence and reproduction

The initial tests were run before production edits on #1557 head `e77ef025f38d888bb3977ed15fbda0820584baf6`: **12 failed**, for the missing host payment methods and model tool. [Baseline log](evidence/wa-payment-2026-12-05/baseline.log). The fake merchant/PSP end-to-end suite and additional race/display tests were added during implementation; they are not represented as having run before the initial production edits. A subsequent test-first regression for automatic approval/challenge resume recorded **2 failed / 2 passed** before the resume correction: [resume red log](evidence/wa-payment-2026-12-05/resume-red.log).

```sh
bun run build
packages/mcp/node_modules/.bin/vitest run \
  packages/mcp/test \
  packages/server/test/browser \
  packages/server/test/bridges/asks/answer.test.ts \
  packages/execution/test/general-browser*.test.ts \
  packages/contract/test/payment-checkout.test.ts
node_modules/.bin/tsc -p packages/mcp/test/simple-runtime/tsconfig.json --noEmit
```

The currency-refusal regression also ran red before the fix: [1 failed / 10 passed](evidence/wa-payment-2026-12-05/currency-red.log).

Current targeted run: **275 passed / 1 opt-in real-browser probe skipped**. Core build passes. Final evidence and PR CI status are linked from the task/PR receipt. Existing dependencies were linked from the prepared workspace cache; no package install, deployment/restart, real secret/card, spend, vault enablement, merge, protection change or force-push was performed.
