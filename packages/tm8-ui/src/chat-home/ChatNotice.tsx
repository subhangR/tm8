/**
 * ONE ANSWER ABOVE THE BOX: what happened, why, what to do now.
 *
 * Never two at once. What the person just did speaks first (a change or a message
 * that was refused); an account that is used up waits behind it. The box below
 * keeps its size and what is typed in it.
 */
import { useState, type ReactNode } from 'react';
import { Notice } from '../kit';
import { doorWord, type AnswerDoor, type ChatAnswer } from './answers';
import { CHAT_WORDS } from './words';
import './chat-notice.css';

/** What a press on each door does here. A door the host cannot open is left out. */
export type Doors = Partial<Record<AnswerDoor, () => void>>;

export function ChatNotice({ answer, doors, tone = 'trouble', dismiss, testId = 'tch-answer' }: {
  answer: ChatAnswer;
  doors: Doors;
  tone?: 'trouble' | 'wait' | 'note';
  dismiss: { label: string; run: () => void };
  testId?: string;
}) {
  return (
    <div className="tch-above">
      <Notice
        tone={tone}
        title={answer.title}
        actions={answer.doors.flatMap((door) => {
          const run = doors[door];
          return run ? [{ label: doorWord(door), run }] : [];
        })}
        dismiss={dismiss}
        testId={testId}
      >
        {answer.why ? <p>{answer.why}</p> : null}
        {answer.details ? <Details>{answer.details}</Details> : null}
      </Notice>
    </div>
  );
}

/** The words of the server or the provider, one press away. */
export function Details({ label = CHAT_WORDS.details, children }: { label?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" className="tch-details__toggle" aria-expanded={open} onClick={() => setOpen(!open)}>{label}</button>
      {open ? <p className="tch-details__text">{children}</p> : null}
    </div>
  );
}
