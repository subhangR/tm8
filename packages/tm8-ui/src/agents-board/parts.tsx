/** WHAT THE AGENTS AND THE PULL REQUESTS SHARE: an answer as a heading, a list with one line for each thing, a state as a mark and a word. */
import { useState, type ReactNode } from 'react';
import { shortCommit, type WorkRef, type WorkTone } from '@tm8/contract';
import { Avatar } from '../kit/Avatar';
import { VectorIcon } from '../kit/VectorIcon';
import type { Live, ReadFailure } from '../observability/reads';
import { readAt } from '../observability/words';
import type { AgentsPage } from '../routes/types';
import { useDoors } from './view';

const ART = {
  done: ['M3.5 8.5l3 3 6-7'],
  block: ['M8 2.8 14 13.2H2z', 'M8 6.6v3', 'M8 11.4v.01'],
  info: ['M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12z', 'M8 4.8V8l2.2 1.6'],
  person: ['M8 7.6a2.4 2.4 0 1 0 0-4.8 2.4 2.4 0 0 0 0 4.8z', 'M3.4 13.4c.6-2.6 2.4-3.8 4.6-3.8s4 1.2 4.6 3.8'],
  idle: ['M4.6 8h6.8'],
  stop: ['M4.6 4.6h6.8v6.8H4.6z'],
  merge: ['M4.6 5.4a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2z', 'M4.6 13.8a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2z', 'M11.4 10.4a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2z', 'M4.6 5.4v5.2', 'M4.6 5.4c0 2.2 1.8 3.4 5.2 3.4'],
  pull: ['M4.6 5.4a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2z', 'M4.6 13.8a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2z', 'M11.4 13.8a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2z', 'M4.6 5.4v5.2', 'M11.4 10.6V6.2a1.8 1.8 0 0 0-1.8-1.8H7.6', 'M9.2 2.6 7.4 4.4l1.8 1.8'],
  list: ['M5.8 4.2h7.4', 'M5.8 8h7.4', 'M5.8 11.8h7.4', 'M2.8 4.2v.1', 'M2.8 8v.1', 'M2.8 11.8v.1'],
  board: ['M2.8 3h2.8v10H2.8z', 'M6.6 3h2.8v6.4H6.6z', 'M10.4 3h2.8v8h-2.8z'],
  search: ['M7.2 11.6a4.4 4.4 0 1 0 0-8.8 4.4 4.4 0 0 0 0 8.8z', 'M10.4 10.4l3 3'],
  chevron: ['M4.4 6.2 8 9.8l3.6-3.6'],
  back: ['M9.8 4.4 6.2 8l3.6 3.6'],
} as const;
/** A drawn mark beside words that say the same. In the colour of its state, where it has one. */
export const Mark = ({ art, tone, size = 16 }: { art: keyof typeof ART; tone?: WorkTone; size?: number }) => (
  <span className="ab-mark" data-tone={tone}><VectorIcon paths={ART[art]} size={size} /></span>);
/** The mark of a line. The word beside it says the same, so it is never the only one to say it. */
const MARK: Readonly<Record<WorkTone, readonly string[]>> = { done: ART.done, run: ART.done, merged: ART.done, block: ART.block, info: ART.info, wait: ART.person, idle: ART.idle };

/* ------------------------------------------------------------ the agents' pages */

/** The answer of a page is its heading, a sentence at a time. Which page it is the frame says already. */
export function Answer({ says, from, children }: { says: readonly string[]; /** A step back to all agents. On a phone the header has one. */ from?: 'list'; children?: ReactNode }) {
  return (
    <header className="ab-answer">
      {from ? <BackToAll /> : null}
      <div className="ab-answer__row">
        <h1>{says.map((sentence) => <span key={sentence}>{sentence} </span>)}</h1>
        {children}
      </div>
    </header>
  );
}
export function BackToAll() {
  const { openPage } = useDoors();
  return <button type="button" className="ab-back" onClick={() => openPage('list')}><Mark art="back" size={12} />Agents</button>;
}

const VIEWS = [{ page: 'list', name: 'List' }, { page: 'board', name: 'Board' }] as const;
export function ViewSwitch({ page }: { page: AgentsPage }) {
  return <Switch label="How to see the agents" page={page} pages={VIEWS.map((v) => ({ ...v, icon: <VectorIcon paths={ART[v.page]} size={14} /> }))} />;
}
/** Two pages about the same thing, one press apart. */
export function Switch({ label, page, pages }: { label: string; page: AgentsPage; pages: readonly { page: AgentsPage; name: string; icon?: ReactNode }[] }) {
  const { openPage } = useDoors();
  return (
    <nav className="ab-switch" aria-label={label}>
      {pages.map((to) => <button key={to.page} type="button" aria-current={to.page === page ? 'page' : undefined} onClick={() => openPage(to.page)}>{to.icon}{to.name}</button>)}
    </nav>
  );
}

