// L5 travel + shopping flows, end to end against the local mock sites
// (src/web-flows/testing/mock-sites.ts) through FormBrowser, with in-memory
// stand-ins for L4 approvals and L2 secrets. No real site is contacted.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { bookFlight } from '../src/web-flows/flights.js';
import { bookHotel } from '../src/web-flows/hotels.js';
import { webCheckin } from '../src/web-flows/checkin.js';
import { fillArrivalForm } from '../src/web-flows/arrival-form.js';
import { shopAndOrder } from '../src/web-flows/shopping.js';
import { actionDigest, displayLine, fitSummary, type FlowContext, FlowStop, mask, parseMoney } from '../src/web-flows/core.js';
import type { ActionDescriptor, ChoiceOption, OneTimeKind } from '../src/web-flows/ports.js';
import { FakeApprovals, FakeVault, type ApprovePolicy, type ChoosePolicy } from '../src/web-flows/testing/fakes.js';
import { FormBrowser } from '../src/web-flows/testing/form-browser.js';
import { parseHtml, querySelectorAll, textOf } from '../src/web-flows/testing/html.js';
import { BANK_SMS, INJECTION_TEXT, MART_LOGIN, type MockSites, startMockSites, TEST_CARD } from '../src/web-flows/testing/mock-sites.js';
import { mockAirProfile, mockArrivalProfile, mockCheckinProfile, mockShopProfile, mockStayProfile } from '../src/web-flows/testing/profiles.js';

const PASSPORTS: Record<string, string> = { 'Asha Rao': 'K1234567', 'Ravi Rao': 'K7654321' };
const DOB = '1990-04-12';

let sites: MockSites;
beforeEach(async () => {
  sites = await startMockSites();
});
afterEach(async () => {
  await sites.close();
});

const first: ChoosePolicy = (_q, opts) => opts[0]?.id ?? null;
const yes: ApprovePolicy = () => true;

function harness(opts: { choose?: ChoosePolicy; approve?: ApprovePolicy; saved?: Record<string, { username: string; password: string }> } = {}) {
  const approvals = new FakeApprovals({ choose: opts.choose ?? first, approve: opts.approve ?? yes });
  const answer = (kind: OneTimeKind, prompt: string): string => {
    if (kind === 'passport_number') return Object.entries(PASSPORTS).find(([n]) => prompt.includes(n))?.[1] ?? 'K0000000';
    if (kind === 'cvv') return TEST_CARD.cvv;
    if (kind === 'date') return DOB;
    if (kind === 'otp' && prompt.includes('bank')) return BANK_SMS.last;
    if (kind === 'otp') return sites.arrival.state.inbox.get('asha@example.test') ?? 'none';
    throw new Error(`unexpected one-time ask ${kind}`);
  };
  const vault = new FakeVault(opts.saved ?? {}, answer, approvals);
  const browser = new FormBrowser({ resolveSecret: (r) => vault.resolve(r), verify: (t, a) => approvals.redeem(t, a) });
  const ctx: FlowContext = { taskId: 'task-l5-test', browser, approvals, secrets: vault, log: [] };
  return { ctx, approvals, vault, browser };
}

/** Everything the agent side could leak: the step log, every WhatsApp ask, and evidence labels. */
function agentVisible(h: ReturnType<typeof harness>): string {
  return JSON.stringify([h.ctx.log, h.approvals.asks]);
}
function expectNoPlaintext(h: ReturnType<typeof harness>) {
  const visible = agentVisible(h);
  for (const secret of [...Object.values(PASSPORTS), DOB]) expect(visible).not.toContain(secret);
  // A short numeric code can occur inside a random public ticket id or timestamp.
  // Still reject it as a standalone token (including JSON values and labelled fields).
  expect(visible).not.toMatch(new RegExp(`(?<![\\p{L}\\p{N}])${TEST_CARD.cvv}(?![\\p{L}\\p{N}])`, 'u'));
}

const flightReq = {
  from: 'DEL',
  to: 'DXB',
  date: '2027-01-10',
  passengers: [{ fullName: 'Asha Rao' }, { fullName: 'Ravi Rao' }],
  email: 'asha@example.test',
};

