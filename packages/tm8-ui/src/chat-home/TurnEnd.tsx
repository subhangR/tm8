/**
 * AN ANSWER THAT STOPPED, in the conversation: what happened then, and no more.
 *
 * What holds now, and what helps, stands above the box (`ChatNotice`). Here is the
 * history: one line, with the words of the server or the provider one press away.
 *
 * Until the turn was read again nobody knows the cause: the live error part carries
 * none, so the line says only that it stopped. When that read fails, the line says
 * so and offers to read once more; it never guesses.
 */
import { stopHistory, turnEnd } from './answers';
import { Details } from './ChatNotice';
import { didSomething, endedBadly, wasStopped } from './stops';
import type { ChatTurn } from './types';
import { CHAT_WORDS } from './words';

export function TurnEnd({ turn, stopped = false, readAgain }: {
  turn: ChatTurn;
  /** The reader stopped it just now; the stored turn says so a moment later. */
  stopped?: boolean | undefined;
  /** The cause could not be read: the press that asks once more. */
  readAgain?: (() => void) | undefined;
}) {
  if (stopped || wasStopped(turn)) {
    return <div className="tch-end" role="status" data-testid="chat-turn-end"><p className="tch-end__title">{CHAT_WORDS.stoppedEarly}</p></div>;
  }
  if (!endedBadly(turn)) return null;
  const failure = [...turn.parts].reverse().find((part) => part.kind === 'error');
  const error = failure?.kind === 'error' ? failure : null;
  const { title, why } = turn.stoppedBy ? stopHistory(turn.stoppedBy, didSomething(turn)) : turnEnd(error?.code);
  const said = turn.stoppedSaid ?? error?.message;
  return (
    <div className="tch-end" role="status" data-testid="chat-turn-end">
      <p className="tch-end__title">{title}</p>
      {why ? <p>{why}</p> : null}
      {readAgain ? (
        <p>
          {CHAT_WORDS.causeUnread}{' '}
          <button type="button" className="tch-textbtn" onClick={readAgain}>{CHAT_WORDS.tryAgain}</button>
        </p>
      ) : null}
      {said ? <Details>{said}</Details> : null}
    </div>
  );
}
