/** Shared private-chat policy. Pure; no value is retained or logged. */
export const PRIVATE_INPUT_NOTICE = 'Do not send passport, ID, card details, passwords or verification codes here. This step needs a secure private no-save link before it can continue.';
export const PRIVATE_INPUT_HIDDEN = '🔒 private details refused in chat (hidden, not used)';
// A value handed over, not a document named: "the Card is for foreign passport holders" mentions
// the field, "passport: Z7654321" discloses it. An identifier that was handed over carries a
// digit, so require one. A code or password can be any word, so those keep the any-token rule.
const ID_VALUE = /\b(?:passport(?:\s*(?:number|no\.?))?|(?:national\s+)?id\s*(?:number|no\.?)|aadhaar|aadhar|pan|card(?:\s*number)?)\s*(?:is|:|=|-)\s*(?=\S*\d)\S+/i;
const CODE_VALUE = /\b(?:cvv|cvc|otp|verification\s*code|passwords?|passcodes?)\s*(?:is|:|=|-)\s*\S+/i;
export function privateChatValue(text: string): boolean {
  return ID_VALUE.test(text) || CODE_VALUE.test(text) || /^\s*\d(?:[ -]?\d){3,9}\s*$/.test(text)
    || /\b(?:\d[ -]?){13,19}\b/.test(text)
    || /^\s*[a-z]\d{7}\s*$/i.test(text) || /^\s*[a-z]{5}\d{4}[a-z]\s*$/i.test(text);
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
    const asks = ASK.test(positive);
    const item = LIST_ITEM.test(clause);
    if (!item) listing = asks && /:\s*$/.test(clause);
    if (!PRIVATE_FIELD.test(positive)) continue;
    if (asks || (item && listing) || FIELD_LABEL.test(positive)) return true;
  }
  return false;
}
