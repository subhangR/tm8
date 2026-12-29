/**
 * A START THAT ANOTHER SCREEN ASKS FOR: "go on with another model" on agents whose account is used up. The screen that asks
 * opens the start screen by its address, which carries no words, so what it wants stands here for that one moment. The start
 * screen takes it when it opens, once. Nobody took it in ten seconds: then it is not for whoever opens a start screen later.
 */
export interface GoesOn { id: string; name: string; taskId: string | null; teamMemberId: string | null }
export interface StartRequest {
  /** The agents whose work goes on. Each gets a new one, on the same task and with the same teammate, and ends itself. */
  from: readonly GoesOn[];
  /** The choice the person came for. */
  open: 'model' | 'login';
}

const FRESH_MS = 10_000;
let asked: { request: StartRequest; at: number } | null = null;
export const askToStart = (request: StartRequest): void => { asked = { request, at: Date.now() }; };
export function takeStartRequest(): StartRequest | null {
  const kept = asked;
  asked = null;
  return kept && Date.now() - kept.at < FRESH_MS ? kept.request : null;
}
