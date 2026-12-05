// Hotel search and booking: search -> user picks a hotel -> user picks a room
// (refundable or not is shown) -> guest details -> review -> approve exact total ->
// saved card's CVV (one-time) -> Confirm booking -> bank OTP -> confirmation reference.

import { approveAndCommit, completeBankOtp, expectPage, fillSavedCardCvv, type FlowContext, formatMoney, type Money, parseMoney, pick, readSummaryLines, type SavedCardSelectors, snap } from './core.js';
import type { ActionDescriptor, RowFields } from './ports.js';

export interface HotelSiteProfile {
  readonly searchUrl: string;
  readonly sel: {
    readonly city: string;
    readonly checkin: string;
    readonly checkout: string;
    readonly guests: string;
    readonly search: string;
    readonly hotelRow: string;
    /** Must yield id, name, rating, night, price (stay total). */
    readonly hotelFields: RowFields;
    readonly openHotel: (id: string) => string;
    readonly roomRow: string;
    /** Must yield id, name, refund, price. */
    readonly roomFields: RowFields;
    readonly chooseRoom: (id: string) => string;
    readonly guestName: string;
    readonly guestEmail: string;
    readonly guestPhone: string;
    readonly continue: string;
    readonly summary: string;
    readonly total: string;
    readonly payment: SavedCardSelectors;
    readonly pay: string;
    readonly confirmation: string;
  };
  readonly payLabel: string;
}

export interface HotelRequest {
  readonly city: string;
  readonly checkin: string;
  readonly checkout: string;
  readonly guests: number;
  readonly guest: { readonly fullName: string; readonly email: string; readonly phone: string };
  readonly maxOptions?: number;
}

export interface HotelBooking {
  readonly reference: string;
  readonly total: Money;
  readonly action: ActionDescriptor;
}

export async function bookHotel(ctx: FlowContext, site: HotelSiteProfile, req: HotelRequest): Promise<HotelBooking> {
  const { browser: b, secrets } = ctx;
  await b.goto(site.searchUrl);
  await b.fill(site.sel.city, req.city);
  await b.fill(site.sel.checkin, req.checkin);
  await b.fill(site.sel.checkout, req.checkout);
  await b.fill(site.sel.guests, String(req.guests));
  await b.click(site.sel.search);
  await expectPage(ctx, site.sel.hotelRow, 'hotel results');

  const hotels = (await b.rows(site.sel.hotelRow, site.sel.hotelFields))
    .filter((h) => h.id)
    .map((h) => ({ id: h.id as string, price: parseMoney(h.price ?? ''), h }))
    .sort((x, y) => x.price.minor - y.price.minor);
  await snap(ctx, 'hotel-results', `${hotels.length} hotels`);
  const hotelId = await pick(
    ctx,
    `Hotels in ${req.city}, ${req.checkin} to ${req.checkout}, ${req.guests} guest(s). Which one?`,
    hotels.slice(0, req.maxOptions ?? 4).map(({ id, price, h }) => ({ id, label: `${h.name}, ${h.rating}★, ${formatMoney(price)} total`, detail: `${h.night}/night` })),
  );
  await b.click(site.sel.openHotel(hotelId));
  await expectPage(ctx, site.sel.roomRow, 'room list');

  const rooms = (await b.rows(site.sel.roomRow, site.sel.roomFields)).filter((r) => r.id);
  await snap(ctx, 'rooms', `${rooms.length} rooms`);
  const roomId = await pick(
    ctx,
    'Which room?',
    rooms.map((r) => ({ id: r.id as string, label: `${r.name}, ${formatMoney(parseMoney(r.price ?? ''))}`, detail: r.refund ?? '' })),
  );
  await b.click(site.sel.chooseRoom(roomId));
  await expectPage(ctx, site.sel.guestName, 'guest form');
  await b.fill(site.sel.guestName, req.guest.fullName);
  await b.fill(site.sel.guestEmail, req.guest.email);
  await b.fill(site.sel.guestPhone, req.guest.phone);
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
      await fillSavedCardCvv(ctx, site.sel.payment, 'the hotel booking');
    },
  });
  await completeBankOtp(ctx, site.sel.payment, 'the hotel booking');
  await expectPage(ctx, site.sel.confirmation, 'hotel confirmation');
  const reference = await b.text(site.sel.confirmation);
  await snap(ctx, 'hotel-confirmed', `confirmation ${reference}`);
  return { reference, total: total as Money, action };
}
