import { describe, expect, test } from 'bun:test';
import { gatedActionDigest, type ApprovalGrant, type SeatBooking, type SeatBridgePort, type SeatBrowserPort, type SeatHandoffCompletion, type SeatHandoffGrant, type SeatMessage, type SeatReview } from '@tm8/contract';
import { SeatChangeFlow, parseSeatRequest, type SeatFlowConfig } from '../../src/seat-change.js';
const env = () => ({ TM8_BROWSE_CHAT: '1', TM8_WHATSAPP_SEAT_AGENT: '1', TM8_BROWSE_MODE: 'fixture', TM8_BRIDGE_ASKS: '1' });
const now = 1_800_000_000_000;
const token = 'tm8a_' + 'a'.repeat(43);
function fixture(price = 0) {
  const sent: SeatMessage[] = [];
  const calls = { inspect: 0, review: 0, confirm: 0, receipt: 0, close: 0, cancel: 0, discarded: 0, consumed: 0, choice: 0, approve: 0, revoked: 0 };
  const booking: SeatBooking = { pnr: 'zYx123', passenger: 'Ada Finch', leg: 'FX100', departureDate: '2027-01-02', departureTime: '23:40', seats: [
    { id: '12A', label: '12A', position: 'window', available: true, amountMinor: price, currency: 'INR', restrictions: [] },
    { id: '12B', label: '12B', position: 'middle', available: true, amountMinor: 0, currency: 'INR', restrictions: [] },
    { id: '12F', label: '12F', position: 'window', available: false, amountMinor: 0, currency: 'INR', restrictions: [] },
  ] };
  const review = (): SeatReview => ({ booking: { pnr: booking.pnr, passenger: booking.passenger, leg: booking.leg, departureDate: booking.departureDate, departureTime: booking.departureTime }, seat: structuredClone(booking.seats[0]!), action: {
    taskId: 'task-1', origin: 'http://seat-fixture.test', kind: price ? 'pay' : 'check_in', label: price ? 'Pay for seat' : 'Confirm seat', amountMinor: price, currency: 'INR',
    summaryLines: [`Booking: ${booking.pnr}`, `Passenger: ${booking.passenger}`, `Flight: ${booking.leg}`, `Departure: ${booking.departureDate} ${booking.departureTime}`, 'Seat: 12A'],
  } });
  let latest: SeatReview;
  const browser: SeatBrowserPort = {
    async inspect(r) { calls.inspect++; return !r.surname ? { kind: 'missing', field: 'surname', prompt: 'What surname is on the booking?' } : { kind: 'booking', booking: structuredClone(booking) }; },
    async review() { calls.review++; latest = review(); return structuredClone(latest); },
    async confirmFree() { calls.confirm++; },
    async receipt() { calls.receipt++; return { pnr: booking.pnr, passenger: booking.passenger, leg: booking.leg, seat: '12A', references: [{ label: 'Confirmation', value: 'rEf-00x' }] }; },
    async close() { calls.close++; },
  };
  const bridge: SeatBridgePort = {
    async send(m) { sent.push(...structuredClone(m)); },
    async choose(_p, opts) { calls.choice++; expect(opts.map(o => o.id)).toEqual(['12A']); return '12A'; },
    async approve(action) { calls.approve++; return { id: 'ask-1', token, expiresAt: new Date(now + 60_000).toISOString(), actionDigest: gatedActionDigest(action) }; },
    async cancel() { calls.cancel++; },
  };
  const config: SeatFlowConfig = { env: env(), ownerId: 'owner-1', taskId: 'task-1', browserSessionId: 'browser-1', origin: 'http://seat-fixture.test', browser, bridge, approvalVerifier: { async consume() { calls.consumed++; return { ok: true, tokenId: 'approval-1' }; } }, discardTaskValues() { calls.discarded++; }, now: () => now };
  const flow = () => new SeatChangeFlow(config);
  const grant: SeatHandoffGrant = { id: 'handoff-1', ownerId: config.ownerId, taskId: config.taskId, browserSessionId: config.browserSessionId, reason: 'payment', url: 'https://private.invalid/handoff/1', expiresAt: now + 60_000 };
  const handoff = () => { bridge.sendPrivate = async m => { sent.push(...structuredClone(m)); }; config.handoffOrigin = 'https://private.invalid'; config.handoff = { async issue(reason) { return { ...grant, reason }; }, async verify() { return true; }, async revoke() { calls.revoked++; } }; };
  return { sent, calls, booking, review, browser, bridge, config, flow, grant, handoff };
}
const request = 'Get a window seat on booking zYx123; surname: Finch';
const text = (messages: SeatMessage[]) => messages.flatMap(m => m.kind === 'text' ? [m.text] : []).join('\n');

describe('independent controller boundary review', () => {
  test('initial request rejects private input before inspection', async () => {
    const f = fixture(); let observed = '';
    f.browser.inspect = async r => { observed = r.surname ?? ''; return { kind: 'unavailable', message: 'fixture' }; };
    await f.flow().start('Get a window seat on booking zYx123; surname: password: synthetic-only');
    expect(observed).toBe(''); expect(f.calls.inspect).toBe(0);
  });
  test('cancel during pending inspection blocks delayed selection', async () => {
    const f = fixture(); let release!: () => void;
    const waiting = new Promise<void>(r => { release = r; });
    f.browser.inspect = async () => { await waiting; return { kind: 'booking', booking: f.booking }; };
    const flow = f.flow(); const running = flow.start(request);
    await Promise.resolve(); await flow.cancel(); release(); await running;
    expect(flow.state).toBe('cancelled'); expect(f.calls.choice).toBe(0);
  });
  test('terminal cleanup releases booking request values', async () => {
    const f = fixture(); const flow = f.flow(); await flow.start(request);
    expect(flow.state).toBe('completed'); expect(f.calls.discarded).toBe(1);
    expect(flow.requirements).toBeUndefined();
  });
  test('cancellation during payment handoff preserves action uncertainty', async () => {
    const f = fixture(65000); f.handoff(); const flow = f.flow(); await flow.start(request);
    expect(flow.state).toBe('awaiting_handoff'); await flow.cancel();
    // The private browser may already have submitted payment before callback delivery.
    expect(flow.state).toBe('unknown');
    expect(text(f.sent)).toContain('check the booking before trying again');
    expect(flow.requirements).toBeUndefined();
  });
});
