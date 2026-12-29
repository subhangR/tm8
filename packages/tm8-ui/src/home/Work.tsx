/**
 * WHO WORKS NOW, AND WHO IS THROUGH SINCE THE PERSON LEFT. Two lists over the
 * reads of the Agents page, a line for each agent, and each opens it. On a phone
 * they are folded to one line each: the question and the box come first there.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { agentState, type BoardSession } from '@tm8/contract';
import { became, doing, nameOf, overAt, past } from '../agents-board/agents';
import { useLastLook } from '../agents-board/last-looked';
import { useWork, type WorkReads } from '../agents-board/reads';
import { absTime, useNow } from '../kit/time';
import { instant } from '../observability/words';
import type { Begun, HomeDoors } from './port';
import { endedSince, endedWords, leftToReview, workingOf, workingWords } from './home-work';

/** What stands on the page. The page of all agents has the rest. */
const WORKING = 5;
const ENDED = 4;

/** An agent that was started here, until the server has it on its board. */
export type Starting = NonNullable<Begun['agent']>;

interface Row { id: string; name: string; sub: ReactNode; when: ReactNode; open(): void; act?: { label: string; run(): void } | undefined }

export function Work({ reads, who, doors, starting, shape }: { reads: WorkReads; who: string; doors: HomeDoors; starting: readonly Starting[]; shape: 'desk' | 'phone' }) {
  const board = useWork(reads.board, null, reads.onMoved);
  const look = useLastLook(who);
  const now = useNow();
  const { data, failure, readAgain } = board;
  /* This person just started one, so nobody waits for the next read. */
  useEffect(() => { if (starting.length > 0) readAgain(); }, [starting, readAgain]);

  const working = useMemo(() => (data ? workingOf(data, now) : []), [data, now]);
  const ended = useMemo(() => (data ? endedSince(data, look) : []), [data, look.at]); // eslint-disable-line react-hooks/exhaustive-deps
  const known = new Set(data?.sessions.map(({ id }) => id));
  const fresh = starting.filter(({ id }) => !known.has(id));

  if (!data) return failure ? <p className="hm-note" role="status">tm8 could not read the agents. <button type="button" className="hm-link" onClick={board.retry}>Try again</button></p> : <div className="hm-two" data-loading="" aria-hidden />;
  // A Space where no agent works or ended has nothing to list. The box says how to start one.
  if (working.length + fresh.length + ended.length === 0) return null;

  const more = (all: number, shown: number) => (doors.openAgents && all > shown ? <p className="hm-more"><button type="button" className="hm-link" onClick={doors.openAgents}>{`${all - shown} more`}</button></p> : null);
  const total = working.length + fresh.length;
  const title = workingWords(total);
  const rowOf = (s: BoardSession, rest: Pick<Row, 'sub' | 'when' | 'act'>): Row => ({ id: s.id, name: nameOf(s), open: () => doors.openSession(s.id), ...rest });
  const endedRows = ended.slice(0, ENDED).map((s) => {
    const pull = leftToReview(s, now);
    return rowOf(s, {
      sub: became(s, now), when: <time title={absTime(overAt(s))}>{past(overAt(s), now)}</time>,
      act: pull ? { label: 'Review', run: () => doors.openPullRequest(pull.id) } : undefined,
    });
  });
  const atWork = () => <AtWork all={working.slice(0, WORKING)} fresh={fresh} reads={reads} now={now} doors={doors} />;
  const names = (all: readonly { name: string }[]) => all.map(({ name }) => name).join(', ');

  return shape === 'phone' ? (
    <div className="hm-folds" data-testid="home-work">
      {total > 0 ? <Fold mark={<Loop />} title={title} names={names([...fresh, ...working.map((s) => ({ name: nameOf(s) }))])}>{() => <>{atWork()}{more(working.length, WORKING)}</>}</Fold> : null}
      {ended.length > 0 ? <Fold mark={<Done of={ended} />} title={endedWords(ended, look, now)} names={names(ended.map((s) => ({ name: nameOf(s) })))}>{() => <><Rows items={endedRows} />{more(ended.length, ENDED)}</>}</Fold> : null}
    </div>
  ) : (
    <div className="hm-two" data-testid="home-work">
      <section aria-label={title}>
        <h2>{title}</h2>
        {atWork()}
        {more(working.length, WORKING)}
      </section>
      {ended.length > 0 ? (
        <section aria-label={endedWords(ended, look, now)}>
          <h2>{endedWords(ended, look, now)}</h2>
          <Rows items={endedRows.map((row, n) => ({ ...row, mark: <Done of={[ended[n]!]} /> }))} />
          {more(ended.length, ENDED)}
        </section>
      ) : null}
    </div>
  );
}

