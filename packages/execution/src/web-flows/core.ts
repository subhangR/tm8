// Shared machinery for the L5 flows: the flow context, the step log, money parsing,
// the action digest, and approveAndCommit, the only path from "the user approved" to
// "the button that books/pays/submits was pressed".
//
// Flows are deterministic code. Page text is only ever parsed into typed fields
// (prices, ids, names) and shown back to the user as data; nothing read from a page
// can change which step runs next or which option is picked. That is the main
// prompt-injection defence at this layer. L3 adds its own guard underneath.

import { GATED_AMOUNT_REQUIRED, gatedActionDigest, validateGatedActionFields } from '@tm8/contract';
import type { ActionDescriptor, ActionKind, ApprovalPort, BrowserPort, ChoiceOption, EvidenceRef, SecretPort } from './ports.js';

export interface FlowLogEntry {
  readonly at: string;
  readonly step: string;
  readonly detail: string;
  readonly evidence?: EvidenceRef;
}

export interface FlowContext {
  readonly taskId: string;
  readonly browser: BrowserPort;
  readonly approvals: ApprovalPort;
  readonly secrets: SecretPort;
  readonly log: FlowLogEntry[];
  readonly now?: () => Date;
}

export type FlowStopReason =
  | 'user_cancelled'
  | 'declined'
  | 'no_options'
  | 'summary_changed'
  | 'unexpected_page'
  | 'site_error';

/** A flow ended without committing. Nothing was booked, paid or submitted after the throw. */
export class FlowStop extends Error {
  constructor(readonly reason: FlowStopReason, message: string) {
    super(`${reason}: ${message}`);
    this.name = 'FlowStop';
  }
}

export function record(ctx: FlowContext, step: string, detail: string, evidence?: EvidenceRef): void {
  ctx.log.push({ at: (ctx.now?.() ?? new Date()).toISOString(), step, detail, ...(evidence ? { evidence } : {}) });
}

/** Screenshot + log line for one step. */
export async function snap(ctx: FlowContext, step: string, detail = ''): Promise<EvidenceRef> {
  const evidence = await ctx.browser.screenshot(step);
  record(ctx, step, detail, evidence);
  return evidence;
}

/** Fail with unexpected_page unless `selector` is on the page (e.g. an error page came back). */
export async function expectPage(ctx: FlowContext, selector: string, what: string): Promise<void> {
  if (await ctx.browser.exists(selector)) return;
  const err = (await ctx.browser.exists('[data-testid="error"]')) ? await ctx.browser.text('[data-testid="error"]') : '';
  await snap(ctx, `unexpected:${what}`, err);
  throw new FlowStop(err ? 'site_error' : 'unexpected_page', `expected ${what} at ${ctx.browser.url()}${err ? ` (site said: ${err})` : ''}`);
}

export async function pick(ctx: FlowContext, question: string, options: readonly ChoiceOption[]): Promise<string> {
  if (options.length === 0) throw new FlowStop('no_options', question);
  const id = await ctx.approvals.choose({ taskId: ctx.taskId, question, options });
  if (id === null) throw new FlowStop('user_cancelled', question);
  if (!options.some((o) => o.id === id)) throw new FlowStop('user_cancelled', `answer ${id} is not one of the options`);
  record(ctx, 'choice', `${question} -> ${id}`);
  return id;
}

export interface Money {
  readonly minor: number;
  readonly currency: string;
}

const SYMBOLS: Record<string, string> = { '₹': 'INR', $: 'USD', '€': 'EUR', '£': 'GBP', 'AED': 'AED' };

/** "INR 12,345.50", "₹12,345", "$ 99" -> minor units. Throws on anything else. */
export function parseMoney(text: string): Money {
  const t = text.replace(/\s+/g, ' ').trim();
  const m = /^(?:([A-Z]{3})|([₹$€£]))\s?([0-9][0-9,]*)(?:\.([0-9]{1,2}))?$/.exec(t);
  if (!m) throw new FlowStop('unexpected_page', `not a price: ${JSON.stringify(text)}`);
  const currency = m[1] ?? SYMBOLS[m[2] ?? ''] ?? '';
  const major = Number((m[3] ?? '').replace(/,/g, ''));
  const minor = Number((m[4] ?? '0').padEnd(2, '0'));
  return { minor: major * 100 + minor, currency };
}

