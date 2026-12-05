// Ports the travel and shopping flows (lane L5) consume. The flows never touch a
// browser, the WhatsApp bridge or the vault directly. They go through these three
// ports, which the owning lanes implement:
//
//   BrowserPort  -> L3 sandboxed per-task browser runtime
//   ApprovalPort -> L4 user-in-the-loop over WhatsApp (choices + approval tokens)
//   SecretPort   -> L2 Secure Vault (saved credentials + one-time values)
//
// The shapes were posted on programme task 01a2451e-caf2 so the owning lanes can
// adapt to them. Two rules are carried by the types, not by convention:
//   1. Secrets travel as SecretRef handles. A flow can pass one to BrowserPort.fill,
//      and the runtime resolves it inside the sandbox; no port returns plaintext.
//   2. Anything that books, pays, checks in or submits goes through
//      BrowserPort.commit, which takes an ApprovalToken bound to an ActionDescriptor.
//      The runtime refuses a commit whose token is missing, used, expired or bound
//      to a different action. There is no other way to press a committing button.

import type { GatedActionFields, GatedKind } from '@tm8/contract';

/** An opaque handle to a secret held by the vault. Never the value itself. */
export interface SecretRef {
  readonly kind: 'secret-ref';
  readonly handle: string;
}

export function isSecretRef(v: unknown): v is SecretRef {
  return typeof v === 'object' && v !== null && (v as SecretRef).kind === 'secret-ref' && typeof (v as SecretRef).handle === 'string';
}

/**
 * What an approval is bound to: exactly the contract's GatedActionFields (taskId, kind,
 * origin, label, summaryLines, amountMinor, currency), from @tm8/contract. Kinds:
 * booking -> book, shop order -> checkout, government form / free check-in -> submit or
 * check_in, ANY step that charges money (paid seat, baggage) -> pay with its amount.
 */
export type ActionKind = GatedKind;
export type ActionDescriptor = Readonly<Omit<GatedActionFields, 'summaryLines'>> & { readonly summaryLines: readonly string[] };

/** L4's grant on an explicit YES. Single-use, action-bound, expiring; L3 consumes it. */
export interface ApprovalToken {
  /** Ask id; safe to log. */
  readonly id: string;
  /** 'tm8a_' secret string; never log it. */
  readonly token: string;
  readonly actionDigest: string;
  readonly expiresAt: string;
}

/** Where a screenshot or page snapshot was stored (a file on the task, in L3). */
export interface EvidenceRef {
  readonly label: string;
  readonly url: string;
  readonly path?: string;
}

/**
 * Field spec for BrowserPort.rows: each key maps to a CSS selector relative to the
 * matched row. A trailing `@attr` reads an attribute instead of text; `@attr` alone
 * reads it from the row element itself.
 */
export type RowFields = Record<string, string>;

export interface BrowserPort {
  goto(url: string): Promise<void>;
  url(): string;
  /** Fill an input/select/textarea. A SecretRef is resolved inside the runtime. */
  fill(selector: string, value: string | SecretRef): Promise<void>;
  /** Tick a checkbox or radio. */
  check(selector: string): Promise<void>;
  /** A click that commits nothing: navigation, search, select a result, add to cart. */
  click(selector: string): Promise<void>;
  /** The only way to press a button that books, pays, checks in or submits. */
  commit(selector: string, token: ApprovalToken, action: ActionDescriptor): Promise<void>;
  exists(selector: string): Promise<boolean>;
  text(selector: string): Promise<string>;
  rows(selector: string, fields: RowFields): Promise<Array<Record<string, string>>>;
  screenshot(label: string): Promise<EvidenceRef>;
}

export interface ChoiceOption {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
}

export interface ApprovalPort {
  /** Ask the user to pick one numbered option. null = the user cancelled. */
  choose(req: { taskId: string; question: string; options: readonly ChoiceOption[] }): Promise<string | null>;
  /** Show the final summary and ask for an explicit approve. null = declined. */
  approve(req: { taskId: string; action: ActionDescriptor; digest: string }): Promise<ApprovalToken | null>;
}

/**
 * Exactly L2's one-time formats (PR #1527, OneTimeInputFormat). There is deliberately
 * NO card-number or expiry kind: programme PCI ruling, a full PAN never travels over
 * WhatsApp or through tm8. Payment = the site's saved card + CVV + bank OTP, UPI, or a
 * payment link the user completes themselves.
 */
export type OneTimeKind = 'otp' | 'cvv' | 'passport_number' | 'id_number' | 'date' | 'text';

export interface SecretPort {
  /** A saved login for this site, or null when the user saved none. */
  credential(req: { taskId: string; origin: string }): Promise<{ username: SecretRef; password: SecretRef } | null>;
  /** A value asked from the user for this task only (via L4) and never persisted (L2). */
  oneTime(req: { taskId: string; kind: OneTimeKind; prompt: string }): Promise<SecretRef>;
}
