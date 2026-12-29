/** Chat is never a private capture channel. Detection of unsolicited pastes is best effort. */
import type { InboundFrame, ServerFrame } from '@tm8/contract';
import { hidePrivateValues, privateChatValue, privateValueShape, requestsPrivateChatInput, PRIVATE_INPUT_NOTICE, PRIVATE_INPUT_HIDDEN } from '@tm8/contract';
export { hidePrivateValues, privateChatValue, requestsPrivateChatInput, PRIVATE_INPUT_NOTICE, PRIVATE_INPUT_HIDDEN } from '@tm8/contract';
const FIELD = /\b(?:passport|national\s+id|id\s*(?:number|details)|aadhaar|aadhar|pan\s*(?:number|card)|card\s*(?:number|details)|cvv|cvc|otp|verification\s*code|password)\b/i;
/** The id WhatsApp puts in the text for a tagged person ("@258420431134809") has the length of a card number. Only the
 * ids the provider itself lists as tags are taken out: "@" before any other number changes nothing. */
function withoutTags(text: string, tags: readonly string[]): string {
  if (tags.length === 0) return text;
  return text.replace(/@(\d+)(?!\d)/g, (tag, id: string) => tags.includes(id) ? ' ' : tag);
}
/** A link carries long numbers of its own (a post, a product), which are no card numbers. In a link only a labelled value
 * counts ("?card=...", "?otp=..."); the words around it are read as always. */
const LINK = /\bhttps?:\/\/\S+/gi;
function privateInboundText(text: string, tags: readonly string[]): boolean {
  const said = withoutTags(text, tags);
  return privateChatValue(said.replace(LINK, ' link ')) || (said.match(LINK) ?? []).some(link => privateValueShape(link));
}
export function guardPrivateInbound(frame: InboundFrame): { frame: InboundFrame; hidden: boolean } {
  if (!frame.sender || frame.sender.bot === true) return { frame, hidden: false };
  const media = frame.media ?? [];
  const tags = (frame.mentions ?? []).filter(m => typeof m === 'string').map(m => m.split(/[@:]/)[0]!).filter(id => /^\d+$/.test(id));
  const hidden = privateInboundText(typeof frame.body === 'string' ? frame.body : '', tags)
    || media.some(m => privateInboundText(m.caption ?? '', tags) || FIELD.test(m.fileName ?? '') || FIELD.test(m.caption ?? ''));
  if (!hidden) return { frame, hidden: false };
  // No original body, media handle, filename or caption reaches storage, OCR, transcript or tools.
  return { frame: { ...frame, body: PRIVATE_INPUT_HIDDEN, media: [], kind: 'text' }, hidden: true };
}
export function guardPrivateOutbound(frame: ServerFrame): ServerFrame {
  if (frame.type !== 'send') return frame;
  const outgoing = [frame.text ?? '', frame.media?.caption ?? '', frame.poll?.name ?? '', ...(frame.poll?.values ?? [])].join('\n');
  if (requestsPrivateChatInput(outgoing)) {
    // An ask for a private value in chat: the whole send (attachments and poll too) becomes the notice.
    const { text: _text, media: _media, poll: _poll, ...envelope } = frame;
    return { ...envelope, text: PRIVATE_INPUT_NOTICE };
  }
  // Anything else is delivered. `privateChatValue` is the INBOUND rule: on a whole reply its digit runs
  // and "password is ..." matched ordinary answers and replaced them with the notice. Here only an actual
  // value is hidden, in place.
  const text = frame.text === undefined ? undefined : hidePrivateValues(frame.text);
  const caption = frame.media?.caption === undefined ? undefined : hidePrivateValues(frame.media.caption);
  const poll = frame.poll && { ...frame.poll, name: hidePrivateValues(frame.poll.name), values: frame.poll.values.map(hidePrivateValues) };
  if (text === frame.text && caption === frame.media?.caption && JSON.stringify(poll) === JSON.stringify(frame.poll)) return frame;
  return { ...frame, ...(text === undefined ? {} : { text }), ...(frame.media ? { media: { ...frame.media, ...(caption === undefined ? {} : { caption }) } } : {}), ...(poll ? { poll } : {}) };
}
