// Airline web check-in: find booking (PNR + last name) -> passport numbers as
// one-time values -> seat per passenger (user picks; paid seats show their fee) ->
// the dangerous-goods declaration is asked of the USER, never ticked on their behalf
// -> approve (kind 'pay' with the fee when a seat costs money, else 'check_in') -> boarding passes ->
// e-ticket.

import { approveAndCommit, completeBankOtp, expectPage, fillSavedCardCvv, type FlowContext, FlowStop, formatMoney, type Money, parseMoney, pick, readSummaryLines, record, type SavedCardSelectors, snap } from './core.js';
import type { ActionDescriptor, ChoiceOption, RowFields } from './ports.js';

export interface CheckinSiteProfile {
  readonly checkinUrl: string;
  readonly eticketUrl: (pnr: string) => string;
  readonly sel: {
    readonly pnr: string;
    readonly lastName: string;
    readonly find: string;
    readonly passport: (n: number) => string;
    readonly nationality: (n: number) => string;
    readonly continue: string;
    readonly seatMap: string;
    readonly seatHeading: string;
    readonly seat: string;
    /** Must yield seat, kind (window|aisle|...), fee (minor units). */
    readonly seatFields: RowFields;
    readonly pickSeat: (seat: string) => string;
    readonly summary: string;
    readonly total: string;
    readonly dangerousGoods: string;
    readonly payment: SavedCardSelectors;
    readonly checkin: string;
    readonly boardingPasses: string;
    readonly boardingPass: string;
    /** Must yield name, seat, gate, boarding, barcode. */
    readonly boardingFields: RowFields;
    readonly ticketRow: string;
    readonly ticketFields: RowFields;
  };
  readonly checkinLabel: string;
  readonly currency: string;
}

export interface CheckinRequest {
  readonly pnr: string;
  readonly lastName: string;
  readonly passengers: ReadonlyArray<{ readonly fullName: string; readonly nationality: string }>;
  readonly seatPreference?: 'window' | 'aisle' | 'any';
  readonly maxSeatOptions?: number;
}

export interface BoardingPass {
  readonly name: string;
  readonly seat: string;
  readonly gate: string;
  readonly boarding: string;
  readonly barcode: string;
}

export interface CheckinResult {
  readonly pnr: string;
  readonly boardingPasses: readonly BoardingPass[];
  readonly tickets: ReadonlyArray<{ name: string; number: string }>;
  readonly seatFees?: Money;
  readonly action: ActionDescriptor;
}

export async function webCheckin(ctx: FlowContext, site: CheckinSiteProfile, req: CheckinRequest): Promise<CheckinResult> {
  const { browser: b, secrets } = ctx;
  await b.goto(site.checkinUrl);
  await b.fill(site.sel.pnr, req.pnr);
  await b.fill(site.sel.lastName, req.lastName);
  await b.click(site.sel.find);
  await expectPage(ctx, site.sel.passport(1), 'travel document form');

  for (const [i, p] of req.passengers.entries()) {
    await b.fill(site.sel.passport(i + 1), await secrets.oneTime({ taskId: ctx.taskId, kind: 'passport_number', prompt: `Passport number for ${p.fullName} (check-in ${req.pnr})` }));
    await b.fill(site.sel.nationality(i + 1), p.nationality);
  }
  await b.click(site.sel.continue);

  const pref = req.seatPreference ?? 'any';
  for (let guard = 0; guard < req.passengers.length; guard++) {
    if (!(await b.exists(site.sel.seatMap))) break;
    const heading = await b.text(site.sel.seatHeading);
    const seats = (await b.rows(site.sel.seat, site.sel.seatFields)).filter((s) => s.seat);
    const rank = (s: Record<string, string>) => (Number(s.fee) > 0 ? 2 : 0) + (pref !== 'any' && s.kind !== pref ? 1 : 0);
    const ordered = [...seats].sort((x, y) => rank(x) - rank(y));
    const free = ordered.filter((s) => Number(s.fee) === 0).slice(0, (req.maxSeatOptions ?? 6) - 1);
    const paid = ordered.find((s) => Number(s.fee) > 0);
    const options: ChoiceOption[] = [...free, ...(paid ? [paid] : [])].map((s) => ({
      id: s.seat as string,
      label: `${s.seat} (${s.kind})`,
      detail: Number(s.fee) > 0 ? `${formatMoney({ minor: Number(s.fee), currency: site.currency })} extra legroom` : 'free',
    }));
    await snap(ctx, `seatmap-${guard + 1}`, heading);
    const seat = await pick(ctx, `${heading}. Which seat?`, options);
    await b.click(site.sel.pickSeat(seat));
  }
  await expectPage(ctx, site.sel.checkin, 'check-in confirmation');

  const dg = await pick(ctx, 'Airline declaration: no passenger is carrying dangerous goods (e.g. spare lithium batteries in checked bags, flammables). Is that true for everyone?', [
    { id: 'yes', label: 'Yes, that is true' },
    { id: 'no', label: 'No / not sure — stop, I will check in at the airport' },
  ]);
  if (dg !== 'yes') {
    record(ctx, 'dangerous-goods', 'user did not confirm; check-in stopped');
    throw new FlowStop('user_cancelled', 'dangerous goods declaration not confirmed by the user');
  }

  const hasFee = await b.exists(site.sel.total);
  let seatFees: Money | undefined;
  const action = await approveAndCommit(ctx, {
    kind: hasFee ? 'pay' : 'check_in', // coordinator rule: a step that charges money is 'pay' with an amount
    selector: site.sel.checkin,
    label: site.checkinLabel,
    readReview: async () => {
      seatFees = hasFee ? parseMoney(await b.text(site.sel.total)) : undefined;
      return { lines: await readSummaryLines(ctx, site.sel.summary), ...(seatFees ? { total: seatFees } : {}) };
    },
    beforeCommit: async () => {
      await b.check(site.sel.dangerousGoods);
      if (hasFee) await fillSavedCardCvv(ctx, site.sel.payment, 'the seat fee');
    },
  });

  await completeBankOtp(ctx, site.sel.payment, 'the seat fee');
  await expectPage(ctx, site.sel.boardingPasses, 'boarding passes');
  const boardingPasses = (await b.rows(site.sel.boardingPass, site.sel.boardingFields)).map((r) => ({
    name: r.name ?? '',
    seat: r.seat ?? '',
    gate: r.gate ?? '',
    boarding: r.boarding ?? '',
    barcode: r.barcode ?? '',
  }));
  await snap(ctx, 'boarding-passes', boardingPasses.map((p) => `${p.name} ${p.seat} gate ${p.gate}`).join('; '));

  await b.goto(site.eticketUrl(req.pnr));
  await expectPage(ctx, site.sel.ticketRow, 'e-ticket');
  const tickets = (await b.rows(site.sel.ticketRow, site.sel.ticketFields)).map((r) => ({ name: r.name ?? '', number: r.number ?? '' }));
  await snap(ctx, 'eticket', tickets.map((t) => `${t.name}: ${t.number}`).join('; '));
  return { pnr: req.pnr, boardingPasses, tickets, ...(seatFees ? { seatFees } : {}), action };
}
