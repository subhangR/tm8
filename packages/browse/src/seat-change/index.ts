/** Trusted executor only. No Page, proxy permit or raw DOM is returned to the conversation. */
import type { SeatBrowserPort, SeatRequest, SeatReview, SeatInspection, SeatReceipt } from '@tm8/contract';
import { seatAgentEnabled } from '@tm8/contract';
import type { ApprovalGrant } from '@tm8/contract';
import { gatedActionDigest, type ApprovalTokenVerifier } from '@tm8/contract';
import { BrowserSessions } from '../session.js';
import type { BrowserDriver, DisposableBrowser } from '../drivers/driver.js';
import type { ScopeAuthority } from '../authority.js';
import type { Scope } from '../contract.js';
import { EgressPolicy, FixtureTransport, startFixtureProxy, type OutboundRequest } from '../egress.js';
import { SEAT_ORIGIN, documentSchema, commitBody, validCommit, type FixtureDocument } from './model.js';
export { SEAT_ORIGIN } from './model.js';

export interface SeatFixtureOptions {
  driver: BrowserDriver; authority: ScopeAuthority; scope: Scope;
  /** Trusted local fixture server, never supplied by the conversation. */
  fixtureBase: string; verifier: ApprovalTokenVerifier;
  env: NodeJS.ProcessEnv;
}
export async function createSeatFixtureBrowser(options: SeatFixtureOptions): Promise<SeatBrowserPort> {
  const { env, scope } = options;
  const active = () => seatAgentEnabled(env);
  if (!active()) throw Error('seat_disabled');
  const policy = new EgressPolicy([
    { origin: SEAT_ORIGIN, path: '/', method: 'GET', effect: 'read', validateQuery: q => q.size === 0, validateBody: b => b === '' },
    { origin: SEAT_ORIGIN, path: '/commit', method: 'POST', effect: 'commit', validateQuery: q => q.size === 0, validateBody: validCommit },
  ], true, Date.now, active);
  policy.addOrigin({ origin: SEAT_ORIGIN, role: 'navigation', purpose: 'Synthetic seat fixture only', approvedBy: scope.ownerId, approvalId: scope.taskId, addedAt: new Date().toISOString() });
  const transport = new FixtureTransport(new Map([[SEAT_ORIGIN, options.fixtureBase]]));
  const proxy = await startFixtureProxy(policy, transport);
  const sessions = new BrowserSessions(options.driver, options.authority, async () => policy.revoke(), env);
  let browser: DisposableBrowser;
  try { browser = await sessions.open(scope, proxy.url); }
  catch (e) { policy.revoke(); await proxy.close(); throw e; }
  let closed = false, busy = false, attempted = false;
  let closing: Promise<void> | undefined;
  const check = () => { if (closed || !active()) throw Error('seat_disabled'); sessions.touch(scope); };
  async function exclusive<T>(fn: () => Promise<T>): Promise<T> {
    if (busy) throw Error('seat_busy'); busy = true;
    try { check(); return await fn(); } finally { busy = false; }
  }
  async function read(): Promise<FixtureDocument> {
    check();
    await browser.page.goto(SEAT_ORIGIN + '/', { waitUntil: 'domcontentloaded' });
    check();
    if (browser.page.url() !== SEAT_ORIGIN + '/') throw Error('unsafe_origin');
    const form = browser.page.locator('form');
    if (await form.count() !== 1 || await form.getAttribute('action') !== '/commit' || await form.getAttribute('method') !== 'post' || await form.locator('button').textContent() !== 'Confirm seat') throw Error('unsupported_page');
    const raw = await browser.page.locator('#seat-fixture-data').textContent();
    if (!raw || raw.length > 16000) throw Error('unsupported_page');
    return documentSchema.parse(JSON.parse(raw));
  }
  function inspection(d: FixtureDocument, r: SeatRequest): SeatInspection {
    if (r.pnr !== 'ZYX123') return { kind: 'unavailable', message: 'Synthetic booking unavailable' };
    if (!r.surname) return { kind: 'missing', field: 'surname', prompt: 'What surname is on the booking?' };
    if (r.surname !== d.surname) return { kind: 'unavailable', message: 'Booking details mismatch' };
    if (d.challenge) return { kind: 'challenge', reason: d.challenge };
    if (!r.passenger && d.passengers.length > 1) return { kind: 'missing', field: 'passenger', prompt: 'Which passenger?' };
    if (!r.leg && d.legs.length > 1) return { kind: 'missing', field: 'leg', prompt: 'Which flight leg?' };
    const passenger = r.passenger ?? d.passengers[0]!, leg = r.leg ?? d.legs[0]!;
    if (!d.passengers.includes(passenger as 'Ada Finch') || !d.legs.includes(leg as 'FX100') || (r.departureDate && r.departureDate !== d.departureDate) || (r.departureTime && r.departureTime !== d.departureTime)) return { kind: 'unavailable', message: 'Booking details mismatch' };
    return { kind: 'booking', booking: { pnr: d.pnr, passenger, leg, departureDate: d.departureDate, departureTime: d.departureTime, seats: d.seats } };
  }
  function reviewed(d: FixtureDocument, request: SeatRequest, seatId: string): SeatReview {
    const result = inspection(d, request);
    if (result.kind !== 'booking') throw Error('review_unavailable');
    const seat = d.seats.find(s => s.id === seatId);
    if (!seat || !seat.available || seat.position !== 'window') throw Error('seat_unavailable');
    // Preserve every restriction verbatim within the bridge's eight-line ceiling.
    if (seat.restrictions.length > 2) throw Error('review_unavailable');
    const { seats: _, ...booking } = result.booking;
    return { booking, seat, action: { taskId: scope.taskId, kind: seat.amountMinor === 0 ? 'check_in' : 'pay', origin: SEAT_ORIGIN, label: seat.amountMinor === 0 ? 'Confirm seat' : 'Pay', amountMinor: seat.amountMinor, currency: seat.currency, summaryLines: [
      `Booking: ${booking.pnr}`, `Passenger: ${booking.passenger}`, `Flight: ${booking.leg}`, `Departure: ${booking.departureDate} ${booking.departureTime}`, `Seat: ${seat.label}`, ...(seat.restrictions.length ? seat.restrictions.map(text => `Restriction: ${text}`) : ['Restriction: None']), `Revision: ${d.revision}; POST /commit; Seat ID: ${seat.id}; Total: ${seat.currency} ${seat.amountMinor} minor units`,
    ] } };
  }
  return {
    inspect: request => exclusive(async () => inspection(await read(), request)),
    review: (request, seatId) => exclusive(async () => reviewed(await read(), request, seatId)),
    confirmFree: (review: SeatReview, grant: ApprovalGrant) => exclusive(async () => {
      if (attempted) throw Error('already_attempted');
      const d = await read();
      const fresh = reviewed(d, { ...review.booking, surname: 'Finch', preference: 'window' }, review.seat.id);
      const digest = gatedActionDigest(fresh.action);
      // Compare all returned fields, including seat metadata, not just caller-supplied action.
      if (JSON.stringify(fresh) !== JSON.stringify(review) || digest !== grant?.actionDigest) throw Error('stale_review');
      if (fresh.action.kind === 'pay' || fresh.seat.amountMinor !== 0) throw Error('payment_handoff_required');
      check();
      const consumed = await options.verifier.consume(grant.token, { taskId: scope.taskId, digest });
      if (!consumed.ok) throw Error(`approval_${consumed.reason}`);
      check();
      const request: OutboundRequest = { url: SEAT_ORIGIN + '/commit', method: 'POST', contentType: 'application/x-www-form-urlencoded', body: commitBody(fresh.booking.passenger, fresh.booking.leg, fresh.seat.id, d.revision) };
      // Burn before the first possible irreversible dispatch. Timeout never permits a retry.
      attempted = true;
      policy.reserve(request, consumed.tokenId, Date.now() + 1000);
      const response = await transport.send(request, policy.authorize(request));
      if (response.status !== 200) throw Error('confirmation_unknown');
    }),
    receipt: (review: SeatReview): Promise<SeatReceipt | null> => exclusive(async () => {
      const d = await read();
      if (d.challenge || d.pnr !== review.booking.pnr || d.departureDate !== review.booking.departureDate || d.departureTime !== review.booking.departureTime) return null;
      const match = d.assigned.find(a => a.passenger === review.booking.passenger && a.leg === review.booking.leg && a.seat === review.seat.label);
      if (!match) return null;
      return { pnr: d.pnr, passenger: match.passenger, leg: match.leg, seat: match.seat, references: [{ label: 'Fixture reference', value: match.reference }] };
    }),
    close: () => {
      if (closing) return closing;
      closed = true; policy.revoke();
      closing = (async () => { try { await sessions.close(scope); } finally { await proxy.close(); } })();
      return closing;
    },
  };
}
