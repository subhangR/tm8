// Flight search and booking, plus e-ticket fetch.
//
// search -> user picks a flight (WhatsApp numbered options) -> passenger names from
// the request, passport numbers as one-time values -> review page -> user approves
// the exact summary and total -> saved card's CVV as a one-time value -> Pay -> bank OTP -> PNR and
// e-ticket. Result notes and other free text on the results page are never shown to
// the user as options and never steer the flow (a mock result carries an injection).

import {
  approveAndCommit,
  completeBankOtp,
  expectPage,
  fillSavedCardCvv,
  type FlowContext,
  formatMoney,
  type Money,
  parseMoney,
  pick,
  readSummaryLines,
  record,
  type SavedCardSelectors,
  snap,
} from './core.js';
import type { ActionDescriptor, RowFields } from './ports.js';

export interface FlightSiteProfile {
  readonly base: string;
  readonly searchUrl: string;
  readonly sel: {
    readonly from: string;
    readonly to: string;
    readonly date: string;
    readonly pax: string;
    readonly search: string;
    readonly resultRow: string;
    /** Must yield id, carrier, flightNo, times, stops, price. */
    readonly resultFields: RowFields;
    readonly selectResult: (id: string) => string;
    readonly passengerName: (n: number) => string;
    readonly passengerPassport: (n: number) => string;
    readonly email: string;
    readonly continue: string;
    readonly summary: string;
    readonly total: string;
    readonly payment: SavedCardSelectors;
    readonly pay: string;
    readonly pnr: string;
    readonly eticketLink: string;
    readonly ticketRow: string;
    /** Must yield name, number. */
    readonly ticketFields: RowFields;
  };
  readonly payLabel: string;
}

export interface FlightRequest {
  readonly from: string;
  readonly to: string;
  /** YYYY-MM-DD */
  readonly date: string;
  readonly passengers: ReadonlyArray<{ readonly fullName: string }>;
  readonly email: string;
  readonly maxOptions?: number;
}

export interface FlightBooking {
  readonly pnr: string;
  readonly total: Money;
  readonly flight: string;
  readonly tickets: ReadonlyArray<{ name: string; number: string }>;
  readonly action: ActionDescriptor;
}

export interface FlightOffer {
  readonly id: string;
  readonly label: string;
  readonly price: Money;
}

export async function searchFlights(ctx: FlowContext, site: FlightSiteProfile, req: FlightRequest): Promise<FlightOffer[]> {
  const { browser: b } = ctx;
  await b.goto(site.searchUrl);
  await b.fill(site.sel.from, req.from);
  await b.fill(site.sel.to, req.to);
  await b.fill(site.sel.date, req.date);
  await b.fill(site.sel.pax, String(req.passengers.length));
  await b.click(site.sel.search);
  await expectPage(ctx, site.sel.resultRow, 'flight results');
  const rows = await b.rows(site.sel.resultRow, site.sel.resultFields);
  const offers = rows
    .filter((r) => r.id)
    .map((r) => {
      const price = parseMoney(r.price ?? '');
      return { id: r.id as string, price, label: `${r.carrier} ${r.flightNo}, ${r.times}, ${r.stops}, ${formatMoney(price)} per person` };
    })
    .sort((a, b2) => a.price.minor - b2.price.minor);
  await snap(ctx, 'flight-results', `${offers.length} flights`);
  return offers;
}

export async function bookFlight(ctx: FlowContext, site: FlightSiteProfile, req: FlightRequest): Promise<FlightBooking> {
  const { browser: b, secrets } = ctx;
  const offers = await searchFlights(ctx, site, req);
  const chosen = await pick(
    ctx,
    `Flights ${req.from} → ${req.to} on ${req.date} for ${req.passengers.length} passenger(s). Which one?`,
    offers.slice(0, req.maxOptions ?? 4).map((o) => ({ id: o.id, label: o.label })),
  );
  await b.click(site.sel.selectResult(chosen));
  await expectPage(ctx, site.sel.passengerName(1), 'passenger form');

  for (const [i, p] of req.passengers.entries()) {
    await b.fill(site.sel.passengerName(i + 1), p.fullName);
    const passport = await secrets.oneTime({ taskId: ctx.taskId, kind: 'passport_number', prompt: `Passport number for ${p.fullName}` });
    await b.fill(site.sel.passengerPassport(i + 1), passport);
  }
  await b.fill(site.sel.email, req.email);
  await snap(ctx, 'passengers', `${req.passengers.length} passenger(s) entered`);
  await b.click(site.sel.continue);
  await expectPage(ctx, site.sel.summary, 'review page');

  let total: Money | undefined;
  const action = await approveAndCommit(ctx, {
    kind: 'book',
    selector: site.sel.pay,
    label: site.payLabel,
    readReview: async () => {
      total = parseMoney(await b.text(site.sel.total));
      return { lines: await readSummaryLines(ctx, site.sel.summary), total };
    },
    beforeCommit: async () => {
      await fillSavedCardCvv(ctx, site.sel.payment, `flight ${chosen}`);
    },
  });
  await completeBankOtp(ctx, site.sel.payment, `flight ${chosen}`);
  await expectPage(ctx, site.sel.pnr, 'booking confirmation');
  const pnr = await b.text(site.sel.pnr);
  await snap(ctx, 'flight-confirmed', `PNR ${pnr}`);

  const tickets = await fetchETicket(ctx, site);
  return { pnr, total: total as Money, flight: chosen, tickets, action };
}

/** From the confirmation page (or any page with the e-ticket link): open it and read ticket numbers. */
export async function fetchETicket(ctx: FlowContext, site: FlightSiteProfile): Promise<Array<{ name: string; number: string }>> {
  const { browser: b } = ctx;
  await b.click(site.sel.eticketLink);
  await expectPage(ctx, site.sel.ticketRow, 'e-ticket');
  const tickets = (await b.rows(site.sel.ticketRow, site.sel.ticketFields)).map((r) => ({ name: r.name ?? '', number: r.number ?? '' }));
  await snap(ctx, 'eticket', tickets.map((t) => `${t.name}: ${t.number}`).join('; '));
  record(ctx, 'eticket', `${tickets.length} ticket(s)`);
  return tickets;
}