export function Part({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section className="ab-part" aria-label={title}>
      <h2>{title}{count === undefined ? null : <span className="ab-count">{count}</span>}</h2>
      {children}
    </section>
  );
}

export interface Line { id: string; mark?: ReactNode; title: ReactNode; sub?: ReactNode; /** A second quiet line. */ who?: string; meta?: ReactNode; /** Absent: it has no page of its own. */ open?(): void }
/** One line for each thing, and each opens what it names. */
export function Lines({ label, items }: { label: string; items: readonly Line[] }) {
  return (
    <ul className="ab-lines" aria-label={label}>
      {items.map((it) => {
        const line = (
          <>
            {it.mark}
            <span className="ab-line__text">
              <span className="ab-line__title">{it.title}</span>
              {it.sub ? <span className="ab-line__sub">{it.sub}</span> : null}
              {it.who ? <span className="ab-line__who">{it.who}</span> : null}
            </span>
            {it.meta ? <span className="ab-line__meta">{it.meta}</span> : null}
          </>
        );
        return <li key={it.id}>{it.open ? <button type="button" className="ab-line" onClick={it.open}>{line}</button> : <div className="ab-line">{line}</div>}</li>;
      })}
    </ul>
  );
}

/** What most people do not need, one press away. */
export function Fold({ title, aside, children }: { title: ReactNode; aside?: ReactNode; children(): ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="ab-fold">
      <button type="button" className="ab-fold__head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Mark art="chevron" size={12} /><span className="ab-fold__title">{title}</span>{aside ? <span className="ab-line__meta">{aside}</span> : null}
      </button>
      {open ? children() : null}
    </div>
  );
}

/** Two letters for an agent that works: the first of its first two words. Its colour is its state. */
export function Tile({ name, tone }: { name: string; tone: WorkTone }) {
  const [one = 'A', two = ''] = name.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').map((word) => word[0]);
  return <span className="ab-tile" data-tone={tone} aria-hidden="true">{(one + two).toUpperCase()}</span>;
}
/** The person. Round, because a person is round in tm8 and an agent is not. */
export const You = () => <span className="ab-you" aria-hidden="true"><VectorIcon paths={ART.person} size={16} /></span>;

/** A verb that says what happens. One `main` in its place at most. */
export function Key({ press, look, off, label, children }: { press(): void; look?: 'main' | 'quiet'; off?: boolean; label?: string; children: ReactNode }) {
  return <button type="button" className="ab-btn" data-look={look} disabled={off} aria-label={label} onClick={press}>{children}</button>;
}

/* --------------------------------------------------------------------- a state */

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
export function Door({ open, children }: { open(): void; children: ReactNode }) {
  return <button type="button" className="ab-door" onClick={open}>{children}</button>;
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
/** A few facts in one line, or one under the other where there is no room, or `stacked`. */
export function Facts({ label, items, stacked }: { label: string; items: readonly (Fact | null)[]; stacked?: boolean }) {
  return (
    <dl className="ab-facts" aria-label={label} data-stacked={stacked || undefined}>
      {items.map((it) => (it ? <div key={it.label}><dt>{it.label}</dt><dd>{it.value}</dd></div> : null))}
    </dl>
  );
}

/** The first `first` of a long list, and a button that says how many there are. */
export function useFirst<T>(all: readonly T[], first: number): { shown: readonly T[]; more: ReactNode } {
  const [open, setOpen] = useState(false);
  if (all.length <= first) return { shown: all, more: null };
  return {
    shown: open ? all : all.slice(0, first),
    more: <button type="button" className="ab-btn ab-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? `Show the first ${first}` : `Show all ${all.length}`}</button>,
  };
}

/** Why there is nothing to see: what happened, and what that means. */
export function whyNothing({ kind }: ReadFailure): readonly [string, string] {
  if (kind === 'refused') return ['You cannot see this.', 'Only members of this Space can.'];
  if (kind === 'unserved') return ['tm8 has nothing to show here.', 'It is gone, or this tm8 server is older than this page.'];
  return ['This could not be read.', 'The connection or the server failed.'];
}
/** What stands there until there is something to see, or null when there is. */
export function waitingFor(live: Live<unknown>): ReactNode {
  if (live.data !== null) return null;
  const { failure } = live;
  if (!failure) return <p className="ab-note" role="status">Reading…</p>;
  const [first, then] = whyNothing(failure);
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
