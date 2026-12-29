/**
 * WHAT THE CHAT SAYS WHEN SOMETHING WAS REFUSED OR FAILED.
 *
 * Each answer has three parts: what happened, why when tm8 knows, and what the
 * person can do now. The server's own sentence is never one of them. It is
 * written for the person who runs the server ("credentialSources.openai 'member'
 * is not allowed …"), it can hold a model's identifier, and it stays one press
 * away under "Details".
 *
 * DECIDED FROM CODES, NEVER FROM SENTENCES. `answers.test.ts` holds a row for each code.
 */
import { CollabError, type ChatCredentialSelection, type CommandErrorCode } from '@tm8/contract';
import { clockTime, dayStart, weekdayDate } from '../kit/time';
import type { ChatStopKind } from './types';

/** What a press on an answer does. The screen owns the doing. */
export type AnswerDoor =
  | 'add-login'
  | 'another-login'
  | 'another-model'
  | 'try-again'
  | 'new-chat';

export interface ChatAnswer {
  /** What happened. */
  title: string;
  /** Why, and what is safe. */
  why?: string;
  /** What helps, the best first. */
  doors: readonly AnswerDoor[];
  /** For the person who runs the server: its words, its code, the request to look for. */
  details?: string;
}

const DOOR_WORDS: Readonly<Record<AnswerDoor, string>> = {
  'add-login': 'Add a login',
  'another-login': 'Use another login',
  'another-model': 'Use another model',
  'try-again': 'Try again',
  'new-chat': 'Start a new chat',
};
export const doorWord = (door: AnswerDoor): string => DOOR_WORDS[door];

/** The server was never reached, or never answered: no status came back. */
export function neverAnswered(error: unknown): boolean {
  return error instanceof CollabError && error.code === 'upstream_unavailable' && error.details?.httpStatus === undefined
    && error.details?.sqlstate === undefined;
}

const offline = (): boolean => typeof navigator !== 'undefined' && navigator.onLine === false;

/** The server's words with the code and the request id, for the line under "Details". */
export function detailsOf(error: unknown): string {
  if (!(error instanceof CollabError)) return error instanceof Error ? error.message : String(error);
  const request = typeof error.details?.serverRequestId === 'string' ? ` · request ${error.details.serverRequestId}` : '';
  return `${error.message} (${error.code}${request})`;
}

/** Why a login of the space cannot be used: the server's `details.reason`, in words. */
const SPACE_LOGIN: Readonly<Record<string, string>> = {
  no_default: 'This space has no login that everybody uses.',
  not_found: 'That login is not one of this space.',
  revoked: 'That login was removed.',
  stale: 'That login stopped working. Sign it in again.',
  pending: 'The sign-in of that login is not finished.',
  unreadable: 'tm8 cannot read that login. Enter it again.',
  not_usable: 'That login is somebody else’s own.',
};

/**
 * The half of an answer that is the same for a change and for a message: what the
 * login, the space or the server had against it. Null when the code says nothing
 * a person could use.
 */
function reasonOf(error: unknown, account: string | null): Pick<ChatAnswer, 'why' | 'doors'> | null {
  if (!(error instanceof CollabError)) return null;
  const reason = typeof error.details?.reason === 'string' ? error.details.reason : null;
  switch (error.code as CommandErrorCode) {
    case 'conflict':
      // Every `conflict` of this operation is about the login the model would run on.
      return reason && SPACE_LOGIN[reason]
        ? { why: SPACE_LOGIN[reason]!, doors: ['another-login', 'add-login'] }
        : { why: `${account ?? 'This model'} has no login here.`, doors: ['add-login', 'another-model'] };
    case 'forbidden':
      return typeof error.details?.provider === 'string'
        ? { why: `This space does not allow that login for ${account ?? 'this model'}.`, doors: ['another-login', 'another-model'] }
        : { why: 'You may not change this chat.', doors: [] };
    case 'limit_exceeded':
    case 'rate_limited':
      return { why: 'Too many changes at once. Wait a moment.', doors: ['try-again'] };
    case 'unauthenticated':
      return { why: 'You are signed out.', doors: [] };
    default:
      return null;
  }
}

/** Why a chat's model cannot be changed at all. A fact, not a failure. */
export type ChangeLock =
  | { kind: 'server-too-old' }
  | { kind: 'still-starting' }
  | { kind: 'not-yours' };

/** The way on that is always there, also on a page that cannot open a new chat by itself. */
const IN_A_NEW_CHAT = 'A new chat can start on any model.';

