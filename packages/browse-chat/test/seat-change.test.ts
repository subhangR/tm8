import { describe, expect, test } from 'bun:test';
import { gatedActionDigest, type ApprovalGrant, type SeatBooking, type SeatBridgePort, type SeatBrowserPort, type SeatHandoffCompletion, type SeatHandoffGrant, type SeatMessage, type SeatReview } from '@tm8/contract';
import { SeatChangeFlow, parseSeatRequest, type SeatFlowConfig } from '../src/seat-change.js';
const env = () => ({ TM8_BROWSE_CHAT: '1', TM8_WHATSAPP_SEAT_AGENT: '1', TM8_BROWSE_MODE: 'fixture', TM8_BRIDGE_ASKS: '1' });
const now = 1_800_000_000_000;
const token = 'tm8a_' + 'a'.repeat(43);
function fixture(price = 0) {
  const sent: SeatMessage[] = [];
  const calls = { pnrs: [] as string[], inspect: 0, review: 0, confirm: 0, receipt: 0, close: 0, cancel: 0, discarded: 0, consumed: 0, choice: 0, approve: 0, revoked: 0 };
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
    async inspect(r) { calls.pnrs.push(r.pnr); calls.inspect++; return !r.surname ? { kind: 'missing', field: 'surname', prompt: 'What surname is on the booking?' } : { kind: 'booking', booking: structuredClone(booking) }; },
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

describe('existing-booking seat conversation', () => {
  test('preserves verbatim PNR and distinguishes flight search', () => {
    expect(parseSeatRequest('Get a window seat on IndiGo booking zYx123')?.pnr).toBe('zYx123');
    expect(parseSeatRequest('Book a flight to Paris')).toBeNull();
  });
  test('missing surname is the only question, then free choice/approval/receipt', async () => {
    const f = fixture(); const flow = f.flow();
    await flow.start('Get a window seat on booking zYx123');
    expect(flow.state).toBe('collecting'); expect(text(f.sent)).toContain('What surname');
    expect(text(f.sent)).not.toMatch(/Where are you flying|How many people/);
    expect(f.calls.choice).toBe(0);
    await flow.handleUser('Finch');
    expect(flow.state).toBe('completed'); expect(f.calls.confirm).toBe(1);
    expect(f.calls.approve).toBe(1); expect(f.calls.receipt).toBe(1);
    expect(text(f.sent)).toContain('Booking reference: zYx123'); expect(text(f.sent)).toContain('rEf-00x');
    expect(f.calls.discarded).toBe(1); expect(f.calls.close).toBe(1);
  });
  test('asks missing PNR once without normalizing it', async () => {
    const f = fixture(); const flow = f.flow(); await flow.start('Get a window seat; surname: Finch');
    expect(f.calls.inspect).toBe(0); await flow.handleUser('zYx123');
    expect(f.calls.pnrs[0]).toBe('zYx123'); expect(flow.requirements).toBeUndefined(); expect(flow.state).toBe('completed');
  });
  test('does not turn a provided first name into surname', async () => {
    const f = fixture(); f.config.known = { passenger: 'Ada Finch' }; const flow = f.flow();
    await flow.start('Get a window seat on booking zYx123');
    expect(flow.requirements?.surname).toBeUndefined(); expect(text(f.sent)).toContain('What surname');
  });
  test('selection alone cannot commit', async () => {
    const f = fixture(); f.bridge.approve = async () => null; const flow = f.flow(); await flow.start(request);
    expect(flow.state).toBe('cancelled'); expect(f.calls.confirm).toBe(0);
  });
  test('no window does not silently choose aisle', async () => {
    const f = fixture(); f.booking.seats[0]!.position = 'aisle'; const flow = f.flow(); await flow.start(request);
    expect(f.calls.choice).toBe(0); expect(f.calls.approve).toBe(0); expect(text(f.sent)).toContain('no available window');
  });
  test('mismatched flight stops before choice', async () => {
    const f = fixture(); f.config.known = { departureDate: '2027-01-03' }; const flow = f.flow(); await flow.start(request);
    expect(flow.state).toBe('failed'); expect(f.calls.choice).toBe(0);
  });
  test('zero-price review missing total refuses', async () => {
    const f = fixture(); f.browser.review = async () => { const r = f.review(); delete r.action.amountMinor; delete r.action.currency; return r; };
    await f.flow().start(request); expect(f.calls.approve).toBe(0); expect(f.calls.confirm).toBe(0);
  });
  test('review missing passenger identity refuses', async () => {
    const f = fixture(); f.browser.review = async () => { const r = f.review(); r.action.summaryLines = ['Seat: 12A']; return r; };
    await f.flow().start(request); expect(f.calls.approve).toBe(0);
  });
  for (const change of ['task','origin','seat','amount','restriction'] as const) test(`review mismatch ${change} refuses`, async () => {
    const f = fixture(); f.browser.review = async () => { const r = f.review();
      if (change === 'task') r.action.taskId = 'other';
      if (change === 'origin') r.action.origin = 'http://off-list.test';
      if (change === 'seat') r.seat.label = '12B';
      if (change === 'amount') r.action.amountMinor = 1;
      if (change === 'restriction') r.seat.restrictions.push('Exit row');
      return r;
    };
    await f.flow().start(request); expect(f.calls.confirm).toBe(0); expect(f.calls.approve).toBe(0);
  });
  for (const problem of ['expired','digest','token'] as const) test(`${problem} approval refuses`, async () => {
    const f = fixture(); f.bridge.approve = async action => ({ id: 'ask-1', token: problem === 'token' ? 'yes' : token, actionDigest: problem === 'digest' ? 'wrong' : gatedActionDigest(action), expiresAt: new Date(problem === 'expired' ? now - 1 : now + 60_000).toISOString() });
    await f.flow().start(request); expect(f.calls.confirm).toBe(0); expect(f.calls.receipt).toBe(0);
  });
  test('price changes after approval require a fresh request', async () => {
    const f = fixture(); let reads = 0; f.browser.review = async () => { const r = f.review(); if (++reads > 1) { r.seat.amountMinor = 1; r.action.amountMinor = 1; r.action.kind = 'pay'; } return r; };
    const flow = f.flow(); await flow.start(request); expect(flow.state).toBe('failed'); expect(f.calls.confirm).toBe(0);
  });
  test('paid choice consumes canonical token and pauses, never calls confirmFree', async () => {
    const f = fixture(65000); f.handoff(); const flow = f.flow(); await flow.start(request);
    expect(flow.state).toBe('awaiting_handoff'); expect(f.calls.consumed).toBe(1); expect(f.calls.confirm).toBe(0); expect(f.calls.receipt).toBe(0);
    await flow.handleUser('done'); expect(f.calls.receipt).toBe(0);
    await flow.resume(f.grant); expect(flow.state).toBe('completed'); expect(f.calls.receipt).toBe(1);
    await expect(flow.resume(f.grant)).rejects.toThrow();
  });
  test('paid approval refused by canonical verifier cannot issue handoff', async () => {
    const f = fixture(65000); f.handoff(); f.config.approvalVerifier.consume = async () => ({ ok: false, reason: 'spent' });
    const flow = f.flow(); await flow.start(request); expect(flow.state).toBe('failed'); expect(text(f.sent)).not.toContain('https://');
  });
  test('unavailable handoff says so, never invents a link', async () => {
    const f = fixture(65000); const flow = f.flow(); await flow.start(request);
    expect(flow.state).toBe('failed'); expect(text(f.sent)).toContain('not available'); expect(text(f.sent)).not.toContain('https://');
  });
  for (const wrong of ['ownerId','taskId','browserSessionId','id','reason'] as const) test(`handoff wrong ${wrong} cannot resume`, async () => {
    const f = fixture(65000); f.handoff(); const flow = f.flow(); await flow.start(request);
    const c = { ...f.grant, [wrong]: 'wrong' } as SeatHandoffCompletion;
    await expect(flow.resume(c)).rejects.toThrow(); expect(f.calls.receipt).toBe(0);
  });
  test('OTP challenge never asks ordinary chat for code', async () => {
    const f = fixture(); f.handoff(); f.browser.inspect = async () => ({ kind: 'challenge', reason: 'otp' });
    const flow = f.flow(); await flow.start(request); expect(flow.state).toBe('awaiting_handoff');
    expect(text(f.sent)).toContain('Do not send passwords or verification codes here'); expect(f.calls.choice).toBe(0);
  });
  test('uncertain effect becomes unknown, no retry', async () => {
    const f = fixture(); f.browser.confirmFree = async () => { f.calls.confirm++; throw new Error('timeout'); }; const flow = f.flow();
    await flow.start(request); await flow.handleUser('refresh'); expect(flow.state).toBe('unknown'); expect(f.calls.confirm).toBe(1);
  });
  test('receipt mismatch is never reported as success', async () => {
    const f = fixture(); f.browser.receipt = async () => ({ pnr: 'OTHER1', passenger: 'Ada Finch', leg: 'FX100', seat: '12A', references: [] });
    const flow = f.flow(); await flow.start(request); expect(flow.state).toBe('unknown'); expect(text(f.sent)).not.toContain('confirmed for');
  });
  test('cancel while lookup waits prevents later choices', async () => {
    const f = fixture(); let release!: () => void;
    const wait = new Promise<void>(r => { release = r; });
    f.browser.inspect = async () => { await wait; return { kind: 'booking', booking: f.booking }; };
    const flow = f.flow(); const running = flow.start(request); await Promise.resolve(); await flow.cancel(); release(); await running;
    expect(flow.state).toBe('cancelled'); expect(f.calls.choice).toBe(0); expect(f.calls.discarded).toBe(1);
  });
  test('disabling during approval closes work and prevents mutation', async () => {
    const f = fixture(); f.bridge.approve = async action => { (f.config.env as Record<string, string>).TM8_WHATSAPP_SEAT_AGENT = '0'; return { id: 'ask-1', token, actionDigest: gatedActionDigest(action), expiresAt: new Date(now + 60_000).toISOString() }; };
    const flow = f.flow(); await flow.start(request); expect(flow.state).toBe('cancelled'); expect(f.calls.confirm).toBe(0);
  });
  test('unsafe screenshot reference cannot be sent', async () => {
    const f = fixture(); f.booking.screenshot = { evidenceId: '/etc/passwd', sanitized: true, caption: 'Seat map' };
    await f.flow().start(request); expect(f.sent.some(m => m.kind === 'image')).toBe(false); expect(f.calls.choice).toBe(0);
  });
  test('all flags and exact fixture origin are required', () => {
    for (const key of Object.keys(env())) { const f = fixture(); delete (f.config.env as Record<string,string>)[key]; expect(() => f.flow()).toThrow('disabled'); }
    const f = fixture(); f.config.origin = 'https://real-airline.example'; expect(() => f.flow()).toThrow('fixture');
  });
  test('initial private input and secret-shaped known values never reach browser', async () => {
    const f=fixture(); const flow=f.flow(); await flow.start('Get a window seat on booking zYx123; surname: password: synthetic-only');
    expect(f.calls.inspect).toBe(0); expect(flow.requirements).toBeUndefined();
    f.config.known={surname:'passport: Z7654321'}; expect(()=>f.flow()).toThrow('fixture');
  });
  test('payment handoff cancellation remains unknown and clears task references', async () => {
    const f=fixture(65000); f.handoff(); const flow=f.flow(); await flow.start(request); await flow.cancel();
    expect(flow.state).toBe('unknown'); expect(flow.requirements).toBeUndefined(); expect(text(f.sent)).toContain('may already be in progress');
  });
  test('private handoff link is never sent to the ordinary chat', async () => {
    const f=fixture(65000); const privateMessages:SeatMessage[]=[]; f.handoff(); f.bridge.sendPrivate=async m=>{privateMessages.push(...m);};
    const flow=f.flow(); await flow.start(request); expect(text(f.sent)).not.toContain('https://'); expect(text(privateMessages)).toContain('https://private.invalid');
    await flow.cancel();
  });

});
