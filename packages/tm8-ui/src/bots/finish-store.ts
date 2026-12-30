/**
 * THE BOT FINISH: glossy toy or soft clay, each viewer's own choice on this device.
 * It changes how the bots are drawn and nothing about who they are, so it is not
 * space data and never leaves the browser.
 */
import { useSyncExternalStore } from 'react';

export type BotFinish = 'toy' | 'clay';
export const BOT_FINISHES: readonly { id: BotFinish; label: string; title: string }[] = [
  { id: 'toy', label: 'Glossy', title: 'Shiny plastic, brightest colours' },
  { id: 'clay', label: 'Soft clay', title: 'Matte, with no shine' },
];
export const BOT_FINISH_KEY = 'tm8ui.botFinish';

const listeners = new Set<() => void>();
let current: BotFinish | null = null;

function stored(): BotFinish {
  try {
    return localStorage.getItem(BOT_FINISH_KEY) === 'clay' ? 'clay' : 'toy';
  } catch {
    return 'toy';
  }
}
export const getBotFinish = (): BotFinish => (current ??= stored());

export function setBotFinish(finish: BotFinish): void {
  current = finish;
  try {
    localStorage.setItem(BOT_FINISH_KEY, finish);
  } catch {
    /* Storage is blocked: the choice still holds until the page reloads. */
  }
  for (const tell of listeners) tell();
}

/** Forget what was read, so a test starts from storage again. */
export function resetBotFinishForTest(): void {
  current = null;
}

export function subscribeBotFinish(tell: () => void): () => void {
  listeners.add(tell);
  return () => { listeners.delete(tell); };
}
export const useBotFinish = (): BotFinish => useSyncExternalStore(subscribeBotFinish, getBotFinish, getBotFinish);
