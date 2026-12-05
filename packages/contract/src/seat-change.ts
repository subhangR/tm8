/** Existing-booking seat changes. Executor/bridge ports are trusted capabilities, never model tools. */
import type { ApprovalGrant } from './bridge-asks.js';
import type { GatedActionFields } from './gated-action.js';
export interface SeatRequest {
  pnr: string;
  surname?: string;
  passenger?: string;
  leg?: string;
  departureDate?: string;
  departureTime?: string;
  preference: 'window';
}
export interface SeatOption {
  id: string;
  label: string;
  position: 'window' | 'aisle' | 'middle' | 'unknown';
  available: boolean;
  amountMinor: number;
  currency: string;
  restrictions: string[];
}
export interface SeatScreenshot {
  /** Opaque evidence id, never a local path or arbitrary URL. */
  evidenceId: string;
  sanitized: true;
  caption: string;
}
export interface SeatBooking {
  pnr: string;
  passenger: string;
  leg: string;
  departureDate: string;
  departureTime: string;
  seats: SeatOption[];
  screenshot?: SeatScreenshot;
}
export type SeatChallenge = 'otp' | 'captcha' | 'password' | 'payment';
export type SeatInspection =
  | { kind: 'booking'; booking: SeatBooking }
  | { kind: 'missing'; field: 'surname' | 'passenger' | 'leg'; prompt: string }
  | { kind: 'challenge'; reason: SeatChallenge }
  | { kind: 'unavailable'; message: string };
export interface SeatReview {
  booking: Omit<SeatBooking, 'seats' | 'screenshot'>;
  seat: SeatOption;
  action: GatedActionFields;
}
export interface SeatReceipt {
  pnr: string;
  passenger: string;
  leg: string;
  seat: string;
  references: Array<{ label: string; value: string }>;
  screenshot?: SeatScreenshot;
}
export interface SeatBrowserPort {
  inspect(request: SeatRequest): Promise<SeatInspection>;
  review(request: SeatRequest, seatId: string): Promise<SeatReview>;
  /** Independent executor MUST freshly compare the action and consume the canonical token before mutation. Pay always refuses. */
  confirmFree(review: SeatReview, grant: ApprovalGrant): Promise<void>;
  /** Fresh read-only reconciliation; a click or a chat 'done' is never a receipt. */
  receipt(review: SeatReview): Promise<SeatReceipt | null>;
  close(): Promise<void>;
}
export interface SeatHandoffGrant {
  id: string; ownerId: string; taskId: string; browserSessionId: string;
  reason: SeatChallenge; url: string; expiresAt: number;
}
export interface SeatHandoffCompletion {
  id: string; ownerId: string; taskId: string; browserSessionId: string;
  reason: SeatChallenge;
}
export interface SeatHandoffPort {
  /** Must authenticate owner on entry and completion; link possession is insufficient. No fake live link fallback. */
  issue(reason: SeatChallenge): Promise<SeatHandoffGrant | null>;
  verify(completion: SeatHandoffCompletion): Promise<boolean>;
  revoke(): Promise<void>;
}
export type SeatMessage =
  | { kind: 'text'; text: string }
  | { kind: 'image'; screenshot: SeatScreenshot };
export interface SeatChoice { id: string; label: string; detail: string }
export interface SeatBridgePort {
  send(messages: SeatMessage[]): Promise<void>;
  /** Verified owner DM only; absent means no private handoff delivery. Never falls back to a group. */
  sendPrivate?(messages: SeatMessage[]): Promise<void>;
  choose(prompt: string, options: SeatChoice[]): Promise<string | null>;
  approve(action: GatedActionFields): Promise<ApprovalGrant | null>;
  cancel(): Promise<void>;
}
/** This release supports synthetic local fixtures only. Unknown values fail closed. */
export function seatAgentEnabled(env: Readonly<Record<string, string | undefined>>): boolean {
  return env.TM8_BROWSE_CHAT === '1' && env.TM8_WHATSAPP_SEAT_AGENT === '1'
    && env.TM8_BROWSE_MODE === 'fixture' && env.TM8_BRIDGE_ASKS === '1';
}