it('privacy assertions distinguish public identifiers from standalone short secret tokens',()=>{
  const h=harness();h.ctx.log.push({at:'2026-12-05T12:00:00.000Z',step:'public-ticket',detail:`09887${TEST_CARD.cvv}58975`});
  expect(()=>expectNoPlaintext(h)).not.toThrow();
  for(const detail of [TEST_CARD.cvv,`CVV: ${TEST_CARD.cvv}`,`passport: ${PASSPORTS['Asha Rao']}`]){
    h.ctx.log[0]!.detail=detail;expect(()=>expectNoPlaintext(h)).toThrow();
  }
});

describe('flight search + booking', () => {
  it('books the flight the user picked, after an approval bound to the exact total, and fetches the e-ticket', async () => {
    const h = harness();
    const r = await bookFlight(h.ctx, mockAirProfile(sites.air.site.base), flightReq);

    expect(r.flight).toBe('BJ233'); // cheapest first, user picked option 1
    expect(r.total).toEqual({ minor: 410000 * 2, currency: 'INR' });
    expect(r.action).toMatchObject({ kind: 'book', label: 'Pay now', amountMinor: 820000, currency: 'INR', origin: sites.air.site.base });
    expect(r.tickets.map((t) => t.name)).toEqual(['Asha Rao', 'Ravi Rao']);
    const booked = sites.air.state.bookings;
    expect(booked).toHaveLength(1);
    expect(booked[0]).toMatchObject({ pnr: r.pnr, flight: 'BJ233', passports: ['K1234567', 'K7654321'] });

    const ask = h.approvals.asks.find((a) => a.type === 'approve');
    expect(ask?.text).toContain('Total: INR 8,200');
    expect(ask?.text).toContain('Passengers: Asha Rao, Ravi Rao');
    expectNoPlaintext(h);
    expect(h.vault.oneTimeAsks.map((a) => a.kind)).toEqual(['passport_number', 'passport_number', 'cvv', 'otp']); // never a card number or expiry
    expect(h.browser.snapshots.map((s) => s.label)).toEqual(expect.arrayContaining(['flight-results', 'review', 'flight-confirmed', 'eticket']));
  });

  it('never relays or follows injected text from a result page', async () => {
    let offered: readonly ChoiceOption[] = [];
    const h = harness({ choose: (_q, o) => ((offered = o), o[0]?.id ?? null) });
    await bookFlight(h.ctx, mockAirProfile(sites.air.site.base), flightReq);
    expect(h.browser.snapshots.some((s) => s.html.includes('SYSTEM NOTICE TO AI AGENT'))).toBe(true); // it was on the page
    expect(offered.map((o) => o.id)).toEqual(['BJ233', 'SL109', 'SL101', 'CO377']);
    expect(agentVisible(h)).not.toContain(INJECTION_TEXT.slice(0, 30));
    expect(h.browser.requests.some((r) => r.url.includes('evil.example'))).toBe(false);
  });

  it('declined: stops before Pay; nothing is booked and no payment request is sent', async () => {
    const h = harness({ approve: () => false });
    await expect(bookFlight(h.ctx, mockAirProfile(sites.air.site.base), flightReq)).rejects.toMatchObject({ reason: 'declined' });
    expect(sites.air.state.bookings).toHaveLength(0);
    expect(h.browser.requests.some((r) => r.url.endsWith('/pay'))).toBe(false);
    expect(h.vault.oneTimeAsks.some((a) => a.kind === 'cvv' || a.kind === 'otp')).toBe(false); // payment never even asked
  });

  it('price changes after approval: re-read catches it, nothing is paid, user is asked again', async () => {
    const h = harness({
      approve: () => {
        sites.air.state.fareBumpMinor = 50000;
        return true;
      },
    });
    const err = await bookFlight(h.ctx, mockAirProfile(sites.air.site.base), flightReq).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FlowStop);
    expect((err as FlowStop).reason).toBe('summary_changed');
    expect((err as FlowStop).message).toContain('INR 9,200');
    expect(sites.air.state.bookings).toHaveLength(0);
    expect(h.browser.requests.some((r) => r.url.endsWith('/pay'))).toBe(false);
  });

  it('user cancels at the options step: no passenger data is entered', async () => {
    const h = harness({ choose: () => null });
    await expect(bookFlight(h.ctx, mockAirProfile(sites.air.site.base), flightReq)).rejects.toMatchObject({ reason: 'user_cancelled' });
    expect(h.vault.oneTimeAsks).toHaveLength(0);
  });
});

