/** Chat is never a private capture channel. Detection of unsolicited pastes is best effort. */
import type { InboundFrame, ServerFrame } from '@tm8/contract';
import { privateChatValue, requestsPrivateChatInput, PRIVATE_INPUT_NOTICE, PRIVATE_INPUT_HIDDEN } from '@tm8/contract';
export { privateChatValue, requestsPrivateChatInput, PRIVATE_INPUT_NOTICE, PRIVATE_INPUT_HIDDEN } from '@tm8/contract';
const FIELD = /\b(?:passport|national\s+id|id\s*(?:number|details)|aadhaar|aadhar|pan\s*(?:number|card)|card\s*(?:number|details)|cvv|cvc|otp|verification\s*code|password)\b/i;
export function guardPrivateInbound(frame: InboundFrame): { frame: InboundFrame; hidden: boolean } {
  if (!frame.sender || frame.sender.bot === true) return { frame, hidden: false };
  const media = frame.media ?? [];
  const hidden = privateChatValue(typeof frame.body === 'string' ? frame.body : '')
    || media.some(m => privateChatValue(m.caption ?? '') || FIELD.test(m.fileName ?? '') || FIELD.test(m.caption ?? ''));
  if (!hidden) return { frame, hidden: false };
  // No original body, media handle, filename or caption reaches storage, OCR, transcript or tools.
  return { frame: { ...frame, body: PRIVATE_INPUT_HIDDEN, media: [], kind: 'text' }, hidden: true };
}
export function guardPrivateOutbound(frame: ServerFrame): ServerFrame {
  if (frame.type !== 'send') return frame;
  const outgoing = [frame.text ?? '', frame.media?.caption ?? '', frame.poll?.name ?? '', ...(frame.poll?.values ?? [])].join('\n');
  if (!requestsPrivateChatInput(outgoing) && !privateChatValue(outgoing)) return frame;
  // Replace the whole send (including attachments/poll), never send a sensitive prompt or echo.
  const { text: _text, media: _media, poll: _poll, ...envelope } = frame;
  return { ...envelope, text: PRIVATE_INPUT_NOTICE };
}
