import { QUESTIONS, REQUIRED, SLOT_KEYS, validateUnderstanding, type Domain, type FakeProfile, type Question, type Requirement, type SlotKey, type Slots, type Turn, type Understanding } from './schema.js';

import { inferDomain, normalizePlace, readLocations, readProducts } from './language.js';

export function secretShaped(text: string): boolean {
  return /\b(?:otp|one.time (?:code|password)|password|cvv|api[_ -]?key)\s*(?:is|:|=)\s*\S+/i.test(text)
    || /\b(?:sk|ghp)_[a-z0-9]{12,}\b/i.test(text)
    || /\b(?:\d[ -]?){13,19}\b/.test(text);
}
/** Small, deterministic fixture baseline. Unrecognized/relative dates stay missing. */
export function interpret(transcript: readonly Turn[]): Understanding {
  let domain: Domain = 'unknown';
  let slots: Slots = {};
  const conflicts = new Set<SlotKey>();
  const excludedProducts = new Set<string>();
  for (const turn of transcript) {
    if (turn.role !== 'user' || secretShaped(turn.text)) continue;
    const text = turn.text;
    const products = readProducts(text);
    const reading = inferDomain(text, products);
    const nextDomain = reading.domain;
    if (reading.ambiguous || (nextDomain === 'unknown' && reading.rejected.includes(domain))) {
      domain = 'unknown'; slots = {}; conflicts.clear();
    }
    if (nextDomain !== 'unknown' && nextDomain !== domain) {
      domain = nextDomain; slots = {}; conflicts.clear();
    }
    const found: Slots = {};
    const set = (key: SlotKey, value: string | number) => { found[key] = value; };
    const locations = readLocations(text, domain);
    Object.assign(found, locations.slots);
    for (const rejected of products.rejected) excludedProducts.add(rejected);
    if (products.selected?.domain === domain) { set('product', products.selected.product); excludedProducts.delete(products.selected.product); }
    if (typeof slots.product === 'string' && excludedProducts.has(slots.product)) delete slots.product;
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
      if (match) {
        if (key === 'product' && products.mentions.length) continue;
        const value = ['origin', 'destination'].includes(key) ? normalizePlace(match[1]!) : match[1]!.trim();
        if (value !== undefined) set(key, ['budgetMinor', 'travellers', 'guests', 'quantity'].includes(key) ? Number(value) : value);
      }
    }
    // Conflicting alternatives in the same message are choices, not defaults.
    for (const key of Object.keys(found) as SlotKey[]) conflicts.delete(key);
    for (const key of locations.conflicts) { conflicts.add(key); delete slots[key]; delete found[key]; }
    if (products.ambiguous) { conflicts.add('product'); delete slots.product; delete found.product; }
    if (domain === 'clothes' && /\bsize\s+\w+\s+(?:or|and)\s+\w+\b/i.test(text)) conflicts.add('size');
    if (domain === 'flights' && /\b(?:on\s+)?\d{4}-\d{2}-\d{2}\s+or\s+\d{4}-\d{2}-\d{2}/i.test(text)) { conflicts.add('departureDate'); delete found.returnDate; }
    if (/\b(?:under|budget)\s+(?:[A-Z]{3}\s+)?\d+(?:\.\d+)?\s+or\s+(?:[A-Z]{3}\s+)?\d+/i.test(text)) conflicts.add('budgetMinor');
    slots = { ...slots, ...found };
  }
  return validateUnderstanding({ domain, slots, conflicts: [...conflicts], ...(excludedProducts.size ? { excludedProducts: [...excludedProducts] } : {}) });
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
    const defaultProduct = key === 'product' ? readProducts(String(defaults[key])).selected?.product ?? String(defaults[key]) : undefined;
    if (validSlot(key, defaults[key]) && !(defaultProduct && u.excludedProducts?.includes(defaultProduct))) { slots[key] = defaults[key]; sources[key] = 'profile'; }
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