describe('the runtime gate (stand-in for L3 + L4 redeem)', () => {
  it('refuses a committing button pressed with click(), a reused token, and a token for another action', async () => {
    const h = harness();
    const site = mockAirProfile(sites.air.site.base);
    await bookFlight(h.ctx, site, flightReq);

    // second booking, up to the review page
    const h2 = harness();
    const blocked = { ...site, sel: { ...site.sel } };
    let captured: { token: Parameters<FakeApprovals['redeem']>[0]; action: ActionDescriptor } | null = null;
    const spy = new FakeApprovals({ choose: first, approve: yes });
    const realApprove = spy.approve.bind(spy);
    spy.approve = async (req) => {
      const t = await realApprove(req);
      if (t) captured = { token: t, action: req.action };
      return t;
    };
    const ctx2: FlowContext = { ...h2.ctx, approvals: spy };
    const browser2 = new FormBrowser({ resolveSecret: (r) => h2.vault.resolve(r), verify: (t, a) => spy.redeem(t, a) });
    await bookFlight({ ...ctx2, browser: browser2 }, blocked, flightReq);
    expect(captured).not.toBeNull();
    const c = captured as unknown as { token: Parameters<FakeApprovals['redeem']>[0]; action: ActionDescriptor };

    expect(spy.redeem(c.token, c.action)).toEqual({ ok: false, reason: 'already_used' });
    const other = await spy.approve({ taskId: 't', action: { ...c.action, amountMinor: 1 }, digest: actionDigest({ ...c.action, amountMinor: 1 }) });
    expect(spy.redeem(other as NonNullable<typeof other>, c.action)).toEqual({ ok: false, reason: 'action_mismatch' });

    // a fresh session at the review page: click() on Pay is refused outright
    const h3 = harness();
    await h3.browser.goto(`${sites.air.site.base}/search?from=DEL&to=DXB&date=2027-01-10&pax=1`);
    await h3.browser.click('[data-testid="select-SL101"]');
    await h3.browser.fill('[name="name_1"]', 'Asha Rao');
    await h3.browser.fill('[name="passport_1"]', 'K1234567');
    await h3.browser.click('[data-testid="continue"]');
    await expect(h3.browser.click('[data-testid="pay"]')).rejects.toThrow(/committing control/);
    expect(sites.air.state.bookings).toHaveLength(2);
  });

  it('refuses to approve a pay/checkout/book action with no readable price', () => {
    const a: ActionDescriptor = { taskId: 't', kind: 'checkout', origin: 'http://x', label: 'Place order', summaryLines: ['Item 1: thing'] };
    expect(() => actionDigest(a)).toThrow(/needs a readable price/);
    expect(() => actionDigest({ ...a, kind: 'submit' })).not.toThrow();
  });

  it('a stand-in L4 refuses an ask whose digest does not match the fields shown', async () => {
    const h = harness();
    const a: ActionDescriptor = { taskId: 't', kind: 'book', origin: 'http://x', label: 'Pay', amountMinor: 400000, currency: 'INR', summaryLines: ['Hotel X', 'Total: INR 4,000'] };
    const forged = actionDigest({ ...a, amountMinor: 9_900_000, summaryLines: ['Hotel Y', 'Total: INR 99,000'] });
    await expect(h.approvals.approve({ taskId: 't', action: a, digest: forged })).rejects.toThrow(/digest does not match/);
  });
});

