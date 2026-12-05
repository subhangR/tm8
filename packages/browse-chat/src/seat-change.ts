import { secretShaped } from './understand.js';
import {
  APPROVAL_TOKEN_PATTERN, privateChatValue, formatMinorAmount, gatedActionDigest, seatAgentEnabled,
  validateGatedActionFields,
  type ApprovalTokenVerifier, type SeatBooking, type SeatBridgePort, type SeatBrowserPort,
  type SeatHandoffCompletion, type SeatHandoffGrant, type SeatHandoffPort, type SeatMessage,
  type SeatOption, type SeatRequest, type SeatReview, type SeatScreenshot,
} from '@tm8/contract';

export type SeatFlowState = 'collecting' | 'inspecting' | 'choosing' | 'reviewing' | 'awaiting_approval'
  | 'awaiting_handoff' | 'executing' | 'reconciling' | 'completed' | 'cancelled' | 'unknown' | 'failed';
export interface SeatFlowConfig {
  env: Readonly<Record<string, string | undefined>>;
  ownerId: string; taskId: string; browserSessionId: string;
  /** Reviewed fixture origin; no live runtime is enabled by this release. */
  origin: string;
  browser: SeatBrowserPort; bridge: SeatBridgePort;
  approvalVerifier: ApprovalTokenVerifier;
  handoff?: SeatHandoffPort;
  handoffOrigin?: string;
  discardTaskValues: () => void | Promise<void>;
  now?: () => number;
  /** Checked terminal notice path independent of an already-closed ask session. */
  terminalNotice?: (text: string) => Promise<void>;
  known?: Partial<SeatRequest>;
}
const copy = <T>(v: T): T => structuredClone(v);
const clean = (v: string, max = 160): boolean => typeof v === 'string' && !!v.trim()
  && v.length <= max && !/[\x00-\x1f\x7f]/.test(v);
