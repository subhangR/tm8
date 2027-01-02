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
  if (call.mic === 'denied') return 'The browser does not give tm8 the microphone, so nobody hears you. Allow it beside the address of this page, then press the microphone.';
  if (call.mic === 'none') return 'No microphone was found, or another program has it, so nobody hears you. Close that program or choose another microphone, then press the microphone.';
  if (call.silent && !call.muted && !call.deaf) return 'No sound comes from your microphone, so nobody hears you. If you are speaking, choose another one here, or turn it on in the settings of your computer.';
  if (call.way === 'none' && !call.muted && !call.deaf) return 'Your sound does not get out of this network, so nobody hears you. Try another one, such as the one of your phone.';
  if (call.way === 'weak') return 'Your connection is weak, so voices may break off.';
  if (call.deaf) return 'You hear nobody, and nobody hears you.';
  return null;
}

/** What a person who thinks they are heard has to know, also while the card is closed. Null: they are heard, or they chose not to be. */
export function unheard(call: Call): string | null {
  if (call.phase !== 'on' || call.muted || call.deaf || call.lent) return null;
  return call.mic === 'asking' ? 'Allow the microphone' : call.mic !== 'on' || call.silent || call.way === 'none' ? 'Nobody hears you' : null;
}
