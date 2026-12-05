/**
 * The approval binding for consequential web actions (submit / pay / check out / book / check in).
 * Settled on programme task 01a2451e (coordinator messages 01a24523-3dea and 01a24523-abce):
 *
 *  - The browser guard (L3, packages/mcp/src/browser) builds GatedActionFields from its OWN reading
 *    of the page at click time and hashes them with gatedActionDigest.
 *  - The approval asker (L4, bridges) shows the user exactly these fields and refuses to create the
 *    ask unless gatedActionDigest of what it shows reproduces the digest the agent passed. So what
 *    WhatsApp displays is what is hashed; an agent cannot show one thing and bind another.
 *  - pay / checkout / book MUST carry amountMinor + currency (validateGatedActionFields).
 *  - L4's verifier consumes a token atomically: single use, expiring, bound to (taskId, digest).
 *
 * Pure TS (no node:crypto) because @tm8/contract is also bundled into the browser UI.
 */
import { sha256Hex } from './artifact-manifest.js';

export type GatedKind = 'submit' | 'pay' | 'book' | 'checkout' | 'check_in';

export const GATED_KINDS: readonly GatedKind[] = ['submit', 'pay', 'book', 'checkout', 'check_in'];

/** Kinds whose approval is meaningless without the price the user saw. */
export const GATED_AMOUNT_REQUIRED: ReadonlySet<GatedKind> = new Set<GatedKind>(['pay', 'checkout', 'book']);

export interface GatedActionFields {
  /** tm8 task the action runs under. */
  taskId: string;
  kind: GatedKind;
  /** scheme + host [+ port], lowercase, taken from the live page URL. */
  origin: string;
  /** Accessible name of the control the guard will click, e.g. "Place order". */
  label: string;
  /** What the user is shown, one line each (items, flight, seat, passenger…). */
  summaryLines: string[];
  /** Integer minor units (paise, cents). Required for pay / checkout / book. */
  amountMinor?: number;
  /** ISO 4217, upper case. Required whenever amountMinor is set. */
  currency?: string;
}

/** Returns the problems with a fields object; empty means it may be hashed and shown. */
export function validateGatedActionFields(fields: GatedActionFields): string[] {
  const problems: string[] = [];
  if (!fields.taskId) problems.push('taskId is required');
  if (!GATED_KINDS.includes(fields.kind)) problems.push(`kind must be one of ${GATED_KINDS.join(', ')}`);
  if (!/^https?:\/\/[a-z0-9.-]+(:[0-9]+)?$/.test(fields.origin)) problems.push('origin must be lowercase scheme://host[:port]');
  if (!fields.label.trim()) problems.push('label is required');
  if (!Array.isArray(fields.summaryLines) || fields.summaryLines.length === 0 || fields.summaryLines.some((l) => typeof l !== 'string' || !l.trim())) {
    problems.push('summaryLines must be a non-empty list of non-empty strings');
  }
  const hasAmount = fields.amountMinor !== undefined;
  if (hasAmount && !(Number.isSafeInteger(fields.amountMinor) && (fields.amountMinor as number) >= 0)) {
    problems.push('amountMinor must be a non-negative integer');
  }
  if (hasAmount !== (fields.currency !== undefined)) problems.push('amountMinor and currency go together');
  if (fields.currency !== undefined && !/^[A-Z]{3}$/.test(fields.currency)) problems.push('currency must be an upper-case ISO 4217 code');
  if (GATED_AMOUNT_REQUIRED.has(fields.kind) && !hasAmount) problems.push(`${fields.kind} requires amountMinor and currency`);
  return problems;
}

/** Canonical JSON: object keys sorted at every level, undefined members dropped, no whitespace. */
export function gatedCanonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? 'null' : gatedCanonicalJson(v))).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${gatedCanonicalJson(v)}`).join(',')}}`;
}

/** sha256 hex of the canonical JSON (UTF-8) of the fields. L3 and L4 both call THIS function. */
export function gatedActionDigest(fields: GatedActionFields): string {
  const { taskId, kind, origin, label, summaryLines, amountMinor, currency } = fields;
  return sha256Hex(new TextEncoder().encode(gatedCanonicalJson({ taskId, kind, origin, label, summaryLines, amountMinor, currency })));
}

export type ApprovalConsumeResult =
  | { ok: true; tokenId: string }
  | { ok: false; reason: 'missing' | 'unknown' | 'expired' | 'spent' | 'wrong_action' | 'wrong_task' };

/** Implemented by L4: atomic single-use, expiring, bound to (taskId, digest). */
export interface ApprovalTokenVerifier {
  consume(token: string, action: { taskId: string; digest: string }): Promise<ApprovalConsumeResult>;
}
