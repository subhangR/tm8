/** Shared private-chat policy. Pure; no value is retained or logged. */
export const PRIVATE_INPUT_NOTICE = 'Do not send passport, ID, card details, passwords or verification codes here. This step needs a secure private no-save link before it can continue.';
export const PRIVATE_INPUT_HIDDEN = '🔒 private details refused in chat (hidden, not used)';
const FIELD = /\b(?:passport(?:\s*(?:number|no\.?|details))?|(?:national\s+)?id\s*(?:number|no\.?|details)|aadhaar|aadhar|pan\s*(?:number|card)|card\s*(?:number|details)|cvv|cvc|otp|one[- ]time\s*(?:code|password)|verification\s*code|password)\b/i;
const VALUE = /\b(?:passport(?:\s*(?:number|no\.?))?|(?:national\s+)?id\s*(?:number|no\.?)|aadhaar|aadhar|pan|card(?:\s*number)?|cvv|cvc|otp|verification\s*code|password)\s*(?:is|:|=|-)\s*\S+/i;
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
  return VALUE.test(text) || (/^\s*\d(?:[ -]?\d){3,9}\s*$/.test(text) && !dashDate(text))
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
export function requestsPrivateChatInput(text: string): boolean {
  if (!FIELD.test(text)) return false;
  // Safety instructions are allowed. A later positive request in the same message is still blocked.
  const positive = text.replace(/(?:do not|don't|never|must not)\s+(?:send|share|type|paste|provide|enter|reply with|tell|give|collect|request|accept)\b[^.!?]*(?:[.!?]|$)/gi, '');
  return FIELD.test(positive) && (/\b(?:send|share|type|paste|provide|enter|reply with|tell me|give me|what is|what's|need (?:your|the)|submit)\b/i.test(positive)
    || /^\s*(?:passport(?:\s*(?:number|details))?|id\s*(?:number|details)|otp|cvv|card\s*(?:number|details))\s*[?:]/i.test(positive));
}
