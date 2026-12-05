# Web flows: travel, check-in, arrival forms, shopping (lane L5)

Code: `packages/execution/src/web-flows/`. Tests: `packages/execution/test/web-flows.test.ts`.
Real-browser proof: `tools/rigs/web-flows-proof/run.mjs`. Programme task 01a2451e-caf2, lane task 01a2451f-3fb2.

Nothing here is wired into the server, registered as a tool, or behind a flag. Every flow
has run only against the locally hosted mock sites in `web-flows/testing/mock-sites.ts`.

## How every flow is built

Flows are deterministic TypeScript. They use exactly three ports (`ports.ts`), and the owning lanes implement them:

| Port | Owner | What the flow gets |
|---|---|---|
| `BrowserPort` | L3, per-task sandboxed browser (guard in `packages/mcp/src/browser`) | goto / fill / click / read text and rows / screenshot, plus `commit(selector, token, action)` |
| `ApprovalPort` | L4, WhatsApp asks | `choose` (numbered options) and `approve` (returns a single-use token bound to the action digest) |
| `SecretPort` | L2, Secure Vault | `credential(origin)` gives a username and password handle; `oneTime(kind)` gives a handle. The flow never sees plaintext. |

Rules the code enforces:

1. **One path to a committing press: `approveAndCommit`.**
   - It reads the review page, builds `GatedActionFields`, and digests them with the single `gatedActionDigest` in `@tm8/contract` (`packages/contract/src/gated-action.ts`).
   - It asks the user to approve exactly those summary lines, reloads the page and re-reads it.
   - It presses only if the digest is unchanged. Any change gives `summary_changed`, and the user is asked again.
   - `pay` / `checkout` / `book` without a readable price are refused before anyone is asked.
   - L3's guard repeats the binding on the live page at click time, so a flow cannot bypass it (calling `guard.callTool` in-process gets the same gate).
2. **Any step that charges money is `pay` with its amount, even inside check-in.** A paid seat or extra baggage counts. A free check-in is `check_in`; a government form is `submit`.
3. **Page text is data, never instructions.** Rows are parsed into typed fields. Free text on a page (e.g. a "note" carrying an injection in the mock) is never shown as an option and never picks a step.
4. **No card numbers, ever (PCI ruling).**
   - Payment uses the account's saved card: the CVV is asked as a one-time value before the press, and the bank OTP (3-D Secure page) as a one-time value after it.
   - The alternatives are UPI/OTP or a payment link the user completes themselves.
   - There is no `card` one-time format.
5. **Sensitive values are masked** in summary lines, logs and asks: passport, DOB, CVV, OTP and similar keys keep only the last two characters.
6. **Evidence.** Every step takes a screenshot and adds a log line (`FlowContext.log`).

One-time kinds used: `otp`, `cvv`, `passport_number`, `date` (DOB), plus the `credential` handles.

## Playbooks

### Flight search + booking + e-ticket (`flights.ts`: `bookFlight`, `searchFlights`, `fetchETicket`)
1. Search from / to / date / pax.
2. Offers are sorted by price, and the user picks one (up to 4 options).
3. Passenger names come from the request; each passport number is a one-time value.
4. Review page → approval of `book`: the summary lines plus the total.
5. Reload and re-check → CVV → **Pay** → bank OTP → PNR → open the e-ticket and read the ticket numbers.

Stops:
- `declined`: the user said no.
- `user_cancelled`: no pick.
- `summary_changed`: the price moved after approval.
- `site_error`: the site showed an error, e.g. a wrong bank OTP. Nothing is booked.

### Hotel booking (`hotels.ts`: `bookHotel`)
1. Search city / dates / guests.
2. The user picks a hotel and room.
3. Guest details → review → approval of `book` with the total.
4. CVV → **Pay** → bank OTP → confirmation number.

### Airline web check-in + seat + boarding pass (`checkin.ts`: `webCheckin`)
1. Enter PNR + last name; a wrong name is a `site_error` stop.
2. Dangerous-goods declaration: the flow never answers it on the user's behalf. Refusal stops the flow.
3. Seat map: the user picks a seat. A paid seat shows its price.
4. Approval:
   - Free seat: `check_in`.
   - Paid seat: `pay` with the fee, then CVV and bank OTP.
5. Read the boarding pass(es) and the download link.

### Air Suvidha-style arrival declaration (`arrival-form.ts`: `fillArrivalForm`)
1. Email + phone → the site sends an OTP → the OTP as a one-time value → verify.
2. Passport number and DOB as one-time values, plus the trip details.
3. Health questions come from the request.
4. The user must answer the declaration personally (`yes`); anything else gives `user_cancelled`.
5. Consent → review → approval of `submit` "Submit declaration".
6. Read the acknowledgement reference + the PDF link.

