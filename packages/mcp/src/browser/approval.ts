/**
 * Page-side helpers for the approval gate: which controls commit something, and which prices a
 * page shows. The binding itself (GatedActionFields, gatedActionDigest, the verifier) lives in
 * @tm8/contract (gated-action.ts) so the WhatsApp asker (L4) hashes
 * with the exact same function.
 */
import type { GatedKind } from '@tm8/contract';

/**
 * Which controls commit something. Matched against the accessible name of the targeted control
 * (from the guard's own snapshot), the agent's description and the selector, so mislabelling the
 * element in the tool call does not get past it. First match wins.
 */
const GATED_PATTERNS: ReadonlyArray<[GatedKind, RegExp]> = [
  ['pay', /\b(pay|payment|pay now|purchase|buy( now)?|place (your )?order|complete (the )?purchase|confirm (and|&) pay|authori[sz]e)\b/i],
  ['checkout', /\b(check ?out|proceed to (payment|checkout)|continue to payment)\b/i],
  ['book', /\b(book( now| flight| hotel| it)?|reserve|confirm (booking|reservation))\b/i],
  ['check_in', /\b(check[- ]?in|get boarding pass|confirm seat)\b/i],
  ['submit', /\b(submit|send|apply|sign up|register|confirm|finish|complete|declare|file)\b/i],
];

export function classifyControl(...labels: Array<string | undefined>): GatedKind | null {
  const text = labels.filter((l): l is string => typeof l === 'string' && l.length > 0).join(' • ');
  if (!text) return null;
  for (const [kind, pattern] of GATED_PATTERNS) if (pattern.test(text)) return kind;
  return null;
}

const ZERO_DECIMAL = new Set(['JPY', 'KRW', 'VND', 'CLP', 'ISK', 'UGX']);
const THREE_DECIMAL = new Set(['BHD', 'KWD', 'OMR', 'JOD', 'TND']);

export function minorExponent(currency: string): number {
  const c = currency.toUpperCase();
  return ZERO_DECIMAL.has(c) ? 0 : THREE_DECIMAL.has(c) ? 3 : 2;
}

/** '4,000.50' INR -> 400050. Returns null for anything that is not a plain decimal. */
export function toMinor(decimal: string, currency: string): number | null {
  const n = decimal.replace(/,/g, '').trim();
  const exp = minorExponent(currency);
  const m = /^([0-9]+)(?:\.([0-9]+))?$/.exec(n);
  if (!m) return null;
  const frac = (m[2] ?? '').padEnd(exp, '0');
  if (frac.length > exp && /[1-9]/.test(frac.slice(exp))) return null;
  const value = Number(`${m[1]}${frac.slice(0, exp)}`);
  return Number.isSafeInteger(value) ? value : null;
}

/** Map a currency marker on the page to ISO 4217. */
const SYMBOLS: Record<string, string> = { '₹': 'INR', RS: 'INR', 'RS.': 'INR', $: 'USD', '€': 'EUR', '£': 'GBP' };

export interface PageAmount {
  amountMinor: number;
  currency: string;
}

/**
 * Money amounts readable in page text. `$` is read as USD; a page in another dollar currency must
 * spell the code (e.g. "SGD 120"), otherwise the approved amount will not match and the click is
 * refused, which is the safe direction.
 */
export function amountsOnPage(text: string): PageAmount[] {
  const found: PageAmount[] = [];
  const codes = 'INR|USD|EUR|GBP|AED|QAR|SAR|SGD|JPY|AUD|CAD|CHF|OMR|KWD|BHD';
  const re = new RegExp(
    `(₹|\\$|€|£|\\bRs\\.?|\\b(?:${codes})\\b)\\s?([0-9](?:[0-9,]*[0-9])?(?:\\.[0-9]{1,3})?)|([0-9](?:[0-9,]*[0-9])?(?:\\.[0-9]{1,3})?)\\s?(₹|\\b(?:${codes})\\b)`,
    'gi',
  );
  for (const m of text.matchAll(re)) {
    const marker = (m[1] ?? m[4] ?? '').toUpperCase();
    const currency = SYMBOLS[marker] ?? marker;
    const minor = toMinor(m[2] ?? m[3] ?? '', currency);
    if (minor !== null) found.push({ amountMinor: minor, currency });
  }
  return found;
}
