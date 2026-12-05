/**
 * L4 (programme 01a2451e, task 01a2451f-387e): the user-in-the-loop types the
 * bridge asks share with L2 (one-time values) and L5 (flows). The approval
 * BINDING (GatedActionFields, gatedActionDigest, ApprovalTokenVerifier) is
 * NOT here: it is ./gated-action.ts, the single copy (coordinator final
 * ruling 2026-12-05, msg 01a2452b-5de8).
 *
 * An approval token is single-use (spent atomically in Postgres), bound to
 * (taskId, gatedActionDigest) and expires 15 minutes after the person says yes.
 */
import { z } from 'zod';

import { GATED_KINDS } from './gated-action.js';

/** The token's shape: `tm8a_` and 43 base64url characters (32 random bytes). */
export const APPROVAL_TOKEN_PATTERN = /^tm8a_[A-Za-z0-9_-]{43}$/;

/** What the asking agent receives when the person says yes. */
export interface ApprovalGrant {
  /** The ask id; safe to log. */
  id: string;
  /** The secret; only its sha256 is stored. Pass it to L3's guard on the gated click. */
  token: string;
  actionDigest: string;
  /** ISO time. */
  expiresAt: string;
}

/**
 * The kinds of one-time value a bridge ask can collect. Deliberately NO full
 * card number (coordinator, PCI scope): flows pay with the site's saved
 * methods, UPI/OTP or a payment link; only a CVV or an OTP travels here.
 */
export type OneTimeInputFormat = 'otp' | 'cvv' | 'passport_number' | 'id_number' | 'date' | 'text';
export const ONE_TIME_INPUT_FORMATS: readonly OneTimeInputFormat[] = ['otp', 'cvv', 'passport_number', 'id_number', 'date', 'text'];

/**
 * L2 implements it (one-time values store, PR #1527). The bridge hands the
 * value over the moment it arrives and keeps nothing; the agent sees only the handle.
 */
export interface OneTimeValueSink {
  put(value: string, meta: { askId: string; taskId: string; format: OneTimeInputFormat; ttlMs: number }): Promise<{ handle: string }>;
}

/** L5's SecretRef: what a flow holds instead of a value. */
export interface SecretRef { kind: 'secret-ref'; handle: string }

const MINOR_DIGITS: Readonly<Record<string, number>> = { JPY: 0, KRW: 0, VND: 0, CLP: 0, ISK: 0, KWD: 3, BHD: 3, OMR: 3, JOD: 3, TND: 3 };

/** '4000.00 INR' from 400000 / 'INR'. Deterministic and locale-free, so every party renders the same price. */
export function formatMinorAmount(amountMinor: number, currency: string): string {
  const digits = MINOR_DIGITS[currency] ?? 2;
  if (digits === 0) return `${amountMinor} ${currency}`;
  const s = String(amountMinor).padStart(digits + 1, '0');
  return `${s.slice(0, -digits)}.${s.slice(-digits)} ${currency}`;
}

const Uuid = z.string().uuid();
/** As bridges.ts's commands: the mutation id, and an optional acting session. */
const Command = { clientMutationId: z.string().min(1), actorId: Uuid.optional() };

/**
 * bridges.asks.open: POST /v2/bridges/:bridgeId/asks. Shape only; the server
 * re-validates (limits, digest) and answers invalid_input with a reason.
 */
export const BridgeAskOpenInputSchema = z.object({
  ...Command,
  /** Optional: the route's :bridgeId wins and must equal it. */
  bridgeId: Uuid.optional(),
  /** The linked member of the bridged conversation who must answer. */
  approverMemberId: Uuid,
  /** Required for an approval and a one-time input: the task that will act. */
  taskId: Uuid.nullable().optional(),
  /** 60..3600; default 900. */
  ttlSeconds: z.number().int().optional(),
  ask: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('choice'),
      prompt: z.string(),
      options: z.array(z.object({ id: z.string().optional(), label: z.string(), detail: z.string().optional() }).strict()),
    }).strict(),
    z.object({
      kind: z.literal('approval'),
      /** GatedActionFields as L3's guard returned them, unchanged. */
      action: z.object({
        taskId: z.string(),
        kind: z.enum(GATED_KINDS as unknown as [string, ...string[]]),
        origin: z.string(),
        label: z.string(),
        summaryLines: z.array(z.string()),
        amountMinor: z.number().optional(),
        currency: z.string().optional(),
      }).strict(),
      /** gatedActionDigest(action); refused (digest_mismatch) unless reproduced. */
      actionDigest: z.string(),
    }).strict(),
    z.object({
      kind: z.literal('one_time_input'),
      prompt: z.string(),
      format: z.enum(ONE_TIME_INPUT_FORMATS as unknown as [string, ...string[]]),
    }).strict(),
  ]),
}).strict();
export type BridgeAskOpenInput = z.infer<typeof BridgeAskOpenInputSchema>;

/** bridges.asks.consume: POST /v2/bridge-asks/consume. L3's guard, right before the gated click. */
export const BridgeAskConsumeInputSchema = z.object({
  ...Command,
  token: z.string(),
  taskId: z.string(),
  digest: z.string(),
}).strict();
export type BridgeAskConsumeInput = z.infer<typeof BridgeAskConsumeInputSchema>;

/** What bridges.asks.open and bridges.asks.get answer. Never a one-time value. */
export interface BridgeAskView {
  id: string;
  kind: 'choice' | 'approval' | 'one_time_input';
  status: 'open' | 'answered' | 'declined' | 'expired' | 'cancelled';
  bridgeId: string;
  taskId: string | null;
  expiresAt: string;
  noticeMessageId: string | null;
  delivery: 'pending' | 'refused' | null;
  /** A choice that was answered. */
  optionId?: string;
  /** An approval that was approved and is unspent; only for the asker. */
  grant?: ApprovalGrant;
  tokenSpent?: boolean;
  /** A one-time input that was answered: the handle, never the value. */
  secretRef?: SecretRef;
}
