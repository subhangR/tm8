/** All Phase B data is fabricated. Never put credentials or OTPs in slots. */
export const DOMAINS = ['flights', 'hotels', 'clothes', 'electronics', 'declaration', 'unknown'] as const;
export type Domain = typeof DOMAINS[number];
export type KnownDomain = Exclude<Domain, 'unknown'>;
export const SLOT_KEYS = ['origin', 'destination', 'departureDate', 'returnDate', 'checkIn', 'checkOut', 'arrivalDate', 'flightNumber', 'arrivalPort', 'travelOrigin', 'destinationAddress', 'product', 'size', 'color', 'budgetMinor', 'currency', 'travellers', 'guests', 'quantity', 'seat'] as const;
export type SlotKey = typeof SLOT_KEYS[number];
export type SlotValue = string | number;
export type Slots = Partial<Record<SlotKey, SlotValue>>;
export type Source = 'user' | 'profile';
export interface Requirement {
  domain: Domain;
  slots: Slots;
  sources: Partial<Record<SlotKey, Source>>;
  missing: SlotKey[];
  conflicts: SlotKey[];
}
export interface FakeProfile {
  fake: true;
  defaults: Partial<Record<KnownDomain, Slots>>;
}
export interface Turn { role: 'user' | 'page' | 'assistant'; text: string }
export interface Understanding { domain: Domain; slots: Slots; conflicts: SlotKey[]; excludedProducts?: string[] }
export interface Question { slot: SlotKey | 'domain'; text: string }
export const REQUIRED: Record<Domain, readonly SlotKey[]> = {
  flights: ['origin', 'destination', 'departureDate', 'travellers'],
  hotels: ['destination', 'checkIn', 'checkOut', 'guests'],
  clothes: ['product', 'size', 'budgetMinor', 'currency'],
  electronics: ['product', 'budgetMinor', 'currency'],
  declaration: ['arrivalDate', 'flightNumber', 'arrivalPort', 'travelOrigin', 'destinationAddress'],
  unknown: [],
};
export const QUESTIONS: Record<SlotKey | 'domain', string> = {
  domain: 'Are you looking for a flight, hotel, clothes, electronics, or a travel form?',
  origin: 'Where are you flying from?', destination: 'Which city are you going to?',
  departureDate: 'What departure date works for you?', returnDate: 'What return date works for you?',
  checkIn: 'What is your check-in date?', checkOut: 'What is your check-out date?',
  arrivalDate: 'What is your arrival date?', flightNumber: 'What is the flight number?',
  arrivalPort: 'Which airport will you arrive at?', travelOrigin: 'Which country are you travelling from?',
  destinationAddress: 'What destination address should the fake form use?',
  product: 'What item are you looking for?', size: 'What size do you need?', color: 'Which colour do you want?',
  budgetMinor: 'What is your budget?', currency: 'Which currency is your budget in?',
  travellers: 'How many people are flying?', guests: 'How many guests are staying?',
  quantity: 'How many do you need?', seat: 'Which seat do you want?',
};
export interface Money { minor: number; currency: string }
export interface Option {
  id: string; label: string; aliases: string[]; image: string; price: Money;
  details: Slots; reason: string;
}
export interface ActionPreview {
  id: string; revision: number; kind: 'submit' | 'pay';
  origin: string; merchant: string; optionId: string; summary: string;
  details: Slots; total: Money; lineItems: Array<{ label: string; minor: number }>;
}
export type Mismatch = SlotKey | 'total' | 'option' | 'origin' | 'lineItems';
export interface Receipt { references: Array<{ label: string; value: string }> }
export type HandoffReason = 'otp' | 'captcha' | 'payment' | 'password';
/** A trusted link issuer authenticates the owner and stores single-use digests. No issuer is shipped here. */
export interface TakeoverGrant {
  id: string; ownerId: string; taskId: string; browserSessionId: string; reason: HandoffReason;
  url: string; expiresAt: number; ownerAuthenticated: true; singleUse: true;
}
export interface BrowserPort {
  /** Read/fill only; cannot submit. Only sanitized structured fields are returned. */
  search(requirement: Requirement): Promise<Option[]>;
  preview(option: Option, requirement: Requirement): Promise<ActionPreview>;
  /** The future B2 adapter must recheck its own durable Tier-2 gate. */
  commit(preview: ActionPreview, approval: Approval): Promise<Receipt>;
  /** Read-only reconciliation after the owner completes payment in the private browser. */
  readReceipt(preview: ActionPreview): Promise<Receipt | null>;
}
export interface Approval {
  id: string; ownerId: string; taskId: string; fingerprint: string; expiresAt: number;
}
export type MessagePart =
  | { kind: 'text'; purpose: string; text: string }
  | { kind: 'image'; purpose: 'option'; image: string; caption: string; optionNumber: number };
export interface MessagePlan { parts: MessagePart[] }
export function isEnabled(env: Readonly<Record<string, string | undefined>> = {}): boolean {
  return env.TM8_BROWSE_CHAT === '1';
}
/** Runtime boundary for untrusted model output; unknown/secret fields are refused. */
export function validateUnderstanding(value: unknown): Understanding {
  if (!value || typeof value !== 'object') throw new Error('Invalid understanding');
  const v = value as Record<string, unknown>;
  if (!DOMAINS.includes(v.domain as Domain) || !v.slots || typeof v.slots !== 'object' || Array.isArray(v.slots) || !Array.isArray(v.conflicts)) throw new Error('Invalid understanding');
  if (Object.keys(v).some(k => !['domain', 'slots', 'conflicts', 'excludedProducts'].includes(k))) throw new Error('Unexpected understanding field');
  for (const [k, item] of Object.entries(v.slots)) {
    if (!SLOT_KEYS.includes(k as SlotKey) || !['string', 'number'].includes(typeof item) || (typeof item === 'number' && !Number.isFinite(item)) || String(item).length > 160) throw new Error('Invalid slot');
  }
  if (v.conflicts.some(k => !SLOT_KEYS.includes(k as SlotKey))) throw new Error('Invalid conflict');
  if (v.excludedProducts !== undefined && (!Array.isArray(v.excludedProducts) || v.excludedProducts.length > 20 || v.excludedProducts.some(p => typeof p !== 'string' || !p.trim() || p.length > 160))) throw new Error('Invalid excluded products');
  return { domain: v.domain as Domain, slots: { ...v.slots }, conflicts: [...v.conflicts], ...(v.excludedProducts ? { excludedProducts: [...v.excludedProducts as string[]] } : {}) } as Understanding;
}
