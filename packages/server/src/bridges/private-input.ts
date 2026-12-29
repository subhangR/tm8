/**
 * Chat is never a private capture channel: an agent's outbound ask for a private value becomes the
 * notice, and a private value in a reply is hidden. Inbound messages are not refused here (only the
 * vault paste guard redacts them): the old blanket check dropped ordinary reports.
 */
import type { ServerFrame } from '@tm8/contract';
import { hidePrivateValues, requestsPrivateChatInput, PRIVATE_INPUT_NOTICE } from '@tm8/contract';
export { hidePrivateValues, privateChatValue, requestsPrivateChatInput, PRIVATE_INPUT_NOTICE, PRIVATE_INPUT_HIDDEN } from '@tm8/contract';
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