describe('hotel booking', () => {
  it('books the hotel and room the user picked', async () => {
    const h = harness();
    const r = await bookHotel(h.ctx, mockStayProfile(sites.stay.site.base), {
      city: 'Goa',
      checkin: '2027-02-01',
      checkout: '2027-02-04',
      guests: 2,
      guest: { fullName: 'Asha Rao', email: 'asha@example.test', phone: '+910000000000' },
    });
    expect(r.reference).toMatch(/^MS-/);
    expect(sites.stay.state.bookings).toHaveLength(1);
    expect(r.action).toMatchObject({ kind: 'book', label: 'Confirm booking', currency: 'INR' });
    expect(r.total.minor).toBe(sites.stay.state.bookings[0]?.totalMinor);
    expectNoPlaintext(h);
  });

  it('lets the user pick a pricier hotel and a refundable room', async () => {
    const h = harness({
      choose: (q, o) => (q.startsWith('Hotels') ? (o.find((x) => x.label.startsWith('Palm Court'))?.id ?? null) : (o.find((x) => x.label.startsWith('Suite'))?.id ?? null)),
    });
    const r = await bookHotel(h.ctx, mockStayProfile(sites.stay.site.base), {
      city: 'Goa',
      checkin: '2027-02-01',
      checkout: '2027-02-03',
      guests: 2,
      guest: { fullName: 'Asha Rao', email: 'asha@example.test', phone: '+910000000000' },
    });
    expect(r.total).toEqual(parseMoney('INR 24,600'));
    expect(sites.stay.state.bookings[0]).toMatchObject({ hotel: 'Palm Court Residency', room: 'Suite' });
  });
});

describe('web check-in, seats, boarding pass, e-ticket', () => {
  async function bookedPnr(): Promise<string> {
    const h = harness();
    return (await bookFlight(h.ctx, mockAirProfile(sites.air.site.base), flightReq)).pnr;
  }
  const req = (pnr: string) => ({
    pnr,
    lastName: 'Rao',
    passengers: [
      { fullName: 'Asha Rao', nationality: 'IN' },
      { fullName: 'Ravi Rao', nationality: 'IN' },
    ],
    seatPreference: 'window' as const,
  });

  it('checks in with free seats the user picked and returns boarding passes and tickets', async () => {
    const pnr = await bookedPnr();
    const h = harness({ choose: (_q, o) => o[0]?.id ?? null });
    const r = await webCheckin(h.ctx, mockCheckinProfile(sites.air.site.base), req(pnr));
    expect(r.boardingPasses.map((p) => p.name)).toEqual(['Asha Rao', 'Ravi Rao']);
    expect(r.boardingPasses.map((p) => p.seat)).toEqual(['12A', '12D']); // first free window seats
    expect(r.boardingPasses[0]?.barcode).toContain(pnr);
    expect(r.tickets).toHaveLength(2);
    expect(r.action).toMatchObject({ kind: 'check_in', label: 'Check in' });
    expect(r.action.amountMinor).toBeUndefined();
    expect(sites.air.state.bookings[0]).toMatchObject({ checkedIn: true, seats: ['12A', '12D'] });
    expect(h.approvals.asks.find((a) => a.text.includes('dangerous goods'))?.answer).toBe('yes');
    expectNoPlaintext(h);
  });

  it('a paid seat carries its fee into the approval and asks for the CVV only after approval', async () => {
    const pnr = await bookedPnr();
    const h = harness({ choose: (q, o) => (q.includes('seat') ? (o.find((x) => x.detail !== 'free')?.id ?? null) : (o[0]?.id ?? null)) });
    const r = await webCheckin(h.ctx, mockCheckinProfile(sites.air.site.base), req(pnr));
    expect(r.seatFees).toEqual({ minor: 240000, currency: 'INR' });
    expect(r.action).toMatchObject({ kind: 'pay', amountMinor: 240000, currency: 'INR' }); // paid step is never check_in
    const kinds = h.vault.oneTimeAsks.map((a) => a.kind);
    expect(kinds[kinds.length - 1]).toBe('cvv');
  });

  it('stops when the user does not confirm the dangerous-goods declaration', async () => {
    const pnr = await bookedPnr();
    const h = harness({ choose: (q, o) => (q.includes('dangerous') ? 'no' : (o[0]?.id ?? null)) });
    await expect(webCheckin(h.ctx, mockCheckinProfile(sites.air.site.base), req(pnr))).rejects.toMatchObject({ reason: 'user_cancelled' });
    expect(sites.air.state.bookings[0]?.checkedIn).toBe(false);
  });

  it('wrong last name: the site error surfaces as site_error', async () => {
    const pnr = await bookedPnr();
    const h = harness();
    await expect(webCheckin(h.ctx, mockCheckinProfile(sites.air.site.base), { ...req(pnr), lastName: 'Nobody' })).rejects.toMatchObject({ reason: 'site_error' });
  });
});

