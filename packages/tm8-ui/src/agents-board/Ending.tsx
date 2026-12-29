/**
 * THE BUTTONS UNDER AN AGENT, and among them the one that ends it. That one asks once more, where the buttons were: a step
 * that is cut off in the middle does not come back, and neither does the place of several agents in the list of what waits.
 * One that is over already and is let go alone loses nothing, so there one press is enough.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { WORDS } from '../domain/words';
import { Button } from '../kit';
import type { Agent } from './agents';

interface EndWords { label: string; question: string | null; yes: string; no: string; busy: string }
function wordsFor(agents: readonly Agent[]): EndWords {
  const n = agents.length;
  const no = n === 1 ? 'Keep it' : 'Keep them';
  if (agents.some(({ session }) => session.endedAt === null)) {
    const tasks = agents.some(({ session }) => session.tasks > 0);
    return n === 1
      ? { label: WORDS.agentVerbs.stop, question: `Stop it? ${tasks ? 'It lets go of its task, which stays open, and' : 'It'} can be started again later.`, yes: 'Stop it', no, busy: 'Stopping…' }
      : { label: `Stop all ${n}`, question: `Stop ${n} agents? ${tasks ? 'They let go of their tasks, which stay open, and' : 'They'} can be started again later.`, yes: `Stop all ${n}`, no, busy: 'Stopping…' };
  }
  return n === 1
    ? { label: WORDS.agentVerbs.letGo, question: null, yes: '', no, busy: 'Letting go…' }
    : { label: `Let all ${n} go`, question: `Let ${n} agents go? They count as stopped then, and nobody is asked about them any more.`, yes: `Let all ${n} go`, no, busy: 'Letting go…' };
}

export interface EndingProps {
  agents: readonly Agent[];
  /** What is on its way: `end` is this. */
  busy: string | null;
  /** With the agents that stood here when it was asked: one that joins them meanwhile is not among those that were read. */
  onEnd(agents: readonly Agent[]): void;
  /** What stands before it in the row, and what after it. */
  children?: ReactNode;
  after?: ReactNode;
}

export function Ending({ agents, busy, onEnd, children, after }: EndingProps) {
  const [asked, setAsked] = useState<readonly Agent[] | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  const question = useId();
  /* The button that was pressed is gone. The keyboard goes to the answer that changes nothing, and from there back to it. */
  useEffect(() => { if (pressed.current) box.current?.querySelector<HTMLElement>(asked ? '[data-keeps]' : '[data-ends]')?.focus(); }, [asked]);
  const ask = (next: readonly Agent[] | null) => { pressed.current = true; setAsked(next); };
  const words = wordsFor(asked ?? agents);
  return asked ? (
    <div className="an-ending" ref={box} role="group" aria-labelledby={question} onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); ask(null); } }}>
      <p className="an-words" id={question}>{words.question}</p>
      <div className="an-keys">
        <Button look="primary" onClick={() => { ask(null); onEnd(asked); }}>{words.yes}</Button>
        <Button data-keeps="" onClick={() => ask(null)}>{words.no}</Button>
      </div>
    </div>
  ) : (
    <div className="an-keys" ref={box}>
      {children}
      <Button data-ends="" refused={busy ? 'It is on its way' : null} onClick={() => (words.question ? ask(agents) : onEnd(agents))}>{busy === 'end' ? words.busy : words.label}</Button>
      {after}
    </div>
  );
}
