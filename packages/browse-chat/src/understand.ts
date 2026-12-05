import { QUESTIONS, REQUIRED, SLOT_KEYS, validateUnderstanding, type Domain, type FakeProfile, type Question, type Requirement, type SlotKey, type Slots, type Turn, type Understanding } from './schema.js';

const CITY = '(?:Dubai|DXB|Mumbai|BOM|Delhi|DEL|London|LHR|Paris|CDG|Goa|GOI|Bengaluru|BLR|Singapore|SIN|Abu Dhabi|AUH)';
const canonicalCity = (s: string): string => ({ dxb: 'Dubai', bom: 'Mumbai', del: 'Delhi', lhr: 'London', cdg: 'Paris', goi: 'Goa', blr: 'Bengaluru', sin: 'Singapore', auh: 'Abu Dhabi' }[s.toLowerCase()] ?? s.replace(/\b\w/g, c => c.toUpperCase()));
const PRODUCTS: Array<[RegExp, string, Domain]> = [
  [/\b(?:t-?shirts?)\b/i, 't-shirt', 'clothes'], [/\bjeans\b/i, 'jeans', 'clothes'],
  [/\b(?:trainers?|sneakers?)\b/i, 'sneakers', 'clothes'], [/\bdress(?:es)?\b/i, 'dress', 'clothes'],
  [/\bjackets?\b/i, 'jacket', 'clothes'], [/\blaptops?\b/i, 'laptop', 'electronics'],
  [/\b(?:phones?|mobiles?)\b/i, 'phone', 'electronics'], [/\bheadphones?\b/i, 'headphones', 'electronics'],
  [/\bmonitors?\b/i, 'monitor', 'electronics'], [/\btablets?\b/i, 'tablet', 'electronics'],
];
export function secretShaped(text: string): boolean {
  return /\b(?:otp|one.time (?:code|password)|password|cvv|api[_ -]?key)\s*(?:is|:|=)\s*\S+/i.test(text)
    || /\b(?:sk|ghp)_[a-z0-9]{12,}\b/i.test(text)
    || /\b(?:\d[ -]?){13,19}\b/.test(text);
}
function domainOf(text: string): Domain {
  if (/\b(?:declaration|air suvidha|travel form)\b/i.test(text)) return 'declaration';
  if (/\b(?:hotel|room|stay|check.in|check.out)\b/i.test(text)) return 'hotels';
  if (/\b(?:flight|fly|flying|one.way|return trip)\b/i.test(text)) return 'flights';
  for (const [pattern, , domain] of PRODUCTS) if (pattern.test(text)) return domain;
  if (/\b(?:clothes|clothing)\b/i.test(text)) return 'clothes';
  if (/\belectronics\b/i.test(text)) return 'electronics';
  return 'unknown';
}
/** Small, deterministic fixture baseline. Unrecognized/relative dates stay missing. */
export function interpret(transcript: readonly Turn[]): Understanding {
  let domain: Domain = 'unknown';
  let slots: Slots = {};
  const conflicts = new Set<SlotKey>();
  for (const turn of transcript) {
    if (turn.role !== 'user' || secretShaped(turn.text)) continue;
    const text = turn.text;
    const nextDomain = domainOf(text);
    if (nextDomain !== 'unknown' && nextDomain !== domain) {
      domain = nextDomain; slots = {}; conflicts.clear();
    }
    const found: Slots = {};
    const set = (key: SlotKey, value: string | number) => { found[key] = value; };
    const from = new RegExp(`\\bfrom (${CITY})\\b`, 'i').exec(text);
    const to = new RegExp(`\\b(?:to|in|near) (${CITY})\\b`, 'i').exec(text);
    if (from && domain === 'flights') set('origin', canonicalCity(from[1]!));
    if (to && (domain === 'flights' || domain === 'hotels')) set('destination', canonicalCity(to[1]!));
    for (const [pattern, product, productDomain] of PRODUCTS) if (productDomain === domain && pattern.test(text)) set('product', product);
    const dates = [...text.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)].map(m => m[0]);
    const labelledDate = /\b(?:departureDate|returnDate|checkIn|checkOut|arrivalDate):/i.test(text);
    if (!labelledDate && domain === 'flights' && dates[0]) {
      if (dates.length === 1 && /\breturn(?:ing| date)?\s+(?:on\s+)?\d{4}/i.test(text)) set('returnDate', dates[0]);
      else { set('departureDate', dates[0]); if (dates[1]) set('returnDate', dates[1]); }
    }
    if (!labelledDate && domain === 'hotels' && dates[0]) {
      if (dates.length === 1 && /\bcheck.out\s+(?:on\s+)?\d{4}/i.test(text)) set('checkOut', dates[0]);
      else { set('checkIn', dates[0]); if (dates[1]) set('checkOut', dates[1]); }
    }
    if (!labelledDate && domain === 'declaration' && dates[0]) set('arrivalDate', dates[0]);
    const currency = /\b(AED|USD|EUR|GBP|INR)\b/i.exec(text)?.[1]?.toUpperCase();
    if (currency) set('currency', currency);
    const budget = /(?:under|below|budget(?: of| is)?|up to|max)\s*(?:(?:AED|USD|EUR|GBP|INR)\s*)?(\d+(?:\.\d{1,2})?)\b/i.exec(text)
      ?? /\b(?:AED|USD|EUR|GBP|INR)\s*(\d+(?:\.\d{1,2})?)/i.exec(text);
    if (budget) set('budgetMinor', Math.round(Number(budget[1]) * 100));
    const size = /\bsize\s+(XXS|XS|S|M|L|XL|XXL|\d{1,3})\b/i.exec(text);
    if (size) set('size', size[1]!.toUpperCase());
    const color = /\b(black|white|blue|red|green|beige)\b/i.exec(text);
    if (color && domain === 'clothes') set('color', color[1]!.toLowerCase());
    const count = /\b(?:for\s+)?(\d+)\s+(?:people|travell?ers?|adults?|guests?)\b/i.exec(text);
    if (count && domain === 'flights') set('travellers', Number(count[1]));
    if (count && domain === 'hotels') set('guests', Number(count[1]));
    const seat = /\bseat\s+(\d{1,2}[A-F])\b/i.exec(text);
    if (seat) set('seat', seat[1]!.toUpperCase());
    if (domain === 'declaration') {
      const flight = /\b(?:flight\s+)?([A-Z]{2}\s?\d{2,4})\b/.exec(text);
      if (flight) set('flightNumber', flight[1]!.replace(/\s/g, ''));
      const port = /\b(?:arriving at|arrival airport|port)\s+([A-Z]{3})\b/i.exec(text);
      if (port) set('arrivalPort', port[1]!.toUpperCase());
      const country = /\bfrom\s+(UAE|India|UK|Singapore)\b/i.exec(text);
      if (country) set('travelOrigin', ({ uae: 'UAE', india: 'India', uk: 'UK', singapore: 'Singapore' } as Record<string, string>)[country[1]!.toLowerCase()]!);
      const address = /\baddress\s*(?:is|:)\s*([^;\n]+?)(?:[.!]?$)/i.exec(text);
      if (address) set('destinationAddress', address[1]!.trim());
    }
    // Explicit allowlisted corrections, e.g. “returnDate: 2027-02-10”. Never accept arbitrary fields.
    for (const key of SLOT_KEYS) {
      const match = new RegExp(`\\b${key}:\\s*([^;\\n]+)`, 'i').exec(text);
      if (match) set(key, ['budgetMinor', 'travellers', 'guests', 'quantity'].includes(key) ? Number(match[1]) : match[1]!.trim());
    }
    // Conflicting alternatives in the same message are choices, not defaults.
    for (const key of Object.keys(found) as SlotKey[]) conflicts.delete(key);
    if (domain === 'clothes' && /\bsize\s+\w+\s+(?:or|and)\s+\w+\b/i.test(text)) conflicts.add('size');
    if (domain === 'flights' && /\b(?:on\s+)?\d{4}-\d{2}-\d{2}\s+or\s+\d{4}-\d{2}-\d{2}/i.test(text)) { conflicts.add('departureDate'); delete found.returnDate; }
    if (/\b(?:under|budget)\s+(?:[A-Z]{3}\s+)?\d+(?:\.\d+)?\s+or\s+(?:[A-Z]{3}\s+)?\d+/i.test(text)) conflicts.add('budgetMinor');
    slots = { ...slots, ...found };
  }
  return validateUnderstanding({ domain, slots, conflicts: [...conflicts] });
}
function validSlot(key: SlotKey, value: unknown): value is string | number {
  if (['budgetMinor', 'travellers', 'guests', 'quantity'].includes(key)) return typeof value === 'number' && Number.isSafeInteger(value) && value >= (key === 'budgetMinor' ? 0 : 1);
  if (typeof value !== 'string' || !value.trim() || secretShaped(value)) return false;
  if (['departureDate', 'returnDate', 'checkIn', 'checkOut', 'arrivalDate'].includes(key)) return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  if (key === 'currency') return /^[A-Z]{3}$/.test(value);
  return value.length <= 160;
}
export function requirements(understanding: Understanding, profile: FakeProfile): Requirement {
  if (profile.fake !== true) throw new Error('Phase B requires a fake profile');
  const u = validateUnderstanding(understanding);
  const slots: Slots = {};
  const sources: Requirement['sources'] = {};
  const defaults = u.domain === 'unknown' ? {} : profile.defaults[u.domain] ?? {};
  for (const key of SLOT_KEYS) {
    if (validSlot(key, defaults[key])) { slots[key] = defaults[key]; sources[key] = 'profile'; }
    if (Object.hasOwn(u.slots, key)) {
      delete slots[key]; delete sources[key];
      if (validSlot(key, u.slots[key])) { slots[key] = u.slots[key]; sources[key] = 'user'; }
    }
  }
  const conflicts = new Set(u.conflicts);
  if (typeof slots.checkIn === 'string' && typeof slots.checkOut === 'string' && slots.checkOut <= slots.checkIn) conflicts.add('checkOut');
  if (typeof slots.departureDate === 'string' && typeof slots.returnDate === 'string' && slots.returnDate < slots.departureDate) conflicts.add('returnDate');
  for (const key of conflicts) { delete slots[key]; delete sources[key]; }
  return { domain: u.domain, slots, sources, conflicts: [...conflicts], missing: REQUIRED[u.domain].filter(k => slots[k] === undefined) };
}
/** One question at a time; callers may inspect all needed slot ids for evaluation. */
export function neededQuestions(r: Requirement): Question[] {
  if (r.domain === 'unknown') return [{ slot: 'domain', text: QUESTIONS.domain }];
  return [...new Set([...r.conflicts, ...r.missing])].map(slot => ({ slot, text: r.conflicts.includes(slot) ? `Please choose one. ${QUESTIONS[slot]}` : QUESTIONS[slot] }));
}
export function understand(transcript: readonly Turn[], profile: FakeProfile): Requirement { return requirements(interpret(transcript), profile); }
