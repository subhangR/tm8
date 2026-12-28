/**
 * WORDS THAT WERE SENT BEFORE THERE WAS A CHAT. The box on Home takes the first
 * message of a new chat, and the chat's own screen sends it, with the teammate,
 * the model and the mode a new chat starts with. They wait here between the two,
 * under the place the chat opens in, and are taken once: a screen that mounts
 * again there starts empty and sends nothing twice.
 */
const waiting = new Map<string, string>();

export function giveFirstWords(place: string, words: string): void {
  waiting.set(place, words);
}

export function takeFirstWords(place: string): string | null {
  const words = waiting.get(place) ?? null;
  waiting.delete(place);
  return words;
}

/** The place of the phone's chat screen. A desktop tab goes by its id. */
export const PHONE_CHAT = 'phone';
