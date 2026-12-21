/** Shared private-chat policy. Pure; no value is retained or logged. */
export const PRIVATE_INPUT_NOTICE = 'Do not send passport, ID, card details, passwords or verification codes here. This step needs a secure private no-save link before it can continue.';
export const PRIVATE_INPUT_HIDDEN = '🔒 private details refused in chat (hidden, not used)';
// A value handed over, not a document named: "the Card is for foreign passport holders" mentions
// the field, "passport: Z7654321" discloses it. An identifier that was handed over carries a
// digit, so require one. A code or password can be any word, so those keep the any-token rule.
const ID_VALUE = /\b(?:passport(?:\s*(?:number|no\.?))?|(?:national\s+)?id\s*(?:number|no\.?)|aadhaar|aadhar|pan|card(?:\s*number)?)\s*(?:is|:|=|-)\s*(?=\S*\d)\S+/i;
const CODE_VALUE = /\b(?:cvv|cvc|otp|verification\s*code|passwords?|passcodes?)\s*(?:is|:|=|-)\s*\S+/i;
/**
 * A calendar date written with dashes (2027-01-20, 20-01-2027) has the digit shape of a one-time
 * code but is ordinary booking data: travel, check-in and show dates. Only a VALID date counts
 * (year 1900-2100, month 1-12, day 1-31); bare digit runs ("20270120", "654321") stay private.
 */
function dashDate(text: string): boolean {
  const m = /^\s*(?:(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})-(\d{1,2})-(\d{4}))\s*$/.exec(text);
  if (!m) return false;
  const [year, month, day] = m[1] ? [m[1], m[2], m[3]] : [m[6], m[5], m[4]];
  const y = Number(year), mo = Number(month), d = Number(day);
  return y >= 1900 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31;
}
export function privateChatValue(text: string): boolean {
  return ID_VALUE.test(text) || CODE_VALUE.test(text) || (/^\s*\d(?:[ -]?\d){3,9}\s*$/.test(text) && !dashDate(text))
    || /\b(?:\d[ -]?){13,19}\b/.test(text)
    || /^\s*[a-z]\d{7}\s*$/i.test(text) || /^\s*[a-z]{5}\d{4}[a-z]\s*$/i.test(text);
}
/**
 * A value that is private by its OWN shape, with no field label to go on: a labelled secret
 * ("OTP: 482913", "password=x") or a passport/PAN-shaped id. Unlike {@link privateChatValue} a bare
 * digit run is NOT private here: in a URL query or an ordinary form field it is a city id, a ZIP
 * code, a phone number or a year (Agoda `city=2994` was refused as an OTP, 2026-12-16). Whether a
 * bare number is a code is decided by the field or key it goes into, by the caller.
 */
const LABELLED_CODE = /\b(?:passport(?:\s*(?:number|no\.?))?|(?:national\s+)?id\s*(?:number|no\.?)|aadhaar|aadhar|pan|card(?:\s*number)?|cvv|cvc|otp|verification\s*code|password)\s*(?:is|:|=)\s*\S*\d/i;
const LABELLED_PASSWORD = /\b(?:password|passcode)\s*[:=]\s*\S+/i;
export function privateValueShape(text: string): boolean {
  // Stricter than VALUE: "Debit Card- Buy 1 Get 1" (PVR offer) and "Password is required" are page
  // prose, not secrets. A labelled code needs is/:/= and a digit in the value; a password needs :/=.
  return LABELLED_CODE.test(text) || LABELLED_PASSWORD.test(text) || /^\s*[a-z]\d{7}\s*$/i.test(text) || /^\s*[a-z]{5}\d{4}[a-z]\s*$/i.test(text);
}