/** The lock as the control says it. */
export function lockWords(lock: ChangeLock, startedBy: string | null, what: 'model' | 'login' = 'model'): string {
  const wayOn = what === 'model' ? ` ${IN_A_NEW_CHAT}` : '';
  switch (lock.kind) {
    case 'server-too-old': return `This server is too old to change a chat’s ${what}. It needs an update.${wayOn}`;
    case 'still-starting': return `This chat is still starting. The ${what} can be changed in a moment.`;
    case 'not-yours': return startedBy
      ? `Only ${startedBy} can change the ${what} here. ${startedBy} started this chat.${wayOn}`
      : `Only the person who started this chat can change its ${what}.${wayOn}`;
  }
}

/** The same lock when a press found it out: the control went back, and this says why. */
export function lockAnswer(lock: ChangeLock, stays: string, startedBy: string | null, error: unknown): ChatAnswer {
  const still = `This chat still uses ${stays}. ${IN_A_NEW_CHAT}`;
  const details = detailsOf(error);
  return lock.kind === 'not-yours'
    ? { title: startedBy ? `Only ${startedBy} can change the model here.` : 'Only the person who started this chat can change its model.', why: still, doors: ['new-chat'], details }
    : { title: 'This server is too old to change a chat’s model.', why: `It needs an update. ${still}`, doors: ['new-chat'], details };
}

export interface ChangeContext {
  /** What was asked for: a model, an effort, a login. */
  what: 'model' | 'effort' | 'login';
  /** The name of the model the chat stays on. */
  stays: string;
  /** The name of the model that was asked for. */
  asked: string;
  /** The account the login is for, by the name people know it by ("Claude"); null when tm8 does not know. */
  account: string | null;
  /** tm8 asked again how the chat stands and was not answered: which model is stored is not known. */
  unsure?: boolean;
}

const NOT_CHANGED: Readonly<Record<ChangeContext['what'], string>> = {
  model: 'The model did not change.',
  effort: 'The effort did not change.',
  login: 'The login did not change.',
};

/**
 * A change of the model, the effort or the login that did not happen. Which model
 * is still in use is always said: the control went back to it by itself.
 *
 * `not_found` is not decided here. It stands for three different things (the
 * chat is gone, it is somebody else's, this server has no such operation), and the
 * screen asks the server which before it says anything (`useChatChanges`).
 */
export function changeAnswer(error: unknown, { what, stays, asked, account, unsure = false }: ChangeContext): ChatAnswer {
  const title = NOT_CHANGED[what];
  const still = what === 'model' ? ` This chat still uses ${stays}.` : '';
  const details = detailsOf(error);
  if (unsure) {
    return {
      title: `The new ${what} is not confirmed.`,
      why: `${offline() ? 'There is no connection.' : 'tm8 did not answer.'} It is not known which ${what} this chat has now.`,
      doors: ['try-again'],
      details,
    };
  }
  if (neverAnswered(error)) {
    return { title, why: `${offline() ? 'There is no connection.' : 'tm8 did not answer.'}${still}`, doors: ['try-again'], details };
  }
  const known = reasonOf(error, account);
  if (known) return { title, why: `${known.why}${still}`, doors: known.doors, details };
  if (error instanceof CollabError) {
    if (error.code === 'invalid_input') {
      return { title, why: `This server does not offer ${asked}.${still}`, doors: ['another-model'], details };
    }
    if (error.code === 'version_conflict') {
      // Never "somebody else": the server lets only the person who started a chat change it.
      return { title: 'This chat has just been changed somewhere else.', why: `In another window or on another device. Look at the ${what} and pick again.`, doors: what === 'login' ? ['another-login'] : ['another-model'], details };
    }
    if (error.code === 'upstream_unavailable') {
      return { title, why: `This server cannot do it right now.${still}`, doors: ['try-again'], details };
    }
  }
  return { title, why: `tm8 does not know why.${still}`, doors: ['try-again'], details };
}

/** Deleted while it was open. */
export function chatDeleted(error: unknown): ChatAnswer {
  return { title: 'This chat was deleted.', why: 'What you wrote is still in the box.', doors: ['new-chat'], details: detailsOf(error) };
}