export function formatMoney(m: Money): string {
  const major = Math.floor(m.minor / 100).toLocaleString('en-IN');
  const minor = m.minor % 100;
  return `${m.currency} ${major}${minor ? `.${String(minor).padStart(2, '0')}` : ''}`;
}

/**
 * The digest an approval token is bound to. This is the ONE canonical function in
 * @tm8/contract (packages/contract/src/gated-action.ts, coordinator's final ruling on
 * programme task 01a2451e): the L3 guard computes it from the live page at click time,
 * and L4 recomputes it from exactly what WhatsApp shows. L5 adds no hash of its own; it
 * refuses to ask for approval of fields the contract rejects (e.g. pay/checkout/book
 * with no readable price).
 */
export function actionDigest(a: ActionDescriptor): string {
  const problems = validateGatedActionFields({ ...a, summaryLines: [...a.summaryLines] });
  if (problems.length) {
    const priceMissing = GATED_AMOUNT_REQUIRED.has(a.kind) && a.amountMinor === undefined;
    throw new FlowStop('unexpected_page', priceMissing ? `${a.kind} needs a readable price before it can be approved` : `cannot ask for approval: ${problems.join('; ')}`);
  }
  return gatedActionDigest({ ...a, summaryLines: [...a.summaryLines] });
}

/** scheme+host[+port], lowercased. */
export function originOf(url: string): string {
  return new URL(url).origin.toLowerCase();
}

export interface ReviewState {
  readonly lines: readonly string[];
  readonly total?: Money;
}

export interface CommitSpec {
  readonly kind: ActionKind;
  /** Selector of the committing button. */
  readonly selector: string;
  /** Accessible name of that button, as the runtime will see it. */
  readonly label: string;
  /** Reads the review page as it is right now. Called before approval and again just before commit. */
  readonly readReview: () => Promise<ReviewState>;
  /** Fills that must happen after approval but before the press (e.g. the CVV). */
  readonly beforeCommit?: () => Promise<void>;
  /**
   * Reload the review page before the post-approval re-read (default true), so a
   * price the SERVER changed while the user was deciding is seen, not the stale DOM.
   * Set false only for a review page that is a POST result and cannot be reloaded.
   */
  readonly reloadBeforeRecheck?: boolean;
}

export const MAX_SUMMARY_LINES = 8;

/** Fit a summary into at most `max` lines: lines from the max-th on are folded into one. */
export function fitSummary(lines: readonly string[], max = MAX_SUMMARY_LINES): string[] {
  if (lines.length <= max) return [...lines];
  return [...lines.slice(0, max - 1), lines.slice(max - 1).join('; ')];
}

/** L4 refuses a line it cannot show faithfully on WhatsApp: no control chars, at most this many characters. */
export const MAX_SUMMARY_LINE_CHARS = 300;

/** Collapse whitespace/control characters and cut to the line limit, deterministically (both reads clamp the same way). */
export function displayLine(line: string, max = MAX_SUMMARY_LINE_CHARS): string {
  // eslint-disable-next-line no-control-regex
  const flat = line.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}

function describe(ctx: FlowContext, spec: CommitSpec, seen: ReviewState): ActionDescriptor {
  const total = seen.total ? [`Total: ${formatMoney(seen.total)}`] : [];
  return {
    taskId: ctx.taskId,
    kind: spec.kind,
    origin: originOf(ctx.browser.url()),
    label: spec.label,
    ...(seen.total ? { amountMinor: seen.total.minor, currency: seen.total.currency } : {}),
    // The total always gets its own final line, never folded away.
    summaryLines: [...fitSummary(seen.lines, MAX_SUMMARY_LINES - total.length), ...total].map((l) => displayLine(l)),
  };
}

/**
 * Show the user the review page, get an approval token bound to exactly that
 * summary and amount, re-read the page, and press the button only if nothing changed.
 * Declined, cancelled or changed = FlowStop, and the button is never pressed.
 */
