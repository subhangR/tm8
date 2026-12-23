/** WHAT THE BOARD, THE LIST AND THE PAGE OF A PULL REQUEST SHARE: a state as a mark and a word, a pull request as one line, short lines with a mark each. */
import { useState, type ReactNode } from 'react';
import { pullRequestState, shortCommit, type WorkPullRequest, type WorkRef, type WorkTone } from '@tm8/contract';
import { Avatar } from '../kit/Avatar';
import { VectorIcon } from '../kit/VectorIcon';
import type { Live } from '../observability/reads';
import { readAt } from '../observability/words';
import { askedLine, checksLine } from './words';

const ART = {
  done: ['M3.5 8.5l3 3 6-7'],
  block: ['M8 2.8 14 13.2H2z', 'M8 6.6v3', 'M8 11.4v.01'],
  info: ['M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12z', 'M8 4.8V8l2.2 1.6'],
  wait: ['M8 7.6a2.4 2.4 0 1 0 0-4.8 2.4 2.4 0 0 0 0 4.8z', 'M3.4 13.4c.6-2.6 2.4-3.8 4.6-3.8s4 1.2 4.6 3.8'],
  idle: ['M4.6 8h6.8'],
} as const;
/** The mark of a line. The word beside it says the same, so it is never the only one to say it. */
const MARK: Readonly<Record<WorkTone, readonly string[]>> = { done: ART.done, run: ART.done, merged: ART.done, block: ART.block, info: ART.info, wait: ART.wait, idle: ART.idle };

/** A state: a dot in its colour and its word. What is done is quiet, so it has a tick and no colour. */
export function State({ word, tone, strong, children }: { word: string; tone: WorkTone; strong?: boolean; children?: ReactNode }) {
  return (
    <span className="ab-state" data-tone={tone} data-strong={strong || undefined}>
      {tone === 'done' ? <VectorIcon paths={ART.done} size={12} strokeWidth={1.8} className="ab-state__tick" /> : <span className="ab-state__dot" aria-hidden="true" />}
      <span className="ab-state__word">{word}</span>
      {children ? <span className="ab-state__more">{children}</span> : null}
    </span>
  );
}

/** The teammate that does the work. Nobody is recorded for some sessions, and then nobody is drawn. */
export function Face({ teammate, size = 22 }: { teammate: WorkRef | null; size?: 20 | 22 }) {
  if (teammate === null) return <span className="ab-face" style={{ width: size, height: size }} aria-hidden="true" />;
  return <Avatar actorId={teammate.id} provenance="agent" label={teammate.title ?? 'A teammate without a name'} size={size} />;
}

/** Words that open what they name. */
export function Door({ open, className, label, children }: { open(): void; className?: string; label?: string; children: ReactNode }) {
  return <button type="button" className={className ? `ab-door ${className}` : 'ab-door'} aria-label={label} onClick={open}>{children}</button>;
}

/** One pull request as one line: its number, its state, its checks. `bare`: the line above says its state already. */
export function PullLine({ pr, now, open, bare }: { pr: WorkPullRequest; now: number; open(): void; bare?: boolean }) {
  const { word, tone } = pullRequestState(pr, now);
  const checks = pr.state === 'open' || pr.state === 'draft' ? checksLine(pr) : null;
  return (
    <Door open={open} className="ab-pull" label={`Pull request ${pr.repository} ${pr.number}, ${word}`}>
      <span className="ab-pull__n">#{pr.number}</span>
      {bare ? null : <State word={word} tone={tone} />}
      {checks ? <span className="ab-pull__checks">{checks}</span> : null}
    </Door>
  );
}
/** From when that is. */
export function Asked({ pr, now }: { pr: WorkPullRequest; now: number }) {
  const line = askedLine(pr, now);
  return line ? <span className="ab-quiet">{line}</span> : null;
}

interface MarkLine { id: string; tone: WorkTone; head?: ReactNode; text: ReactNode }
export function Marks({ label, items }: { label: string; items: readonly MarkLine[] }) {
  return (
    <ul className="ab-marks" aria-label={label}>
      {items.map((it) => (
        <li key={it.id} data-tone={it.tone}>
          <VectorIcon paths={MARK[it.tone]} size={14} className="ab-marks__icon" />
          <span className="ab-marks__text">{it.head ? <b>{it.head} </b> : null}{it.text}</span>
        </li>
      ))}
    </ul>
  );
}

export const Commit = ({ sha }: { sha: string }) => <code className="ab-code" title={sha}>{shortCommit(sha)}</code>;

interface Fact { label: string; value: ReactNode }
/** A few facts in one line, or one under the other where there is no room. */
export function Facts({ label, items }: { label: string; items: readonly (Fact | null)[] }) {
  return (
    <dl className="ab-facts" aria-label={label}>
      {items.map((it) => (it ? <div key={it.label}><dt>{it.label}</dt><dd>{it.value}</dd></div> : null))}
    </dl>
  );
}

/** Two ways to look at the same thing. */
export function Switch<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly { id: T; label: string }[]; onChange(id: T): void }) {
  return (
    <div className="ab-switch" role="group" aria-label={label}>
      {options.map((o) => <button key={o.id} type="button" aria-pressed={o.id === value} onClick={() => onChange(o.id)}>{o.label}</button>)}
    </div>
  );
}

/** The first `first` of a long list, and a button that says how many there are. */
export function useFirst<T>(all: readonly T[], first: number): { shown: readonly T[]; more: ReactNode } {
  const [open, setOpen] = useState(false);
  if (all.length <= first) return { shown: all, more: null };
  return {
    shown: open ? all : all.slice(0, first),
    more: <button type="button" className="pn-btn ab-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? `Show the first ${first}` : `Show all ${all.length}`}</button>,
  };
}

/** Why there is nothing to see yet, or null when there is something. */
export function waitingFor(live: Live<unknown>): ReactNode {
  if (live.data !== null) return null;
  const { failure } = live;
  if (!failure) return <p className="ab-note" role="status">Reading…</p>;
  const [first, then] = failure.kind === 'refused' ? ['You cannot see this.', 'Only members of this Space can.']
    : failure.kind === 'unserved' ? ['tm8 has nothing to show here.', 'It is gone, or this tm8 server is older than this page.']
      : ['This could not be read.', 'The connection or the server failed.'];
  return (
    <div className="ab-nothing" role="status">
      <p>{first}</p><p>{then}</p>
      {failure.kind === 'failed' ? <button type="button" className="pn-btn" onClick={live.retry}>Try again</button> : null}
    </div>
  );
}
/** The newest read failed: what stays on screen says from when it is. */
export function Stale({ live, at }: { live: Live<unknown>; at: string }) {
  if (!live.failure) return null;
  return <p className="ab-stale" role="status">The newest read failed. This is from {readAt(at)}. <button type="button" className="pn-btn" onClick={live.retry}>Try again</button></p>;
}