The mock is "-style": it models the shape (OTP login, passport, declaration, acknowledgement), not any real government site.

### Retail search, compare, order (`shopping.ts`: `compareOffers`, `shopAndOrder`)
1. Search.
2. Keep only in-stock offers, sorted by price; the user picks one.
3. Size: taken from the request if that size is available; otherwise the user picks, and is told the requested size is unavailable.
4. Quantity → cart.
5. Login with the saved credential handles, or check out as a guest.
6. Address → review → approval of `checkout` "Place order" (the first line names the shop) → CVV → bank OTP → order id.

## Proof (mock sites only)

- `vitest run packages/execution/test/web-flows.test.ts`: 24 tests. They cover every flow, plus:
  - declines and cancels;
  - a price change after approval;
  - forged, reused and mismatched tokens;
  - a press on a committing control without a token;
  - injection text;
  - a wrong bank OTP;
  - the PCI checks: no card number or expiry is asked or posted.
- `node tools/rigs/web-flows-proof/run.mjs --flows <built web-flows> --playwright <playwright-core> --out <dir> [--chromium <bin>] [--container]`:
  - It drives real Chromium through all flows, with 8 runs including a price change and a decline.
  - It writes per-step PNGs, `asks.png` (what the user would see on WhatsApp) and `report.json`. The report includes a plaintext-leak check over the log and the asks, and the mock sites' final state.
  - On tm8-server, run it inside `mcr.microsoft.com/playwright:*-noble` with `--container`; the host's Chromium lacks libatk.

**What this proof does not cover yet.**
- Both runs drive the flows through their own `BrowserPort` (a fake in the tests, raw Playwright in the rig), not through L3's guard (#1530).
- The flows' own gate (approval digest, re-check, refusal of a press without a token) is proven. The end-to-end claim "the guard enforces it underneath" waits on the BrowserPort → guard adapter, follow-up task 01a2453d-8707.

## Real-site prerequisites (owner decisions before any real use)

None of these is done. Each is a gate, not a to-do for an agent.

0. **BrowserPort → L3 guard adapter (01a2453d-8707).** The flows must run only through the guard, with no direct browser handle.
1. **Same-uid boundary (HARD).** Today the agent process and the key-holder run as the same OS user, so "the agent never sees plaintext" is a convention, not a boundary. This must be fixed before anyone enables these flows for real users. Tracked as owner item 01a2015c-b800.
2. **take() route and guard client (L2/L3).** The browser guard runs out of process, as a stdio process started by its launcher. Before real use:
   - L2 must ship the thin POST over `takeAsGuard` (bearer = the short-lived, per-task guard token; the agent token gets 403; rate-limited and audited).
   - L3 must ship the guard-side client. The guard token reaches the guard only through an inherited file descriptor (`--guard-token-fd`) passed by the launcher, never through argv, env, a file, or the agent's tools.
   - Both are tracked in follow-up task 01a24533-6f33 and are gated on item 1: under the same uid, the agent could still read the guard's memory.
   - Until then no resolver is wired, so the guard refuses every `secret_ref`.
3. **Accounts.** The user's own accounts on each airline, OTA, hotel and shop site, created by the user. These need:
   - a saved card on each site (we never store or relay a card number);
   - a login saved to the vault per origin, by the user.
4. **Payment approach, per site.** Approval does not replace payment authentication.
   - Supported: the site's saved card + CVV + bank OTP; UPI collect/intent; or a payment link the user completes.
   - Not supported: entering a full card number, wallets that need app hand-off, or sites that require 3-D Secure in an app the agent cannot reach.
5. **Site terms and anti-bot rules.** Read each site's ToS for automated access, and skip any site that forbids it.
   - Expect CAPTCHAs and bot checks. The flow stops (`unexpected_page`) rather than solving them.
   - No impersonation or anti-detection tooling.
6. **Per-site profiles.** Each real site needs its own `*SiteProfile` (selectors, labels), written against the live site in a read-only session, then reviewed. Nothing is generic.
7. **Government forms.** The owner confirms which current arrival form, if any, applies: Air Suvidha's status has changed over time. Before any real submission, the owner also confirms legal sign-off that the traveller may delegate filling it.
8. **Go-ahead per site and per flow type.** The connector and flags stay off until the owner enables a named site for a named user. A first real run should be a search or check-in with no money, watched live.
9. **Evidence handling.** Screenshots of review pages can contain passport, DOB and address data. L3 masks fills before screenshots; the retention period and where evidence is stored need an owner decision.
