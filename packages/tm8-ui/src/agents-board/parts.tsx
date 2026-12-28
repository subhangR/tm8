/** WHAT THE LIST OF PULL REQUESTS AND THE PAGE OF ONE SHARE, and what the agents' pages say when there is nothing to show. */
import { useState, type ReactNode } from 'react';
import { shortCommit, type WorkRef, type WorkTone } from '@tm8/contract';
import { WORDS, type StateTone } from '../domain/words';
import { Avatar, Button, EmptyState, Notice, StateMark, VectorIcon } from '../kit';
import type { Live, ReadFailure } from '../observability/reads';
import { readAt } from '../observability/words';

const TICK = ['M3.5 8.5l3 3 6-7'];
const MARK: Readonly<Record<WorkTone, readonly string[]>> = {
  done: TICK, run: TICK, merged: TICK, idle: ['M4.6 8h6.8'],
  block: ['M8 2.8 14 13.2H2z', 'M8 6.6v3', 'M8 11.4v.01'],
  info: ['M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12z', 'M8 4.8V8l2.2 1.6'],
  wait: ['M8 7.6a2.4 2.4 0 1 0 0-4.8 2.4 2.4 0 0 0 0 4.8z', 'M3.4 13.4c.6-2.6 2.4-3.8 4.6-3.8s4 1.2 4.6 3.8'],
};
/** What moves, what asks and what broke has a colour. What is done, and what rests, has its word. */
const TONE: Readonly<Record<WorkTone, StateTone>> = { run: 'run', info: 'run', wait: 'wait', block: 'trouble', done: 'quiet', merged: 'quiet', idle: 'quiet' };
export const State = ({ word, tone }: { word: string; tone: WorkTone }) => <StateMark tone={TONE[tone]}>{word}</StateMark>;

/** The teammate that does the work. Nobody is recorded for some agents, and then nobody is drawn. */
export function Face({ teammate, size = 22 }: { teammate: WorkRef | null; size?: 20 | 22 }) {
  if (teammate === null) return <span className="ab-face" style={{ width: size, height: size }} aria-hidden="true" />;
  return <Avatar actorId={teammate.id} provenance="agent" label={teammate.title ?? 'A teammate without a name'} size={size} />;
}

/** Words that open what they name. */
export function Door({ open, children }: { open(): void; children: ReactNode }) {
  return <button type="button" className="ab-door" onClick={open}>{children}</button>;
}

interface MarkLine { id: string; tone: WorkTone; head: ReactNode; text: ReactNode }
export function Marks({ label, items }: { label: string; items: readonly MarkLine[] }) {
  return (
    <ul className="ab-marks" aria-label={label}>
      {items.map((it) => (
        <li key={it.id} data-tone={TONE[it.tone]}>
          <VectorIcon paths={MARK[it.tone]} size={14} className="ab-marks__icon" />
          <span><b>{it.head} </b>{it.text}</span>
        </li>
      ))}
    </ul>
  );
}

export const Commit = ({ sha }: { sha: string }) => <code className="ab-code" title={sha}>{shortCommit(sha)}</code>;

interface Fact { label: string; value: ReactNode }
/** A few facts in one line, or one under the other where there is no room. */
export function Facts({ label, items }: { label: string; items: readonly (Fact | null)[] }) {
  return <dl className="ab-facts" aria-label={label}>{items.map((it) => (it ? <div key={it.label}><dt>{it.label}</dt><dd>{it.value}</dd></div> : null))}</dl>;
}

/** The first `first` of a long list, and a button that says how many there are. */
export function useFirst<T>(all: readonly T[], first: number): { shown: readonly T[]; more: ReactNode } {
  const [open, setOpen] = useState(false);
  if (all.length <= first) return { shown: all, more: null };
  return { shown: open ? all : all.slice(0, first), more: <Button look="quiet" className="ab-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? `Show the first ${first}` : `Show all ${all.length}`}</Button> };
}

/** Why there is nothing to see: what happened, and what that means. */
export function whyNothing({ kind }: ReadFailure): readonly [string, string] {
  if (kind === 'refused') return ['You cannot see this.', 'Only members of this space can.'];
  if (kind === 'unserved') return ['tm8 has nothing to show here.', 'It is gone, or this tm8 server is older than this page.'];
  return ['This could not be read.', 'The connection or the server failed.'];
}
/** What stands there until there is something to see, or null when there is. */
export function waitingFor(live: Live<unknown>): ReactNode {
  if (live.data !== null) return null;
  const { failure } = live;
  if (!failure) return <EmptyState>Loading</EmptyState>;
  const [first, then] = whyNothing(failure);
  const failed = failure.kind === 'failed';
  return <Notice tone={failed ? 'trouble' : 'note'} title={first} actions={failed ? [{ label: WORDS.tryAgain, run: live.retry }] : []}>{then}</Notice>;
}
/** The newest read failed: what stays on screen says from when it is. */
export function Stale({ live, at }: { live: Live<unknown>; at: string }) {
  return live.failure ? <Notice tone="note" title={`This is from ${readAt(at)}`} actions={[{ label: WORDS.tryAgain, run: live.retry }]}>The newest read failed.</Notice> : null;
}