// The private thing is the VALUE, not the word. "Full name (as on passport)" names a document
// to copy a public detail from; "your passport number" names the secret itself. Only the second
// is a private-chat request, so every document term here carries its value qualifier.
const PRIVATE_VALUE_FIELD = [
  'passport\\s*(?:number|no\\.?|num|details|data|scan|copy|photo|image|page)',
  '(?:national\\s+)?id\\s*(?:number|no\\.?|details|card\\s*number)',
  'aadhaar(?:\\s*(?:number|no\\.?))?', 'aadhar(?:\\s*(?:number|no\\.?))?',
  'pan\\s*(?:number|no\\.?|card|details)',
  '(?:credit\\s*|debit\\s*)?card\\s*(?:number|no\\.?|details|data)',
  'cvv', 'cvc', 'otp', 'one[-\\s]?time\\s*(?:code|password|passcode)', 'verification\\s*code',
  'passwords?', 'passcodes?', 'pin\\s*(?:number|code)',
  '(?:scan|copy|photo|picture|image|pdf)\\s+of\\s+(?:your\\s+|the\\s+|their\\s+|his\\s+|her\\s+)?(?:passport|national\\s+id|id\\s*card|aadhaar|aadhar|pan\\s*card|card)',
].join('|');
const PRIVATE_FIELD = new RegExp(`\\b(?:${PRIVATE_VALUE_FIELD})\\b`, 'i');
// A clause that is nothing but the field is itself the ask: "Card details:", "- Passport number".
const FIELD_LABEL = new RegExp(`^\\s*(?:[-*•–—]\\s*|\\d+[.)]\\s*)?(?:your\\s+|the\\s+|their\\s+)?(?:${PRIVATE_VALUE_FIELD})\\s*[:?.]?\\s*$`, 'i');
const ASK = /\b(?:send|share|type|paste|provide|enter|reply with|tell me|give me|what is|what[’']?s|need (?:your|the)|submit|upload|attach|forward|fill in)\b/i;
// A negated ask is a safety note, and it disclaims the rest of its own clause.
const SAFETY = /\b(?:do\s+not|don[’'`]?t|dont|never|must\s+not|cannot|can[’']?t|won[’']?t|no\s+need\s+to|avoid|refrain\s+from)\s+(?:send|share|type|paste|provide|enter|reply|tell|give|collect|request|accept|upload|attach|forward|post|write|put)\b.*$/i;
// "Enter the code in the app" tells the person where to type it, which is the safe place. Only an
// ask that keeps the value in this chat is a chat ask.
const ELSEWHERE = /\b(?:in|into|on|at|via|through)\s+(?:the\s+|your\s+|their\s+|our\s+)?(?:\w+\s+)?(?:app|application|phone|device|website|site|page|form|browser|portal|screen|link|bank|whatsapp)\b/i;
const IN_CHAT = /\b(?:here|in\s+(?:this|the)\s+chat|to\s+me|below|in\s+(?:a\s+)?(?:reply|message))\b/i;
const LIST_ITEM = /^\s*(?:[-*•–—]|\(?\d+[.)]|[a-z][.)])\s+/i;
/** Sentences, list items and lines — a request only reaches a field in its own clause. */
function clauses(text: string): string[] {
  return text.split(/\r?\n+|(?<=[.!?;])\s+/).map(s => s.trim()).filter(Boolean);
}
export function requestsPrivateChatInput(text: string): boolean {
  if (!PRIVATE_FIELD.test(text)) return false;
  let listing = false; // a trailing-colon ask ("please send:") carries into the list items under it
  for (const clause of clauses(text)) {
    const positive = clause.replace(SAFETY, ' ');
    const asks = ASK.test(positive) && !(ELSEWHERE.test(positive) && !IN_CHAT.test(positive));
    const item = LIST_ITEM.test(clause);
    if (!item) listing = asks && /:\s*$/.test(clause);
    if (!PRIVATE_FIELD.test(positive)) continue;
    if (asks || (item && listing) || FIELD_LABEL.test(positive)) return true;
  }
  return false;
}

const SHOWN_CODE = /(\b(?:passport(?:\s*(?:number|no\.?))?|(?:national\s+)?id\s*(?:number|no\.?)|aadhaar|aadhar|pan|card(?:\s*number)?|cvv|cvc|otp|verification\s*code|pin)\s*(?:is|:|=)\s*)(\S*\d[^\s,;.]*)/gi;
const SHOWN_PASSWORD = /(\b(?:password|passcode)\s*[:=]\s*)([^\s,;]+)/gi;
const LONG_NUMBER = /\b\d(?:[ -]?\d){12,18}\b/g;
function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}
/**
 * An agent reply with a private value in it: the value is hidden and the rest is still sent. Only
 * values count, never words: a labelled code or password, or a number that passes the card check.
 * Ids, timestamps, phone numbers and prose about codes ("the code is sent to your phone") pass.
 */
export function hidePrivateValues(text: string): string {
  return text.replace(SHOWN_CODE, '$1[hidden]').replace(SHOWN_PASSWORD, '$1[hidden]')
    .replace(LONG_NUMBER, run => luhn(run.replace(/\D/g, '')) ? '[hidden]' : run);
}
