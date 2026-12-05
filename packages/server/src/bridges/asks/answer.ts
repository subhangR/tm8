/**
 * L4 bridge asks: reading a person's reply, and writing the notices they read.
 * Pure: no I/O, so the table-driven test and the service share it.
 *
 * Every word a person sees for an APPROVAL is rendered from the hashed
 * GatedActionFields (coordinator ruling, 2026-12-05): the asking agent's own
 * prose is never shown for an approval, so it cannot describe one action and
 * collect a token for another.
 */
import {
  formatMinorAmount,
  type GatedActionFields,
  type OneTimeInputFormat,
} from '@tm8/contract';

export interface AskOption { id: string; label: string; detail?: string }

export type AskKind = 'choice' | 'approval' | 'one_time_input';

/** The ask as `internal.bridge_ask_json` answers it (448). */
export interface AskRow {
  id: string;
  spaceId: string;
  bridgeId: string;
  taskId?: string;
  requestedByIdentityId: string;
  approverMemberId: string;
  kind: AskKind;
  prompt: string;
  options?: AskOption[];
  inputFormat?: OneTimeInputFormat;
  action?: GatedActionFields;
  actionDigest?: string;
  noticeMessageId?: string;
  status: 'open' | 'answered' | 'declined' | 'expired' | 'cancelled';
  answer?: { optionId?: string; handle?: string };
  answeredAt?: string;
  expiresAt: string;
  tokenExpiresAt?: string;
  tokenSpent?: boolean;
  createdAt: string;
}

export type ParsedAnswer =
  | { kind: 'choice'; optionId: string }
  | { kind: 'approve' }
  | { kind: 'decline' }
  | { kind: 'value'; value: string }
  | { kind: 'invalid' };

const YES = new Set(['yes', 'y', 'approve', 'approved', 'ok', 'okay', 'confirm', 'confirmed', 'go ahead', 'haan', 'ha', 'han', '👍', '✅']);
const NO = new Set(['no', 'n', 'decline', 'declined', 'reject', 'cancel', 'stop', 'dont', "don't", 'nahi', 'na', '👎', '❌']);

function clean(text: string): string {
  return text.trim().replace(/[\s.!]+$/u, '').trim();
}

/** Digits only, for codes people type with spaces or dashes ("123 456"). */
function digits(text: string): string {
  return text.replace(/[\s-]/g, '');
}

/** The value a one-time format accepts, normalised, or null. */
export function readOneTimeValue(format: OneTimeInputFormat, raw: string): string | null {
  const text = raw.trim();
  switch (format) {
    case 'otp': { const d = digits(text); return /^\d{4,10}$/.test(d) ? d : null; }
    case 'cvv': return /^\d{3,4}$/.test(text) ? text : null;
    case 'passport_number': { const v = text.replace(/\s/g, '').toUpperCase(); return /^[A-Z0-9]{6,12}$/.test(v) ? v : null; }
    case 'id_number': { const v = text.replace(/\s/g, '').toUpperCase(); return /^[A-Z0-9-]{4,24}$/.test(v) ? v : null; }
    case 'date': return /^(\d{4}-\d{2}-\d{2}|\d{2}[/.-]\d{2}[/.-]\d{4})$/.test(text) ? text : null;
    case 'text': return text.length >= 1 && text.length <= 300 ? text : null;
  }
}

/**
 * Formats distinctive enough to accept WITHOUT a quote, when the sender has
 * exactly one open ask. Anything else must quote the ask's notice, so an
 * ordinary message is never swallowed as a passport number.
 */
export const UNQUOTED_FORMATS: readonly OneTimeInputFormat[] = ['otp', 'cvv'];

export function parseAnswer(ask: Pick<AskRow, 'kind' | 'options' | 'inputFormat'>, text: string): ParsedAnswer {
  const t = clean(text);
  if (ask.kind === 'choice') {
    const options = ask.options ?? [];
    const n = /^#?(\d{1,2})$/.exec(t);
    if (n) {
      const i = Number(n[1]);
      return i >= 1 && i <= options.length ? { kind: 'choice', optionId: options[i - 1]!.id } : { kind: 'invalid' };
    }
    const lower = t.toLowerCase();
    const hit = options.find((o) => o.id.toLowerCase() === lower || o.label.trim().toLowerCase() === lower);
    return hit ? { kind: 'choice', optionId: hit.id } : { kind: 'invalid' };
  }
  if (ask.kind === 'approval') {
    const lower = t.toLowerCase();
    if (YES.has(lower)) return { kind: 'approve' };
    if (NO.has(lower)) return { kind: 'decline' };
    return { kind: 'invalid' };
  }
  const value = readOneTimeValue(ask.inputFormat ?? 'text', text);
  return value === null ? { kind: 'invalid' } : { kind: 'value', value };
}

const FORMAT_LABEL: Readonly<Record<OneTimeInputFormat, string>> = {
  otp: 'one-time code', cvv: 'card CVV', passport_number: 'passport number',
  id_number: 'ID number', date: 'date', text: 'answer',
};

export function formatLabel(format: OneTimeInputFormat): string {
  return FORMAT_LABEL[format];
}

const KIND_VERB: Readonly<Record<GatedActionFields['kind'], string>> = {
  submit: 'submit this form', pay: 'pay', checkout: 'place this order', book: 'make this booking', check_in: 'check in',
};

function minutesLeft(expiresAt: string, now: number): number {
  return Math.max(1, Math.round((Date.parse(expiresAt) - now) / 60_000));
}

/** Strip anything that would let agent prose impersonate the notice's own structure. */
function oneLine(text: string, max: number): string {
  const s = text.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** The notice an ask is posted as. */
export function renderAsk(ask: AskRow, now: number = Date.now()): string {
  const mins = minutesLeft(ask.expiresAt, now);
  if (ask.kind === 'choice') {
    const lines = (ask.options ?? []).map((o, i) => `${i + 1}. ${oneLine(o.label, 120)}${o.detail ? ` — ${oneLine(o.detail, 200)}` : ''}`);
    return [`❓ ${oneLine(ask.prompt, 500)}`, ...lines, `Reply to this message with the number (${mins} min).`].join('\n');
  }
  if (ask.kind === 'approval') {
    const a = ask.action!;
    const lines = [`🛒 Approve: ${KIND_VERB[a.kind]}?`, ...a.summaryLines.map((l) => `• ${l}`)];
    if (a.amountMinor !== undefined && a.currency) lines.push(`Total: ${formatMinorAmount(a.amountMinor, a.currency)}`);
    lines.push(`Site: ${a.origin}`, `Button: "${a.label}"`);
    lines.push(`Reply to this message with YES to approve once, or NO. Expires in ${mins} min.`);
    return lines.join('\n');
  }
  const label = formatLabel(ask.inputFormat ?? 'text');
  return [
    `🔒 ${oneLine(ask.prompt, 500)}`,
    `Reply to this message with the ${label}. It goes straight to this one task, is never saved, and your reply is hidden in tm8. You can delete it from this chat afterwards. (${mins} min)`,
  ].join('\n');
}

/** What tm8 stores in place of a one-time reply. Never the value. */
export const HIDDEN_BODY = '🔒 one-time value received (hidden)';
export const HIDDEN_LATE_BODY = '🔒 reply to a closed one-time request (hidden, not used)';