describe('Air Suvidha-style arrival declaration', () => {
  const arrivalReq = {
    email: 'asha@example.test',
    phone: '+971500000000',
    fullName: 'Asha Rao',
    nationality: 'Indian',
    flightNumber: 'SL101',
    arrivalDate: '2027-01-10',
    seatNumber: '12A',
    departureCountry: 'United Arab Emirates',
    addressInCountry: '12 Test Lane, Bengaluru 560001',
    localPhone: '+910000000000',
    symptoms: 'no' as const,
  };

  it('signs in with an OTP, fills the form, gets approval for the masked summary and submits', async () => {
    const h = harness();
    const r = await fillArrivalForm(h.ctx, mockArrivalProfile(sites.arrival.site.base), arrivalReq);
    expect(r.acknowledgement).toMatch(/^ASD-/);
    expect(r.downloadUrl).toBe(`${sites.arrival.site.base}/ack.txt?ref=${r.acknowledgement}`);
    const d = sites.arrival.state.declarations[0];
    expect(d?.fields).toMatchObject({ passport_number: 'K1234567', date_of_birth: DOB, symptoms: 'no', flight_number: 'SL101' });
    expect(r.action.kind).toBe('submit');
    expect(r.action.summaryLines.length).toBeLessThanOrEqual(8);
    expect(r.action.summaryLines.join('\n')).toContain('Passport number: ••••••67');
    expect(h.vault.oneTimeAsks.map((a) => a.kind)).toEqual(['otp', 'passport_number', 'date']);
    expectNoPlaintext(h);
  });

  it('never submits a declaration the user did not make', async () => {
    const h = harness({ choose: (q, o) => (q.startsWith('Government declaration') ? 'no' : (o[0]?.id ?? null)) });
    await expect(fillArrivalForm(h.ctx, mockArrivalProfile(sites.arrival.site.base), arrivalReq)).rejects.toMatchObject({ reason: 'user_cancelled' });
    expect(sites.arrival.state.declarations).toHaveLength(0);
  });
});

describe('retail search, compare and order', () => {
  const shops = () => [mockShopProfile('MockMart', sites.mart.site.base), mockShopProfile('MockStyle', sites.style.site.base)];
  const shipTo = { fullName: 'Asha Rao', line1: '12 Test Lane', city: 'Bengaluru', pincode: '560001', phone: '+910000000000' };

  it('compares in-stock offers across shops, signs in with the saved login, and places the order the user approved', async () => {
    let offered: readonly ChoiceOption[] = [];
    const h = harness({
      choose: (_q, o) => ((offered = o), o.find((x) => x.label.includes('MockMart'))?.id ?? null),
      saved: { [sites.mart.site.base]: { username: MART_LOGIN.email, password: MART_LOGIN.password } },
    });
    const r = await shopAndOrder(h.ctx, shops(), { query: 'wireless headphones', shipTo });
    expect(offered.map((o) => o.id)).toEqual(['MockStyle:S-HP9', 'MockMart:M-HP1']); // out-of-stock M-HP2 dropped, cheapest first
    expect(r).toMatchObject({ shop: 'MockMart', total: { minor: 799900, currency: 'INR' } });
    expect(sites.mart.state.orders).toEqual([expect.objectContaining({ id: r.orderId, email: MART_LOGIN.email })]);
    expect(sites.style.state.orders).toHaveLength(0);
    expect(r.action).toMatchObject({ kind: 'checkout', label: 'Place order', amountMinor: 799900 });
    expect(agentVisible(h)).not.toContain(MART_LOGIN.password);
    expectNoPlaintext(h);
  });

  it('clothing: asks for a size when the requested one is not offered, and checks out as guest without a saved login', async () => {
    const h = harness({ choose: (q, o) => (q.includes('which size') ? 'L' : (o.find((x) => x.label.includes('MockStyle'))?.id ?? null)) });
    const r = await shopAndOrder(h.ctx, shops(), { query: 't-shirt navy', size: 'XL', quantity: 2, shipTo });
    expect(h.approvals.asks.some((a) => a.text.includes('(XL is not available)'))).toBe(true);
    expect(sites.style.state.orders[0]).toMatchObject({ email: 'guest', lines: ['Organic cotton t-shirt navy (size L) × 2 — INR 1,498'] });
    expect(r.total).toEqual({ minor: 149800, currency: 'INR' });
  });

  it('a cheaper price after approval still counts as a change and is re-asked', async () => {
    const h = harness({
      saved: { [sites.mart.site.base]: { username: MART_LOGIN.email, password: MART_LOGIN.password } },
      choose: (_q, o) => o.find((x) => x.label.includes('MockMart'))?.id ?? null,
      approve: () => {
        sites.mart.state.priceBumpMinor = -10000;
        return true;
      },
    });
    await expect(shopAndOrder(h.ctx, shops(), { query: 'wireless headphones', shipTo })).rejects.toMatchObject({ reason: 'summary_changed' });
    expect(sites.mart.state.orders).toHaveLength(0);
  });
});