const terminal = new Set<SeatFlowState>(['completed', 'cancelled', 'unknown', 'failed']);
function fixtureOrigin(value: string): boolean {
  try {
    const u = new URL(value);
    return u.origin === value && u.protocol === 'http:' && /^[a-z0-9-]+\.test$/.test(u.hostname)
      && !u.username && !u.password;
  } catch { return false; }
}
/** The reference is captured verbatim; it is never uppercased or autocorrected. */
export function parseSeatRequest(text: string, known: Partial<SeatRequest> = {}): SeatRequest | null {
  if (!/\bwindow\b/i.test(text) || !/\bseat\b/i.test(text)) return null;
  const reference = /\b(?:booking(?:\s+(?:ref(?:erence)?|pnr))?|pnr|reference)\s*[:#]?\s*([a-z0-9]{6})\b/i.exec(text)?.[1];
  const surname = /\b(?:surname|last name)\s*:\s*([^,;\n]+)/i.exec(text)?.[1]?.trim();
  return { ...copy(known), pnr: reference ?? known.pnr ?? '', ...(surname ? { surname } : {}), preference: 'window' };
}
function safeSeat(s: SeatOption): boolean {
  return clean(s.id, 64) && clean(s.label, 64) && ['window','aisle','middle','unknown'].includes(s.position)
    && typeof s.available === 'boolean' && Number.isSafeInteger(s.amountMinor) && s.amountMinor >= 0
    && /^[A-Z]{3}$/.test(s.currency) && Array.isArray(s.restrictions) && s.restrictions.length <= 8
    && s.restrictions.every(v => clean(v));
}
function bookingIdentity(b: Omit<SeatBooking, 'seats' | 'screenshot'>): string {
  return JSON.stringify([b.pnr, b.passenger, b.leg, b.departureDate, b.departureTime]);
}
/** Conversation only. Caller authenticates the WhatsApp envelope; no chat text can supply a grant/callback. */
export class SeatChangeFlow {
  private _state: SeatFlowState = 'collecting';
  private request?: SeatRequest;
  private pendingField?: 'pnr' | 'surname' | 'passenger' | 'leg';
  private booking?: SeatBooking;
  private pendingReview?: SeatReview;
  private handoffGrant?: SeatHandoffGrant;
  private busy = false;
  private started = false;
  private revoked = false;
  private effectStarted = false;
  private cleanup?: Promise<void>;
  private usedHandoffs = new Set<string>();
  constructor(private readonly config: SeatFlowConfig) {
    if (!seatAgentEnabled(config.env)) throw new Error('Seat agent is disabled');
    if (![config.ownerId, config.taskId, config.browserSessionId].every(v => clean(v, 128))
      || !fixtureOrigin(config.origin) || [config.known?.surname,config.known?.passenger,config.known?.leg].some(v => v !== undefined && (secretShaped(v) || privateChatValue(v)))) throw new Error('Invalid fixture seat context');
  }
  get state(): SeatFlowState { return this._state; }
  get requirements(): SeatRequest | undefined { return this.request ? copy(this.request) : undefined; }
  private now(): number { return (this.config.now ?? Date.now)(); }
  private active(): boolean {
    if (!seatAgentEnabled(this.config.env) && !this.revoked) {
      this.revoked = true; this._state = this.effectStarted ? 'unknown' : 'cancelled';
      void this.close();
    }
    return !this.revoked;
  }
  private async text(text: string): Promise<void> {
    if (!clean(text, 600)) throw new Error('Unsafe outbound text');
    await this.config.bridge.send([{ kind: 'text', text }]);
  }
  private async image(screenshot?: SeatScreenshot): Promise<void> {
    if (!screenshot) return;
    if (screenshot.sanitized !== true || !/^[a-zA-Z0-9_-]{1,128}$/.test(screenshot.evidenceId)
      || !clean(screenshot.caption, 300)) throw new Error('Unsafe evidence');
    await this.config.bridge.send([{ kind: 'image', screenshot: copy(screenshot) }]);
  }
  async start(text: string): Promise<void> {
    if (this.started) throw new Error('Seat flow already started');
    this.started = true;
    if (secretShaped(text) || privateChatValue(text)) { await this.text('Do not send private details here. Use a secure private no-save link.'); return; }
    this.request = parseSeatRequest(text, this.config.known) ?? undefined;
    if (!this.request) { await this.text('I can help change a window seat on an existing booking. Please include the booking reference.'); return; }
    if (!this.request.pnr) { this.pendingField = 'pnr'; await this.text('What is the booking reference?'); return; }
    if (!/^[a-zA-Z0-9]{6}$/.test(this.request.pnr)) { await this.fail('Please check the booking reference and start a fresh request.'); return; }
    await this.run();
  }
  async handleUser(text: string): Promise<void> {
    if (/^(cancel|stop|no)$/i.test(text.trim())) return this.cancel();
    if (secretShaped(text) || privateChatValue(text)) { await this.text('Do not send passwords or verification codes here. Use your private browser.'); return; }
    if (terminal.has(this._state) || this._state === 'awaiting_handoff' || this.busy) return;
    if (!this.active()) return this.cancel();
    if (!this.request) {
      this.request = parseSeatRequest(text, this.config.known) ?? undefined;
      if (!this.request) return;
      if (!this.request.pnr) { this.pendingField = 'pnr'; await this.text('What is the booking reference?'); return; }
    }
    if (this.pendingField) {
      const field = this.pendingField;
      const value = field === 'pnr' ? /^(?:(?:pnr|booking reference)\s*:?\s*)?([a-zA-Z0-9]{6})$/i.exec(text.trim())?.[1] ?? '' : text.trim();
      if (!clean(value, 100) || (field === 'pnr' && !/^[a-zA-Z0-9]{6}$/.test(value))) {
        await this.text('Please check that detail and reply again.'); return;
      }
      this.request[field] = value; this.pendingField = undefined;
    } else if (!/^refresh$/i.test(text.trim())) return;
    await this.run();
  }
  private async run(): Promise<void> {
    if (this.busy || !this.request || !this.active()) return;
    this.busy = true;
    try {
      this._state = 'inspecting';
      this.booking = undefined; this.pendingReview = undefined;
      await this.text('I’m checking the booking and available window seats.');
      if (!this.active()) return;
      const result = await this.config.browser.inspect(copy(this.request));
      if (!this.active()) return;
      if (result.kind === 'missing') {
        if (!['surname','passenger','leg'].includes(result.field) || !clean(result.prompt, 300)) throw new Error('Invalid missing field');
        this.pendingField = result.field; this._state = 'collecting';
        await this.text(result.prompt); return;
      }
      if (result.kind === 'challenge') { await this.pause(result.reason); return; }
      if (result.kind === 'unavailable') { await this.fail('I couldn’t retrieve the booking. Please check the details or use the airline’s manage-booking page.'); return; }
      const b = copy(result.booking);
      if (!b || ![b.pnr,b.passenger,b.leg,b.departureDate,b.departureTime].every(v => clean(v))
        || b.pnr !== this.request.pnr || !Array.isArray(b.seats) || b.seats.length > 400
        || !b.seats.every(safeSeat) || new Set(b.seats.map(s => s.id)).size !== b.seats.length) throw new Error('Invalid booking');
      if ((this.request.passenger && this.request.passenger !== b.passenger)
        || (this.request.leg && this.request.leg !== b.leg)
        || (this.request.departureDate && this.request.departureDate !== b.departureDate)
        || (this.request.departureTime && this.request.departureTime !== b.departureTime)) {
        await this.fail('The passenger or flight details differ from your request. Please check the booking before continuing.'); return;
      }
      this.booking = b;
      const seats = b.seats.filter(s => s.position === 'window' && s.available).slice(0, 6);
      if (!seats.length) { this._state = 'collecting'; await this.text('There are no available window seats. Reply “refresh” to check again, or “cancel”.'); return; }
      await this.text(`${b.passenger} · ${b.leg} · ${b.departureDate} ${b.departureTime} · Booking ${b.pnr}`);
      if (!this.active()) return;
      await this.image(b.screenshot);
      if (!this.active()) return;
      this._state = 'choosing';
      const picked = await this.config.bridge.choose('Which window seat would you like?', seats.map(s => ({
        id: s.id, label: `${s.label} — window`,
        detail: `${formatMinorAmount(s.amountMinor, s.currency)}${s.restrictions.length ? ` · ${s.restrictions.join('; ')}` : ''}`,
      })));
      if (!this.active()) return;
      if (picked === null) { await this.cancel(); return; }
      const seat = seats.find(s => s.id === picked);
      if (!seat) throw new Error('Unknown seat choice');
      this._state = 'reviewing';
      const review = copy(await this.config.browser.review(copy(this.request), seat.id));
      if (!this.active()) return;
      this.checkReview(review, b, seat);
      this.pendingReview = review;
      this._state = 'awaiting_approval';
      // The bridge renderer shows only the canonical action fields and YES/NO.
      const grant = await this.config.bridge.approve(copy(review.action));
      if (!this.active()) return;
      if (!grant) { await this.cancel(); return; }
      if (!APPROVAL_TOKEN_PATTERN.test(grant.token) || grant.actionDigest !== gatedActionDigest(review.action)
        || !Number.isFinite(Date.parse(grant.expiresAt)) || Date.parse(grant.expiresAt) <= this.now()) throw new Error('Invalid grant');
      const fresh = copy(await this.config.browser.review(copy(this.request), seat.id));
      if (!this.active()) return;
      this.checkReview(fresh, b, seat);
      if (gatedActionDigest(fresh.action) !== grant.actionDigest
        || JSON.stringify(fresh) !== JSON.stringify(review) || Date.parse(grant.expiresAt) <= this.now()) throw new Error('Review changed');
      if (fresh.action.kind === 'pay') {
        const consumed = await this.config.approvalVerifier.consume(grant.token, { taskId: this.config.taskId, digest: grant.actionDigest });
        if (!this.active()) return;
        if (!consumed.ok) throw new Error('Approval refused');
        await this.pause('payment'); return;
      }
      this._state = 'executing'; this.effectStarted = true;
      await this.config.browser.confirmFree(copy(fresh), copy(grant));
      if (!this.active()) return;
      await this.reconcile(fresh);
    } catch {
      if (this.revoked) return;
      if (this.effectStarted) { this._state = 'unknown'; await this.text('I could not confirm the change. Check the booking before trying again.'); await this.close(); }
      else await this.fail('The seat or booking details could not be verified. Nothing further will be submitted. Start a fresh request to review again.');
    } finally { this.busy = false; }
  }
  private checkReview(r: SeatReview, booking: SeatBooking, seat: SeatOption): void {
    const a = r.action;
    if (!r || !a || bookingIdentity(r.booking) !== bookingIdentity(booking)
      || JSON.stringify(r.seat) !== JSON.stringify(seat) || !r.seat.available || r.seat.position !== 'window'
      || validateGatedActionFields(a).length || a.taskId !== this.config.taskId || a.origin !== this.config.origin
      || a.kind !== (seat.amountMinor > 0 ? 'pay' : 'check_in')
      || a.amountMinor !== seat.amountMinor || a.currency !== seat.currency
      || !clean(a.label) || a.summaryLines.length > 8 || !a.summaryLines.every(v => clean(v, 300))) throw new Error('Review mismatch');
    // Required exact identity lines prevent a caption or unrelated amount from masquerading as the review.
    const required = [`Booking: ${booking.pnr}`, `Passenger: ${booking.passenger}`, `Flight: ${booking.leg}`,
      `Departure: ${booking.departureDate} ${booking.departureTime}`, `Seat: ${seat.label}`];
    if (required.some(line => !a.summaryLines.includes(line))
      || seat.restrictions.some(line => !a.summaryLines.includes(`Restriction: ${line}`))) throw new Error('Incomplete review');
  }
  private async pause(reason: 'otp' | 'captcha' | 'password' | 'payment'): Promise<void> {
    this._state = 'awaiting_handoff';
    const h = this.config.handoff;
    const grant = h && this.config.bridge.sendPrivate ? await h.issue(reason) : null;
    if (!this.active()) return;
    if (!grant) {
      await this.fail('This step needs a private browser handoff that is not available here. Please finish on the airline’s manage-booking page. Do not send passwords or verification codes here.'); return;
    }
    let u: URL;
    try { u = new URL(grant.url); } catch { throw new Error('Invalid handoff'); }
    if (!this.config.handoffOrigin || u.origin !== this.config.handoffOrigin || u.protocol !== 'https:'
      || u.username || u.password || !clean(grant.url, 400) || !clean(grant.id, 128)
      || this.usedHandoffs.has(grant.id) || grant.ownerId !== this.config.ownerId || grant.taskId !== this.config.taskId
      || grant.browserSessionId !== this.config.browserSessionId || grant.reason !== reason
      || grant.expiresAt <= this.now() || grant.expiresAt > this.now() + 300_000) throw new Error('Invalid handoff');
    this.usedHandoffs.add(grant.id); this.handoffGrant = copy(grant);
    await this.text(`Please complete ${reason === 'otp' ? 'verification' : reason} in your private browser. Do not send passwords or verification codes here.`);
    if (!this.active()) return;
    if (reason === 'payment') this.effectStarted = true; // owner may act as soon as the private link is delivered
    await this.config.bridge.sendPrivate!([{ kind: 'text', text: `Open your private browser: ${grant.url}` }]);
  }
  /** Trusted callback only. WhatsApp text never calls this method. */
  async resume(completion: SeatHandoffCompletion): Promise<void> {
    const grant = this.handoffGrant;
    if (this.busy || this._state !== 'awaiting_handoff' || !grant || !this.active()
      || grant.expiresAt <= this.now() || ['id','ownerId','taskId','browserSessionId','reason'].some(k => grant[k as keyof SeatHandoffGrant] !== completion[k as keyof SeatHandoffCompletion])
      || !await this.config.handoff?.verify(completion)) throw new Error('Invalid handoff completion');
    if (!this.active() || this.handoffGrant !== grant || grant.expiresAt <= this.now()) throw new Error('Revoked handoff');
    this.handoffGrant = undefined; // consume before any reconciliation await
    if (grant.reason === 'payment') {
      const review = this.pendingReview;
      if (!review) throw new Error('Missing payment review');
      this.busy = true; this.effectStarted = true;
      try { await this.reconcile(review); }
      catch { this._state = 'unknown'; await this.text('I could not confirm the change. Check the booking before trying again.'); await this.close(); }
      finally { this.busy = false; }
    } else await this.run();
  }
  private async reconcile(review: SeatReview): Promise<void> {
    this._state = 'reconciling';
    const receipt = await this.config.browser.receipt(copy(review));
    if (!this.active()) return;
    if (!receipt || receipt.pnr !== review.booking.pnr || receipt.passenger !== review.booking.passenger
      || receipt.leg !== review.booking.leg || receipt.seat !== review.seat.label
      || !Array.isArray(receipt.references) || receipt.references.length > 10
      || receipt.references.some(r => !clean(r.label, 80) || !clean(r.value))) throw new Error('Unconfirmed receipt');
    const messages: SeatMessage[] = [
      { kind: 'text', text: `Seat ${receipt.seat} confirmed for ${receipt.passenger} · ${receipt.leg}.` },
      { kind: 'text', text: `Booking reference: ${receipt.pnr}` },
      ...receipt.references.map(r => ({ kind: 'text' as const, text: `${r.label}: ${r.value}` })),
    ];
    await this.config.bridge.send(messages);
    if (!this.active()) return;
    await this.image(receipt.screenshot);
    this._state = 'completed'; await this.close();
  }
  async cancel(): Promise<void> {
    if (terminal.has(this._state)) return;
    this.revoked = true; this.handoffGrant = undefined;
    this._state = this.effectStarted ? 'unknown' : 'cancelled';
    const message = this.effectStarted ? 'Stopped. An action may already be in progress; check the booking before trying again.' : 'Cancelled. I will not submit anything further.';
    try { await (this.config.terminalNotice ? this.config.terminalNotice(message) : this.text(message)); }
    finally { await this.close(); }
  }
  private async fail(message: string): Promise<void> {
    this._state = 'failed';
    try { await (this.config.terminalNotice ? this.config.terminalNotice(message) : this.text(message)); }
    finally { await this.close(); }
  }
  private close(): Promise<void> {
    this.cleanup ??= (async () => {
      this.pendingReview = undefined; this.handoffGrant = undefined;
      this.request = undefined; this.booking = undefined; this.pendingField = undefined;
      const results = await Promise.allSettled([
        this.config.bridge.cancel(), this.config.browser.close(),
        Promise.resolve().then(() => this.config.discardTaskValues()),
        Promise.resolve().then(() => this.config.handoff?.revoke()),
      ]);
      if (results.some(r => r.status === 'rejected')) this._state = 'unknown';
    })();
    return this.cleanup;
  }
}
