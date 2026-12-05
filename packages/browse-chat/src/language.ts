import type { Domain, SlotKey, Slots } from './schema.js';

interface ProductTerm { pattern: RegExp; product: string; domain: 'clothes' | 'electronics' }
const PRODUCT_TERMS: readonly ProductTerm[] = [
  { pattern: /\bt-?shirts?\b/gi, product: 't-shirt', domain: 'clothes' },
  { pattern: /\bjeans\b/gi, product: 'jeans', domain: 'clothes' },
  { pattern: /\b(?:trainers?|sneakers?)\b/gi, product: 'sneakers', domain: 'clothes' },
  { pattern: /\bdress(?:es)?\b/gi, product: 'dress', domain: 'clothes' },
  { pattern: /\bjackets?\b/gi, product: 'jacket', domain: 'clothes' },
  { pattern: /\b(?:trousers|pants)\b/gi, product: 'trousers', domain: 'clothes' },
  { pattern: /\bhoodies?\b/gi, product: 'hoodie', domain: 'clothes' },
  { pattern: /\b(?:sweaters?|jumpers?)\b/gi, product: 'sweater', domain: 'clothes' },
  { pattern: /\bshirts?\b/gi, product: 'shirt', domain: 'clothes' },
  { pattern: /\b(?:laptops?(?: computers?)?|notebook computers?)\b/gi, product: 'laptop', domain: 'electronics' },
  { pattern: /\b(?:smartphones?|mobile phones?|cell ?phones?|phones?|mobiles?)\b/gi, product: 'phone', domain: 'electronics' },
  { pattern: /\bheadphones?\b/gi, product: 'headphones', domain: 'electronics' },
  { pattern: /\b(?:earbuds?|earphones?)\b/gi, product: 'earbuds', domain: 'electronics' },
  { pattern: /\bmonitors?\b/gi, product: 'monitor', domain: 'electronics' },
  { pattern: /\btablets?\b/gi, product: 'tablet', domain: 'electronics' },
  { pattern: /\b(?:TVs?|televisions?)\b/gi, product: 'television', domain: 'electronics' },
  { pattern: /\bcameras?\b/gi, product: 'camera', domain: 'electronics' },
  { pattern: /\bsmartwatches?\b/gi, product: 'smartwatch', domain: 'electronics' },
  { pattern: /\bdesktop computers?\b/gi, product: 'desktop computer', domain: 'electronics' },
];
interface Mention { start: number; end: number; product: string; domain: 'clothes' | 'electronics'; negative: boolean }
/** Negation scope ends at punctuation or an explicit contrast/replacement. */
function negativeAt(text: string, start: number): boolean {
  const left = text.slice(0, start).replace(/[’]/g, "'").replace(/\banything\s+but\b/gi, 'excluding');
  const scope = left.split(/[,;.!?]|\b(?:but|however|instead|rather|with)\b(?!\s+of)/i).at(-1) ?? '';
  if (/\bnot\s+only\b/i.test(scope)) return false;
  if (/\b(?:instead of|rather than)\b[^,;.!?]*$/i.test(left)) return true;
  return /\b(?:not|no|never|without|avoid|skip|exclude|excluding|anything but|replace)\b[^,;.!?]*$/i.test(scope)
    || /\b(?:don't|do not)\s+(?:want|need|buy|get|book|find|choose|show|order)\b[^,;.!?]*$/i.test(scope);
}
export interface ProductReading { mentions: Mention[]; selected?: Mention; ambiguous: boolean; rejected: string[] }
export function readProducts(text: string): ProductReading {
  const candidates: Mention[] = [];
  for (const term of PRODUCT_TERMS) {
    for (const match of text.matchAll(new RegExp(term.pattern))) candidates.push({ start: match.index, end: match.index + match[0].length, product: term.product, domain: term.domain, negative: negativeAt(text, match.index) });
  }
  // A longer alias owns its span (t-shirt must not also mean shirt).
  candidates.sort((a, b) => a.start - b.start || b.end - a.end);
  const mentions: Mention[] = [];
  for (const candidate of candidates) if (!mentions.some(m => candidate.start < m.end && candidate.end > m.start)) mentions.push(candidate);
  const latest = new Map(mentions.map(m => [m.product, m]));
  const positive = mentions.filter(m => !m.negative && !latest.get(m.product)!.negative);
  const distinct = new Set(positive.map(m => m.product));
  const between = positive.length > 1 ? text.slice(positive[0]!.end, positive.at(-1)!.start) : '';
  const correction = !/\b(?:or|and)\b/i.test(between) && /\b(?:actually|instead|rather|change|switch|make that)\b/i.test(between);
  const ambiguous = distinct.size > 1 && !correction;
  return { mentions, selected: ambiguous ? undefined : positive.at(-1), ambiguous, rejected: [...new Set(mentions.filter(m => m.negative).map(m => m.product))] };
}
const DOMAIN_TERMS: ReadonlyArray<{ domain: Exclude<Domain, 'unknown'>; pattern: RegExp }> = [
  { domain: 'declaration', pattern: /\b(?:declarations?|air suvidha|travel forms?|arrival forms?|self[- ]declarations?)\b/gi },
  { domain: 'hotels', pattern: /\b(?:hotels?|accommodations?|lodging|guesthouses?|hostels?|resorts?|somewhere to stay|place to stay|stay(?:ing)?|check[- ]?in|check[- ]?out)\b/gi },
  { domain: 'hotels', pattern: /\b(?:book|reserve|find|need|want|get)\s+(?:me\s+)?(?:(?:a|the|one)\s+)?room\b|\brooms?\s+(?:in|near|at)\b/gi },
  { domain: 'flights', pattern: /\b(?:flights?|fly(?:ing)?|airfares?|plane tickets?|air tickets?|airline tickets?|one[- ]way|return trip)\b/gi },
  { domain: 'clothes', pattern: /\b(?:clothes|clothing|apparel|garments?|outfits?|something to wear)\b/gi },
  { domain: 'electronics', pattern: /\b(?:electronics|electronic devices?|gadgets?|computer equipment)\b/gi },
];
export function inferDomain(text: string, products = readProducts(text)): { domain: Domain; ambiguous: boolean; rejected: Domain[] } {
  const explicit = new Set<Domain>();
  const rejected = new Set<Domain>();
  for (const term of DOMAIN_TERMS) for (const match of text.matchAll(new RegExp(term.pattern))) (negativeAt(text, match.index) ? rejected : explicit).add(term.domain);
  const result = (domain: Domain, ambiguous = false) => ({ domain, ambiguous, rejected: [...rejected] });
  // A declaration may naturally mention its flight or destination hotel.
  if (explicit.has('declaration')) return result('declaration');
  if (explicit.size === 1) return result([...explicit][0]!);
  if (explicit.size > 1) return result('unknown', true);
  const domains = new Set(products.mentions.filter(m => !m.negative).map(m => m.domain));
  return result(domains.size === 1 ? [...domains][0]! : 'unknown', domains.size > 1);
}
const AIRPORT_ALIASES: Readonly<Record<string, string>> = { dxb: 'Dubai', bom: 'Mumbai', del: 'Delhi', lhr: 'London', cdg: 'Paris', goi: 'Goa', blr: 'Bengaluru', sin: 'Singapore', auh: 'Abu Dhabi' };
const PLACE_STOP = /\s+(?:to|from|on|for|with|under|below|budget|max|up\s+to|departing|departure|returning|return|check[- ]?in|check[- ]?out|seat|size|colou?r|currency|quantity|travell?ers|guests|please|thanks|or|and|but|actually|in|near|today|tomorrow|tonight|next|this)\b|\s+\d|[,;!?\n]/i;
const UNSPECIFIED_PLACE = /^(?:anywhere|somewhere|there|here|home|work|a city|any city|the beach|a beach|fly|flying|stay|staying|go|travel)$/i;
export function normalizePlace(input: string): string | undefined {
  const value = input.trim().replace(/[.]+$/, '').replace(/\s+/g, ' ');
  if (!value || value.length > 80 || UNSPECIFIED_PLACE.test(value) || !/^[\p{L}\p{M}][\p{L}\p{M}\s.'’\-]*$/u.test(value)) return undefined;
  if (AIRPORT_ALIASES[value.toLowerCase()]) return AIRPORT_ALIASES[value.toLowerCase()];
  if (/^[A-Z]{2,3}$/.test(value)) return value; // Preserve an unknown explicit airport/location code; do not guess its city.
  if (/^\p{Lu}/u.test(value) && /\p{Ll}/u.test(value)) return value; // Keep the user's spelling of an unfamiliar proper name.
  return value.split(' ').map(word => /^[A-Z]{2}$/.test(word) ? word : word.toLocaleLowerCase('en').replace(/(^|-)[\p{L}]/gu, c => c.toLocaleUpperCase('en'))).join(' ');
}
export function readLocations(text: string, domain: Domain): { slots: Slots; conflicts: SlotKey[] } {
  const slots: Slots = {}; const conflicts = new Set<SlotKey>();
  const markers = domain === 'flights' ? /\b(from|to)\s+/gi : domain === 'hotels' ? /\b(in|near|at)\s+/gi : undefined;
  if (!markers) return { slots, conflicts: [] };
  for (const marker of text.matchAll(markers)) {
    if (negativeAt(text, marker.index)) continue;
    const tail = text.slice(marker.index + marker[0].length);
    const boundary = PLACE_STOP.exec(tail);
    const raw = boundary ? tail.slice(0, boundary.index) : tail;
    const value = normalizePlace(raw);
    if (!value) continue;
    const key = marker[1]!.toLowerCase() === 'from' ? 'origin' : 'destination';
    if ((boundary && /^\s+or\b/i.test(boundary[0])) || (slots[key] !== undefined && slots[key] !== value)) { conflicts.add(key); delete slots[key]; }
    else if (!conflicts.has(key)) slots[key] = value;
  }
  return { slots, conflicts: [...conflicts] };
}
