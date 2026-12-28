/**
 * WHAT A STOPPED ANSWER MEANS FOR THE CONVERSATION, as functions over its turns.
 *
 * The cause comes from the three fields the server puts on a stored turn
 * (`stoppedBy`, `stoppedSaid`, `limitEndsAt`).
 * Nothing here reads a cause out of a sentence. The provider's own sentence is
 * only recognised where the server names it, so that it is not printed as if the
 * agent had said it.
 */
import type { EntityId } from '@tm8/contract';
import { projectTurnParts, type ProjectedTurnPart } from './turn-model';
import type { ChatTurn } from './types';

/** A message of the chat's own agent, as opposed to one that came from another chat or agent. */
const isAnswer = (turn: ChatTurn) => turn.role === 'assistant' && turn.sourceEntityId == null;

/** The turn is over and did not end well: its last `done` says so, or an older server left only the error. */
export function endedBadly(turn: ChatTurn): boolean {
  if (turn.stoppedBy) return true;
  if (turn.turnInFlight) return false;
  for (let at = turn.parts.length - 1; at >= 0; at -= 1) {
    const part = turn.parts[at]!;
    if (part.kind === 'done' && part.reason !== undefined) return part.reason === 'error';
    if (part.kind === 'error') return true;
  }
  return false;
}

/** Somebody stopped this answer (■, or Esc). The server keeps that, not who it was. */
export function wasStopped(turn: ChatTurn): boolean {
  const end = turn.turnInFlight || turn.stoppedBy ? undefined : [...turn.parts].reverse().find((part) => part.kind === 'done');
  return end?.kind === 'done' && end.reason === 'interrupted';
}

/** The provider's own sentence, printed where the agent speaks. */
export function isProviderSentence(turn: ChatTurn, part: Pick<ProjectedTurnPart, 'kind'> & { text?: string }): boolean {
  return turn.stoppedSaid !== undefined && part.kind === 'text' && part.text?.trim() === turn.stoppedSaid.trim();
}

/** Something the agent did or said before it stopped. */
export function didSomething(turn: ChatTurn): boolean {
  const parts = projectTurnParts(turn.parts).filter((part) =>
    part.kind !== 'error' && part.kind !== 'usage' && part.kind !== 'thinking' && !isProviderSentence(turn, part));
  if (parts.length > 0) return true;
  // A turn without parts has only its body, and for a stopped one that is the failure's own text.
  return false;
}

/** Stopped before anything was done: the message it was for is not answered. */
export const leftUnanswered = (turn: ChatTurn): boolean => endedBadly(turn) && !didSomething(turn);

/**
 * Which answer belongs to which message. The server queues a turn for a message that
 * lands in the chat and works them off in order. Nothing on the wire links the two,
 * so they are matched from the newest answer back: that stays right when the oldest
 * messages are not loaded, and when a message never got a turn of its own.
 */
export function answersByMessage(turns: readonly ChatTurn[]): ReadonlyMap<EntityId, ChatTurn> {
  const answers: ChatTurn[] = [];
  const pairs = new Map<EntityId, ChatTurn>();
  for (let at = turns.length - 1; at >= 0; at -= 1) {
    const turn = turns[at]!;
    if (isAnswer(turn)) answers.push(turn);
    else {
      const answer = answers.shift();
      if (answer) pairs.set(turn.messageId, answer);
    }
  }
  return pairs;
}

/**
 * The messages nobody answered, and the newest of them that is still the last thing
 * said. `stopped`: this chat works on nothing, so a message without an answer gets none.
 */
export function unansweredMessages(turns: readonly ChatTurn[], stopped = false): { all: ReadonlySet<EntityId>; latest: EntityId | null } {
  const all = new Set<EntityId>();
  for (const [message, answer] of answersByMessage(turns)) if (leftUnanswered(answer)) all.add(message);
  const last = [...turns].reverse().find((turn) => !isAnswer(turn));
  if (stopped && last && last === turns.at(-1)) all.add(last.messageId);
  return { all, latest: last && all.has(last.messageId) ? last.messageId : null };
}

export interface AccountStop {
  /** The turn that stopped. */
  messageId: EntityId;
  by: 'provider_limit' | 'login_failed';
  /** The provider's words. */
  said: string | null;
  /** When the limit ends, when the provider said so. */
  endsAt: string | null;
}

/**
 * What stands above the box: the newest answer stopped on the account or the login,
 * and that still holds. It is gone when a later answer went well or the limit is
 * over. A changed model or login ends it too; that is the screen's to know.
 */
export function accountStop(turns: readonly ChatTurn[], now: number): AccountStop | null {
  const last = [...turns].reverse().find((turn) => isAnswer(turn) && !turn.turnInFlight);
  // A restart is over as soon as it is told: it holds nothing back above the box.
  if (!last?.stoppedBy || last.stoppedBy === 'restart') return null;
  const endsAt = last.limitEndsAt ?? null;
  if (last.stoppedBy === 'provider_limit' && endsAt !== null && Date.parse(endsAt) <= now) return null;
  return { messageId: last.messageId, by: last.stoppedBy, said: last.stoppedSaid ?? null, endsAt };
}

/* ── what a person did about it, kept in this browser ─────────────────────── */

const SEEN_KEY = 'tm8.chat.stops';
const SEEN_MAX = 60;

/** `done`: the model or the login was changed. `waiting`: the person said they will wait. `open`: they want the choices back. */
export type StopHandling = 'done' | 'waiting' | 'open';

export function readStopHandling(): Readonly<Record<string, StopHandling>> {
  try {
    const stored: unknown = JSON.parse(globalThis.localStorage?.getItem(SEEN_KEY) ?? 'null');
    if (!stored || typeof stored !== 'object') return {};
    return Object.fromEntries(Object.entries(stored).filter((entry): entry is [string, StopHandling] => entry[1] === 'done' || entry[1] === 'waiting' || entry[1] === 'open'));
  } catch {
    return {};
  }
}

export function writeStopHandling(next: Readonly<Record<string, StopHandling>>): void {
  try {
    globalThis.localStorage?.setItem(SEEN_KEY, JSON.stringify(Object.fromEntries(Object.entries(next).slice(-SEEN_MAX))));
  } catch {
    /* Refused storage: it holds for this page only. */
  }
}
