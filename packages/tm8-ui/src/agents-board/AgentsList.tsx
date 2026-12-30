/**
 * THE AGENTS. Who needs me, who is working, and what has ended since I last looked? The answer is the first sentence, and
 * under it stands one line for each thing. Everything else is one press away: a question is answered on the page of its
 * agent, a merge and a fix are on the pull requests, and what ended before is folded into its day. The board is a second
 * way to see the same agents.
 */
import { useEffect, useMemo, useState } from 'react';
import { agentState, groupOf, type AgentsBoard, type BoardSession, type PullRequestList, type PullRequestRow } from '@tm8/contract';
import { absTime, clockTime } from '../kit/time';
import { count, dayName, instant } from '../observability/words';
import {
  past, askingOf, became, becameAll, cutOffOf, dayAndTime, dayWord, daysOf, doing, endedOf, findIn, headline, isOver, nameOf, overAt, pullName, whoOf, withHelpers, type Asking, type CutOff,
} from './agents';
import { BoardView } from './Board';
import type { LastLook } from './last-looked';
import { Answer, Door, Fold, Lines, Mark, Part, Tile, ViewSwitch, You, useFirst, type Line } from './parts';
import type { FoundAgent } from './port';
import { useWork, type WorkReads } from './reads';
import { useDoors } from './view';

/** What is read from the top. The rest is one press away. */
const QUESTIONS = 5;
const WORKING = 12;
const ENDED = 8;
const FOUND = 20;

export function AgentsList({ page, data, reads, viewerId, look, now, waits }: {
  page: 'list' | 'board'; data: AgentsBoard; reads: WorkReads; viewerId: string; look: LastLook; now: number;
  /** The requests that still wait, by their ids. Null: not known, and then those of the board do. */
  waits: string | null;
}) {
  const { openPage } = useDoors();
  // Not read, or not to be read: then nothing is said about them.
  const pulls = useWork(reads.pullRequests, null, reads.onMoved).data;
  const asking = useMemo(() => askingOf(data.sessions, viewerId, now).filter(({ ask }) => waits === null || waits.includes(ask.id)), [data, viewerId, now, waits]);
  const cut = useMemo(() => cutOffOf(data, now), [data, now]);
  const { ready, stuck } = useMemo(() => pullsThatWait(pulls, now), [pulls, now]);
  const working = data.sessions.filter((s) => !isOver(s));
  const ended = useMemo(() => endedOf(data), [data]);
  const fresh = ended.filter((s) => overAt(s) > look.at);
  const needs = asking.length + [cut, ready, stuck].filter((all) => all.length > 0).length;
  const none = pulls !== null && pulls.openTotal + pulls.unreadTotal + pulls.settledTotal === 0;
  const allPulls = none ? null : <p className="ab-all"><Door open={() => openPage('pull-requests')}>All pull requests</Door></p>;
  return (
    <>
      <Answer says={headline({ asking, needs: needs > 0, working: working.length, ended: fresh.length, first: look.first })}>{data.sessions.length > 0 ? <ViewSwitch page={page} /> : null}</Answer>
      {page === 'board' ? <><BoardView data={data} viewerId={viewerId} now={now} />{allPulls}</> : (
        <div className="ab-two">
          <div>
            {needs > 0 ? <NeedsYou count={needs} asking={asking} cut={cut} ready={ready} stuck={stuck} now={now} /> : null}
            <Working all={working} reads={reads} now={now} />
            {allPulls}
          </div>
          <Ended data={data} ended={ended} fresh={fresh} find={reads.find} look={look} now={now} />
        </div>
      )}
      {data.total > data.sessions.length ? <p className="ab-note">{data.total} agents belong here. These are the {data.sessions.length} that started last.</p> : null}
    </>
  );
}

/** Those a person can merge now, and those that need a fix and have no agent whose process runs. */
function pullsThatWait(pulls: PullRequestList | null, now: number): { ready: PullRequestRow[]; stuck: PullRequestRow[] } {
  const all = pulls?.open ?? [];
  return { ready: all.filter((pr) => groupOf(pr, now) === 'merge'), stuck: all.filter((pr) => groupOf(pr, now) === 'fix' && !pr.session?.running) };
}