/** A message that was not sent. It is back in the box. */
export function sendAnswer(error: unknown, account: string | null): ChatAnswer {
  const title = 'Your message was not sent.';
  const kept = ' It is still in the box.';
  const details = detailsOf(error);
  if (neverAnswered(error)) return { title, why: `${offline() ? 'There is no connection.' : 'tm8 did not answer.'}${kept}`, doors: ['try-again'], details };
  const known = reasonOf(error, account);
  if (known) return { title, why: `${known.why}${kept}`, doors: known.doors, details };
  return { title, why: `tm8 does not know why.${kept}`, doors: ['try-again'], details };
}

/** Stop did not reach the server: the answer goes on. */
export function stopAnswer(error: unknown): ChatAnswer {
  return { title: 'The answer could not be stopped.', why: 'It goes on.', doors: ['try-again'], details: detailsOf(error) };
}

/* ── an answer that stopped ───────────────────────────────────────────────── */

const MAY_HAVE = 'What it did until then may have taken effect.';

/** How the server ended a turn, by its code. Not here: the account and the login, which have their own fields. */
const TURN_ENDS: Readonly<Record<string, { title: string; why?: string }>> = {
  agent_silent: { title: 'The agent went silent and was stopped.', why: MAY_HAVE },
  runtime_lost: { title: 'The agent broke off.', why: MAY_HAVE },
  delivery_unknown: { title: 'tm8 lost the agent.', why: MAY_HAVE },
  lease_lost: { title: 'This answer was cut off.', why: MAY_HAVE },
  preparation_failed: { title: 'The agent could not start.' },
  phase_timeout: { title: 'The agent took too long to start.' },
  spawn_failed: { title: 'The agent could not start.' },
  provider_not_sent: { title: 'Your message did not reach the model.' },
  interrupted: { title: 'Stopped before the agent got your message.' },
};

/**
 * What an answer that stopped says for itself, in the conversation. Until the turn
 * was read again it names no cause: the live error part carries none, and a person
 * must never read two different causes one after the other.
 */
export function turnEnd(code: string | undefined): { title: string; why?: string } {
  return (code !== undefined && TURN_ENDS[code]) || { title: 'This answer stopped.' };
}

/** Until when, in the reader's own time zone: "18:30" today, else "Thu, Dec 31, 18:30", which never breaks in two lines. */
export function untilWords(endsAt: string, now: number = Date.now()): string {
  const clock = clockTime(endsAt);
  return dayStart(endsAt) === dayStart(now) ? clock : `${weekdayDate(endsAt)}, ${clock}`.replaceAll(' ', '\u00a0');
}

/** The cause the server put on the turn, in the conversation: what happened then. */
export function stopHistory(by: ChatStopKind, didSomething: boolean): { title: string; why?: string } {
  switch (by) {
    case 'provider_limit': return { title: 'Stopped. The account was used up.' };
    case 'login_failed': return { title: 'Stopped. The login no longer worked.' };
    // No "Send again" here: it reads like a button. The press stands under the message itself.
    case 'restart': return didSomething
      ? { title: 'A restart of tm8 cut this answer.', why: `${MAY_HAVE} Tell it to go on.` }
      : { title: 'A restart of tm8 cut this answer before it began.' };
  }
}

/** Whose login a chat runs on, where its setting says so. Automatic picks one by itself, and tm8 does not say which. */
export function whoseLogin(selection: ChatCredentialSelection, mine: boolean): string | null {
  if (selection.credentialId) return null;
  return selection.source === 'member' ? (mine ? 'Your' : null) : selection.source === 'space' ? 'This space’s' : selection.source === 'node' ? 'This server’s' : null;
}

/** The same above the box: what holds now, and what helps. */
export function accountAnswer(
  stop: { by: 'provider_limit' | 'login_failed'; endsAt: string | null },
  { account, whose = null, back, now }: { account: string | null; whose?: string | null; back: boolean; now?: number },
): { title: string; why: string } {
  const message = back ? 'Your message is back in the box. ' : '';
  const of = account ? `${account} ` : '';
  if (stop.by === 'login_failed') {
    return { title: whose ? `${whose} ${of}login no longer works.` : `The ${of}login of this chat no longer works.`, why: `${message}Sign it in again, or use another login or model.` };
  }
  return stop.endsAt
    ? { title: `${whose ?? 'This'} ${of}account is used up until ${untilWords(stop.endsAt, now)}.`, why: `${message}Use another login or another model, or wait until then.` }
    : { title: `${whose ?? 'This'} ${of}account is used up.`, why: `${message}${account ?? 'Its provider'} did not say until when. Use another login or another model, or try again later.` };
}
