/** Shared private-chat policy. Pure; no value is retained or logged. */
export const PRIVATE_INPUT_NOTICE = 'Do not send passport, ID, card details, passwords or verification codes here. This step needs a secure private no-save link before it can continue.';
export const PRIVATE_INPUT_HIDDEN = '🔒 private details refused in chat (hidden, not used)';
const FIELD = /\b(?:passport(?:\s*(?:number|no\.?|details))?|(?:national\s+)?id\s*(?:number|no\.?|details)|aadhaar|aadhar|pan\s*(?:number|card)|card\s*(?:number|details)|cvv|cvc|otp|one[- ]time\s*(?:code|password)|verification\s*code|password)\b/i;
const VALUE = /\b(?:passport(?:\s*(?:number|no\.?))?|(?:national\s+)?id\s*(?:number|no\.?)|aadhaar|aadhar|pan|card(?:\s*number)?|cvv|cvc|otp|verification\s*code|password)\s*(?:is|:|=|-)\s*\S+/i;
export function privateChatValue(text: string): boolean {
  return VALUE.test(text) || /^\s*\d(?:[ -]?\d){3,9}\s*$/.test(text)
    || /\b(?:\d[ -]?){13,19}\b/.test(text)
    || /^\s*[a-z]\d{7}\s*$/i.test(text) || /^\s*[a-z]{5}\d{4}[a-z]\s*$/i.test(text);
}
export function requestsPrivateChatInput(text: string): boolean {
  if (!FIELD.test(text)) return false;
  // Safety instructions are allowed. A later positive request in the same message is still blocked.
  const positive = text.replace(/(?:do not|don't|never|must not)\s+(?:send|share|type|paste|provide|enter|reply with|tell|give|collect|request|accept)\b[^.!?]*(?:[.!?]|$)/gi, '');
  return FIELD.test(positive) && (/\b(?:send|share|type|paste|provide|enter|reply with|tell me|give me|what is|what's|need (?:your|the)|submit)\b/i.test(positive)
    || /^\s*(?:passport(?:\s*(?:number|details))?|id\s*(?:number|details)|otp|cvv|card\s*(?:number|details))\s*[?:]/i.test(positive));
}