function NeedsYou({ count: n, asking, cut, ready, stuck, now }: { count: number; asking: readonly Asking[]; cut: readonly CutOff[]; ready: readonly PullRequestRow[]; stuck: readonly PullRequestRow[]; now: number }) {
  const { openEntity, openPage } = useDoors();
  const { shown, more } = useFirst(asking, QUESTIONS);
  const lost = cut.reduce((sum, { sessions }) => sum + sessions.length, 0);
  const named = (all: readonly PullRequestRow[]): string => `${all.length > 1 ? 'The newest: ' : ''}${pullName(all[0]!)}`;
  // One of them opens itself, and several are on their page.
  const openPulls = (all: readonly PullRequestRow[]) => () => (all.length === 1 ? openEntity(all[0]!.id, 'pull_request') : openPage('pull-requests'));
  const lines: (Line | false)[] = [
    ready.length > 0 && { id: 'ready', mark: <Mark art="merge" />, title: `${count(ready.length, 'pull request')} ${ready.length === 1 ? 'is' : 'are'} ready to merge`, sub: named(ready), open: openPulls(ready) },
    lost > 0 && {
      id: 'cut', mark: <Mark art="block" tone="block" />, title: `${count(lost, 'agent')} ${lost === 1 ? 'was' : 'were'} cut off this week and did not come back`,
      sub: `${cut.slice(0, 2).map(({ name }) => name).join(', ')}${cut.length > 2 ? ` and ${cut.length - 2} more` : ''}`, open: () => openPage('cut-off'),
    },
    stuck.length > 0 && {
      id: 'fix', mark: <Mark art="pull" tone="block" />, title: `${count(stuck.length, 'pull request')} ${stuck.length === 1 ? 'needs' : 'need'} a fix, and no agent is on ${stuck.length === 1 ? 'it' : 'them'}`,
      sub: named(stuck), open: openPulls(stuck),
    },
  ];
  return (
    <Part title="Needs you" count={n}>
      {/* A question is the one thing here that only a person can move on, so its words stand whole. */}
      {asking.length > 0 ? (
        <div className="ab-asks">
          <Lines label="Questions that wait for an answer" items={shown.map(({ session: s, ask, you }) => ({
            id: ask.id, mark: <You />, title: ask.words, sub: `${nameOf(s)} asked ${you ? 'you' : 'anybody'} ${past(instant(ask.at), now)}`, open: () => openPage('agent', s.id),
          }))} />
          {more}
        </div>
      ) : null}
      <Lines label="What else needs you" items={lines.filter((line) => line !== false)} />
    </Part>
  );
}

/** What they do is asked for when the page stands: nobody waits for it, and until it is there each says for how long it works. */
function Working({ all, reads, now }: { all: readonly BoardSession[]; reads: WorkReads; now: number }) {
  const { openPage } = useDoors();
  const known = useWork(reads.doing, null, reads.onStep).data;
  const { shown, more } = useFirst(all, WORKING);
  return (
    <Part title="Working" count={all.length}>
      {all.length === 0 ? <p className="ab-note">One comes here when somebody starts it.</p> : (
        <Lines label="Agents that are working" items={shown.map((s) => ({
          id: s.id, mark: <Tile name={nameOf(s)} tone={agentState(s).tone} />, title: nameOf(s), sub: doing(s, now, known?.get(s.id)), who: whoOf(s), meta: withHelpers(known?.get(s.id), now),
          open: () => openPage('agent', s.id),
        }))} />
      )}
      {more}
    </Part>
  );
}

const MARKS = { finished: 'done', stopped: 'stop', ended: 'stop', cut: 'block', unstarted: 'block', running: 'info', starting: 'info' } as const;
const StateMark = ({ of }: { of: Parameters<typeof agentState>[0] }) => { const { key, tone } = agentState(of); return <Mark art={MARKS[key]} tone={tone} />; };