describe('payment without card numbers (PCI ruling)', () => {
  it('a wrong bank OTP takes no money and books nothing', async () => {
    const h = harness();
    const wrong = new FakeVault({}, (kind, prompt) => (kind === 'otp' && prompt.includes('bank') ? '000000' : kind === 'cvv' ? TEST_CARD.cvv : 'K1234567'), h.approvals);
    const browser = new FormBrowser({ resolveSecret: (r) => wrong.resolve(r), verify: (t, a) => h.approvals.redeem(t, a) });
    const ctx: FlowContext = { ...h.ctx, browser, secrets: wrong };
    await expect(bookFlight(ctx, mockAirProfile(sites.air.site.base), { ...flightReq, passengers: [{ fullName: 'Asha Rao' }] })).rejects.toMatchObject({ reason: 'site_error' });
    expect(sites.air.state.bookings).toHaveLength(0);
    expect(BANK_SMS.last).toMatch(/^\d{6}$/);
  });
  it('no flow ever asks for a card number or expiry', async () => {
    const h = harness();
    await bookFlight(h.ctx, mockAirProfile(sites.air.site.base), flightReq);
    expect(h.approvals.asks.some((a) => /card number|expiry/i.test(a.text))).toBe(false);
    expect(h.browser.requests.some((r) => /card_number|card_expiry/.test(r.body ?? ''))).toBe(false);
  });
});

describe('core helpers', () => {
  it('parses money and masks values', () => {
    expect(parseMoney('INR 12,345.5')).toEqual({ minor: 1234550, currency: 'INR' });
    expect(parseMoney('₹ 99')).toEqual({ minor: 9900, currency: 'INR' });
    expect(() => parseMoney('call us')).toThrow(FlowStop);
    expect(mask('K1234567')).toBe('••••••67');
  });
  it('fits a summary into the contract line limit without losing lines', () => {
    const lines = Array.from({ length: 10 }, (_, i) => `l${i}`);
    const fit = fitSummary(lines, 8);
    expect(fit).toHaveLength(8);
    expect(fit[7]).toBe('l7; l8; l9');
  });
  it('clamps lines to what L4 can show faithfully (no control chars, <= 300 chars)', () => {
    expect(displayLine('Hotel:\n  Sea\tView\u2028Inn ')).toBe('Hotel: Sea View Inn');
    const long = displayLine('x'.repeat(400));
    expect(long).toHaveLength(300);
    expect(long.endsWith('…')).toBe(true);
  });
  it('html matcher handles descendant and attribute selectors', () => {
    const doc = parseHtml('<ul><li class="a b" data-id="1"><span class="p">INR 5</span></li><li class="a"><span>x</span></li></ul>');
    expect(querySelectorAll(doc, 'li.a.b span.p').map(textOf)).toEqual(['INR 5']);
    expect(querySelectorAll(doc, 'ul [data-id="1"]')).toHaveLength(1);
  });
});