/** What they do is asked for when they are on the screen. Until it is there, each says for how long it works. */
function AtWork({ all, fresh, reads, now, doors }: { all: readonly BoardSession[]; fresh: readonly Starting[]; reads: WorkReads; now: number; doors: HomeDoors }) {
  const does = useWork(reads.doing, null, reads.onStep).data;
  return (
    <Rows items={[
      ...fresh.map(({ id, name }) => ({ id, name, sub: 'Starting', when: 'just now', open: () => doors.openSession(id), mark: <Loop /> })),
      ...all.map((s) => {
        const step = does?.get(s.id)?.step;
        return { id: s.id, name: nameOf(s), sub: doing(s, now, does?.get(s.id)), when: step ? past(instant(step.at), now) : '', open: () => doors.openSession(s.id), mark: <Loop /> };
      }),
    ]} />
  );
}

function Rows({ items }: { items: readonly (Row & { mark?: ReactNode })[] }) {
  return (
    <ul className="hm-rows">
      {items.map((it) => (
        <li key={it.id}>
          <button type="button" className="hm-row" onClick={it.open}>
            {it.mark ?? null}
            <span className="hm-row__text"><span className="hm-row__name">{it.name}</span><span className="hm-row__sub">{it.sub}</span></span>
            {it.when ? <span className="hm-row__when">{it.when}</span> : null}
          </button>
          {it.act ? <button type="button" className="hm-btn hm-btn--soft" aria-label={`${it.act.label}: ${it.name}`} onClick={it.act.run}>{it.act.label}</button> : null}
        </li>
      ))}
    </ul>
  );
}

function Fold({ mark, title, names, children }: { mark: ReactNode; title: string; names: string; children(): ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="hm-fold" aria-label={title}>
      <button type="button" className="hm-fold__head" aria-expanded={open} onClick={() => setOpen(!open)}>
        {mark}
        <span className="hm-row__text"><strong>{title}</strong>{open ? null : <span className="hm-row__sub">{names}</span>}</span>
        <svg aria-hidden="true" className="hm-fold__turn" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M4.4 6.4 8 10l3.6-3.6" /></svg>
      </button>
      {open ? children() : null}
    </section>
  );
}

const RIBBON = 'M8 8C4.9 5.9 5.1 2.2 8 2.2s3.1 3.7 0 5.8c-3.1 2.1-2.9 5.8 0 5.8s3.1-3.7 0-5.8z';
/** tm8's own mark, with something running along it: it works. */
const Loop = () => (
  <svg className="hm-loop" aria-hidden="true" width="16" height="24" viewBox="3.3 1 9.4 14" fill="none" strokeWidth="1.9" strokeLinecap="round"><path d={RIBBON} /><path d={RIBBON} pathLength={40} /></svg>
);

/** A check for what finished. A cross for what was cut off, stopped or never started. */
function Done({ of }: { of: readonly BoardSession[] }) {
  const well = of.every((s) => agentState(s).key === 'finished');
  return (
    <svg className="hm-done" data-well={well || undefined} aria-hidden="true" width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d={well ? 'm3.4 8.4 3 3 6.2-6.6' : 'M4.6 8h6.8'} />
    </svg>
  );
}
