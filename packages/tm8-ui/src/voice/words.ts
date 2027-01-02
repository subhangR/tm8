/** What is said about a call, in words. */
import type { Call } from './call';

export const WHY: Readonly<Record<NonNullable<Call['problem']>, string>> = {
  failed: 'The voice server did not answer. Try again in a moment.',
  blocked: 'This network lets no sound through. Try another one, such as the one of your phone.',
  unset: 'Voice is not switched on on this server.',
  gone: 'This room is not there any more, or you are not in its Space.',
  out: 'You were taken out of the room, or it was deleted.',
  elsewhere: 'You came into the room on another device, so you are out of it here.',
};

/** One line about how it stands. Null: nothing to say. */
export function standing(call: Call): string | null {
  if (call.phase === 'joining') return 'Connecting.';
  if (call.phase === 'again') return 'The connection broke. Trying again.';
  if (call.lent) return 'You are dictating. The room does not hear you.';
  if (call.mic === 'asking') return 'Your browser asks for the microphone.';
  if (call.mic === 'denied') return 'The browser does not give tm8 the microphone. You can listen.';
  if (call.mic === 'none') return 'No microphone was found, or something else has it. You can listen.';
  if (call.deaf) return 'You hear nobody, and nobody hears you.';
  return null;
}