function Ended({ data, ended, fresh, find, look, now }: { data: AgentsBoard; ended: readonly BoardSession[]; fresh: readonly BoardSession[]; find: WorkReads['find']; look: LastLook; now: number }) {
  const { openPage } = useDoors();
  const [words, setWords] = useState('');
  const { shown, more } = useFirst(fresh, ENDED);
  const days = useMemo(() => daysOf(ended.filter((s) => overAt(s) <= look.at)), [ended, look.at]);
  const line = (s: BoardSession, when: string): Line => ({
    id: s.id, mark: <StateMark of={s} />, title: nameOf(s), sub: became(s, now), meta: <time title={absTime(overAt(s))}>{when}</time>, open: () => openPage('agent', s.id),
  });
  return (
    <Part title="Ended" count={Math.max(data.ended, ended.length)}>
      <label className="ab-find">
        <Mark art="search" /><span className="ab-sr">Search every agent</span>
        <input type="search" value={words} placeholder="Search every agent, also the old ones" onChange={(e) => setWords(e.target.value)} />
      </label>
      {words.trim() ? <Found words={words.trim()} data={data} find={find} now={now} /> : (
        <>
          {fresh.length > 0 ? (
            <div className="ab-fresh">
              <h3>{look.first ? 'In the last day' : `Since you last looked, ${dayAndTime(look.at, now)}`}</h3>
              <Lines label="Ended lately" items={shown.map((s) => line(s, past(overAt(s), now)))} />
              {more}
            </div>
          ) : null}
          <div className="ab-days">
            {days.map((day) => (
              <Fold key={day.at} title={dayWord(day.at, now)} aside={becameAll(day.sessions)}>
                {/* The day stands above them, so the time says enough. */}
                {() => <Lines label={`Ended ${dayWord(day.at, now)}`} items={day.sessions.map((s) => line(s, clockTime(overAt(s))))} />}
              </Fold>
            ))}
          </div>
          {data.ended > ended.length ? <p className="ab-note">{data.ended} ended since {dayName(data.since.slice(0, 10))}, and the last {ended.length} are here. The search finds the others.</p> : null}
        </>
      )}
    </Part>
  );
}

/** What the board has is found at once, by its task, its teammate and its project too. Older ones are found by their name, a moment later. */
function Found({ words, data, find, now }: { words: string; data: AgentsBoard; find: WorkReads['find']; now: number }) {
  const { openPage, openEntity } = useDoors();
  const [older, setOlder] = useState<{ words: string; found: FoundAgent[] | null } | null>(null);
  useEffect(() => {
    let over = false;
    const got = (found: FoundAgent[] | null) => { if (!over) setOlder({ words, found }); };
    const timer = setTimeout(() => find(words).then(got, () => got(null)), 250);
    return () => { over = true; clearTimeout(timer); };
  }, [words, find]);
  const here = useMemo(() => findIn(data.sessions, words).sort((a, b) => (isOver(b) ? overAt(b) : now) - (isOver(a) ? overAt(a) : now)), [data, words, now]);
  const known = new Set(here.map(({ id }) => id));
  const answered = older?.words === words;
  const items: Line[] = [
    ...here.map((s) => ({
      id: s.id, mark: <StateMark of={s} />, title: nameOf(s), sub: isOver(s) ? became(s, now) : doing(s, now), meta: isOver(s) ? past(overAt(s), now) : '', open: () => openPage('agent', s.id),
    })),
    // What the board does not have opens as what it is.
    ...(older?.found ?? []).filter(({ id }) => !known.has(id)).map((a) => ({
      id: a.id, mark: <StateMark of={a} />, title: a.title, sub: agentState(a).word, meta: a.endedAt ? past(instant(a.endedAt), now) : '', open: () => openEntity(a.id, 'work_session'),
    })),
  ];
  const { shown, more } = useFirst(items, FOUND);
  return (
    <>
      <p className="ab-note" role="status">
        {!answered ? 'Searching…' : older.found === null ? 'The older ones could not be searched.' : items.length === 0 ? `No agent has “${words}” in its name, its task or its teammate.` : `${count(items.length, 'agent')}.`}
      </p>
      <Lines label="Agents found" items={shown} />
      {more}
    </>
  );
}