export async function approveAndCommit(ctx: FlowContext, spec: CommitSpec): Promise<ActionDescriptor> {
  const action = describe(ctx, spec, await spec.readReview());
  const digest = actionDigest(action);
  await snap(ctx, 'review', action.summaryLines.join(' | '));

  const token = await ctx.approvals.approve({ taskId: ctx.taskId, action, digest });
  if (!token) {
    record(ctx, 'approval', 'declined by user; nothing committed');
    throw new FlowStop('declined', action.summaryLines.join(' | '));
  }
  if (token.actionDigest !== digest) throw new FlowStop('declined', 'approval token is bound to a different action');
  record(ctx, 'approval', `approved (ask ${token.id}, expires ${token.expiresAt})`);

  if (spec.reloadBeforeRecheck !== false) {
    const reviewUrl = ctx.browser.url();
    await ctx.browser.goto(reviewUrl);
    if (originOf(ctx.browser.url()) !== action.origin) throw new FlowStop('unexpected_page', `review reload left ${action.origin}`);
  }
  const again = describe(ctx, spec, await spec.readReview());
  if (actionDigest(again) !== digest) {
    await snap(ctx, 'summary-changed', again.summaryLines.join(' | '));
    throw new FlowStop('summary_changed', `approved [${action.summaryLines.join(' | ')}] but the page now says [${again.summaryLines.join(' | ')}]; ask the user again`);
  }
  await spec.beforeCommit?.();
  await ctx.browser.commit(spec.selector, token, action);
  record(ctx, 'commit', `${spec.kind} "${spec.label}" on ${action.origin}`);
  return action;
}

const SENSITIVE_KEY = /passport|card|cvv|otp|date of birth|\bdob\b|password|aadhaar|pan\b/i;

/** Keep the last two characters of a sensitive value: "Z1234567" -> "••••••67". */
export function mask(v: string): string {
  return v.length <= 2 ? '••' : `${'•'.repeat(Math.min(v.length - 2, 8))}${v.slice(-2)}`;
}

/**
 * Read every `<div class="line"><dt>k</dt><dd>v</dd></div>` of a summary block as
 * "k: v". Values under sensitive keys (passport, card, date of birth...) are masked,
 * so they never reach the approval message, the log or the evidence text.
 */
export async function readSummaryLines(ctx: FlowContext, selector: string): Promise<string[]> {
  const rows = await ctx.browser.rows(`${selector} .line`, { k: 'dt', v: 'dd' });
  return rows.map((r) => `${r.k}: ${SENSITIVE_KEY.test(r.k ?? '') ? mask(r.v ?? '') : r.v}`);
}

/**
 * Selectors for paying with the account's SAVED card: the flow supplies only the CVV
 * (before the committing press) and the bank's OTP (after it, on the 3-D Secure page),
 * both as one-time values. No card number or expiry is ever asked for.
 */
export interface SavedCardSelectors {
  /** Text naming the saved card, e.g. "Visa •••• 1111"; used in the CVV prompt. */
  readonly savedCard: string;
  readonly cvv: string;
  readonly bankOtp: string;
  readonly bankVerify: string;
}

/** Ask the user (one-time, hidden) for the CVV of the saved card and fill it. */
export async function fillSavedCardCvv(ctx: FlowContext, sel: SavedCardSelectors, forWhat: string): Promise<void> {
  const card = (await ctx.browser.exists(sel.savedCard)) ? (/(\w+)?\s*•+\s*\d{4}/.exec(await ctx.browser.text(sel.savedCard))?.[0] ?? 'saved card') : 'saved card';
  await ctx.browser.fill(sel.cvv, await ctx.secrets.oneTime({ taskId: ctx.taskId, kind: 'cvv', prompt: `CVV of your ${card} for ${forWhat}` }));
}

/**
 * After the approved press: if the bank's OTP page appears, ask the user for the OTP
 * (one-time, hidden), submit it, and leave the browser on whatever follows. Verifying
 * a payment the user already approved is not a new commitment, so it needs no token.
 */
export async function completeBankOtp(ctx: FlowContext, sel: SavedCardSelectors, forWhat: string): Promise<void> {
  if (!(await ctx.browser.exists(sel.bankOtp))) return;
  await snap(ctx, 'bank-otp', `bank verification for ${forWhat}`);
  await ctx.browser.fill(sel.bankOtp, await ctx.secrets.oneTime({ taskId: ctx.taskId, kind: 'otp', prompt: `OTP your bank just sent to your phone to verify ${forWhat}` }));
  await ctx.browser.click(sel.bankVerify);
}
