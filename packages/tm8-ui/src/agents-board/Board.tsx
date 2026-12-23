/**
 * THE AGENTS BOARD. Who is working on what, and who has to act?
 *
 * Four columns that are worked out from facts, then what ended lately. Nobody moves a card: it moves when its facts
 * change, and it can say why it is where it is. No agent tool tells tm8 what it is doing at this moment, so the first
 * column says "Running" and a card says since when its terminal is quiet, and nothing more is claimed.
 */
import { memo, useId, useMemo, useState } from 'react';
import { BOARD_ENDED_MAX, agentState, isOpen, leadPullRequest, pullRequestState, type AgentsBoard, type LaneId, type WorkTone } from '@tm8/contract';
import { useAttentionOptional } from '../attention';
import { useNow } from '../kit/time';
import { modelName, since } from '../observability/words';
import { Asked, Door, Face, Facts, PullLine, State, Switch, useFirst } from './parts';
import { setView, useDoors, useView } from './view';
import { agentLine, askedOf, lanesOf, quietLine, standingTime, waitLine, type Lane } from './words';

const TONE: Readonly<Record<LaneId, WorkTone>> = { running: 'run', person: 'wait', review: 'info', ready: 'done', ended: 'idle' };
const NO_NAME = 'A session without a name';
/** A column is read from the top. What comes after this many is one press away. */
const IN_A_COLUMN = 12;
const IN_THE_LIST = 25;
const ENDED_SHOWN = 8;

type Item = Lane['sessions'][number];

const Card = memo(function Card({ item: { session: s, standing }, now, viewerId }: { item: Item; now: number; viewerId: string | null }) {
  const { openEntity, openSteps } = useDoors();
  const [why, setWhy] = useState(false);
  const id = useId();
  const pull = leadPullRequest(s.pullRequests, now);
  const waits = s.ask !== null && standing.lane === 'person';
  const time = standingTime(s, standing, now);
  const quiet = quietLine(s, now);
  return (
    <li className="ab-card" data-lane={standing.lane}>
      <div className="ab-card__top">
        <Face teammate={s.teammate} />
        <div className="ab-card__name">
          <Door className="ab-card__title" open={() => openEntity(s.id, 'work_session')}>{s.title ?? NO_NAME}</Door>
          <span className="ab-quiet">{[s.teammate?.title, modelName(s.model)].filter(Boolean).join(', ')}</span>
          {s.project ? <span className="ab-quiet">{s.project.title ?? 'A project without a name'}</span> : null}
        </div>
      </div>
      {s.task && s.task.title !== s.title ? <p className="ab-card__line">Task: {s.task.title}{s.tasks > 1 ? `, and ${s.tasks - 1} more` : ''}</p> : null}
      <p className="ab-card__line"><State word={standing.word} tone={standing.tone}>{time}</State></p>
      {waits ? <Ask s={s} viewerId={viewerId} /> : null}
      {/* The line above is about a question or a pull request: what the agent itself does stands here. */}
      {time === null || waits ? <p className="ab-card__line ab-quiet">{agentLine(s, now)}</p> : null}
      {quiet ? <p className="ab-card__line ab-quiet">{quiet}</p> : null}
      {pull ? (
        <p className="ab-card__line ab-card__press">
          <PullLine pr={pull} now={now} bare={standing.word === pullRequestState(pull, now).word} open={() => openEntity(pull.id, 'pull_request')} />
          {s.pulls > 1 ? <span className="ab-quiet">and {s.pulls - 1} more</span> : null}
          <Asked pr={pull} now={now} />
        </p>
      ) : null}
      <div className="ab-card__why">
        <button type="button" className="ab-ask-why" aria-expanded={why} aria-controls={id} onClick={() => setWhy(!why)}>Why is it here?</button>
        <div id={id} hidden={!why}>
          <p>{standing.why}</p>
          {openSteps ? <Door open={() => openSteps(s.id)}>What happened, step by step</Door> : null}
        </div>
      </div>
    </li>
  );
});

/** What it asks, in its own words, and where that is answered: a question on Needs you, and what tm8 asks where the bell leads too. */
function Ask({ s, viewerId }: { s: Item['session']; viewerId: string | null }) {
  const { openEntity, openNeedsYou } = useDoors();
  const attention = useAttentionOptional();
  const ask = s.ask!;
  const answer = () => {
    const item = attention?.queue('all', 'all').find(({ requests }) => requests.some(({ id, signal }) => id === ask.id && !signal));
    if (item && openNeedsYou) openNeedsYou(item.rootId);
    else openEntity(ask.entityId, ask.entityKind);
  };
  return (
    <div className="ab-card__ask ab-card__press">
      <p>{ask.words}{s.asks > 1 ? <span className="ab-quiet"> And {s.asks - 1} more.</span> : null}</p>
      {/* A request that stands on the session itself is answered there, and the title leads there already. */}
      {ask.entityId !== s.id ? <Door open={answer}>{ask.person === null || askedOf(ask, viewerId) === 'you' ? 'Answer it' : 'Look at it'}</Door> : null}
    </div>
  );
}

function Column({ lane, now, viewerId }: { lane: Lane; now: number; viewerId: string | null }) {
  const { shown, more } = useFirst(lane.sessions, IN_A_COLUMN);
  return (
    <section className="ab-col" aria-label={`${lane.name}, ${lane.sessions.length}`}>
      <header className="ab-col__head">
        <h2><State word={lane.name} tone={TONE[lane.id]} strong /><span className="ab-count">{lane.sessions.length}</span></h2>
        <p>{lane.means}.</p>
      </header>
      <div>
        {lane.sessions.length === 0 ? <p className="ab-col__none">{lane.empty}</p>
          : <ul>{shown.map((item) => <Card key={item.session.id} item={item} now={now} viewerId={viewerId} />)}</ul>}
        {more}
      </div>
    </section>
  );
}

/** It has none. Where a row is a block of its own, a line for that would only be in the way (agents-board.css). */
const None = () => <td data-none=""><span className="ab-quiet">None</span></td>;

/** The same work as rows: one group for each column. */
function Rows({ caption, items, now, first }: { caption: string; items: readonly Item[]; now: number; first: number }) {
  const { openEntity } = useDoors();
  const { shown, more } = useFirst(items, first);
  return (
    <>
      <table className="ab-table">
        <caption className="ab-sr">{caption}</caption>
        <thead><tr><th scope="col">Agent</th><th scope="col">Task</th><th scope="col">Model</th><th scope="col">State</th><th scope="col">Pull request</th></tr></thead>
        <tbody>
          {shown.map(({ session: s, standing }) => {
            const pull = leadPullRequest(s.pullRequests, now);
            const time = standingTime(s, standing, now);
            const quiet = quietLine(s, now);
            return (
              <tr key={s.id}>
                <td>
                  <span className="ab-who">
                    <Face teammate={s.teammate} size={20} />
                    <span><Door open={() => openEntity(s.id, 'work_session')}>{s.title ?? NO_NAME}</Door><span className="ab-quiet">{s.teammate?.title ?? 'No teammate recorded'}</span></span>
                  </span>
                </td>
                {s.task ? <td data-label="Task"><Door open={() => openEntity(s.task!.id, 'task')}>{s.task.title}</Door></td> : <None />}
                <td data-label="Model">{modelName(s.model)}</td>
                <td data-label="State">
                  <State word={standing.word} tone={standing.tone}>{time}</State>
                  {s.ask && standing.lane === 'person' ? <span className="ab-table__more">{s.ask.words}</span> : null}
                  {time === null || s.ask ? <span className="ab-table__more ab-quiet">{agentLine(s, now)}</span> : null}
                  {quiet ? <span className="ab-table__more ab-quiet">{quiet}</span> : null}
                </td>
                {pull ? <td data-label="Pull request"><PullLine pr={pull} now={now} open={() => openEntity(pull.id, 'pull_request')} /><Asked pr={pull} now={now} /></td> : <None />}
              </tr>
            );
          })}
        </tbody>
      </table>
      {more}
    </>
  );
}

/** The projects of the work on the board, by name. Work outside a project is found under all work. */
function projectsOf({ sessions }: AgentsBoard): { id: string; name: string }[] {
  const names = new Map(sessions.flatMap((s) => (s.project ? [[s.project.id, s.project.title ?? 'A project without a name'] as const] : [])));
  return [...names].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}

export function BoardView({ data, viewerId, phone }: { data: AgentsBoard; viewerId: string | null; phone: boolean }) {
  const now = useNow();
  const view = useView();
  const projects = useMemo(() => projectsOf(data), [data]);
  const project = projects.some((p) => p.id === view.project) ? view.project : '';
  const sessions = useMemo(() => (project ? data.sessions.filter((s) => s.project?.id === project) : data.sessions), [data, project]);
  const { lanes, ended } = useMemo(() => lanesOf(sessions, viewerId, now), [sessions, viewerId, now]);
  const wait = waitLine(sessions, viewerId, now);
  // One column under the other, so what a person has to do comes first.
  const inOrder = phone ? [lanes[1]!, lanes[0]!, ...lanes.slice(2)] : lanes;
  const from = since({ spaceId: data.spaceId, from: data.since, to: data.readAt });
  return (
    <>
      <div className="ab-tools">
        <p className="ab-wait" data-yours={wait.yours > 0 || undefined}>{wait.text}</p>
        <div className="ab-tools__end">
          {projects.length > 1 ? (
            <select className="ab-select" aria-label="Show the work of one project" value={project} onChange={(e) => setView({ project: e.target.value })}>
              <option value="">All work</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          ) : null}
          <Switch label="How the work is shown" value={view.as} onChange={(as) => setView({ as })} options={[{ id: 'board', label: 'Board' }, { id: 'list', label: 'List' }]} />
        </div>
      </div>
      <Facts label="Right now" items={[
        { label: 'Running, in all columns', value: sessions.filter((s) => s.endedAt === null).length },
        { label: 'With an open pull request', value: sessions.filter((s) => s.pullRequests.some(isOpen)).length },
        // Of one project tm8 does not count those that are not on the board.
        project ? null : { label: `Ended ${from}`, value: data.ended },
      ]} />
      {data.total > data.sessions.length ? (
        <p className="ab-note">{`${data.total} sessions belong on this board. It shows and counts the ${data.sessions.length} that started last.`}</p>
      ) : null}
      {view.as === 'board' ? (
        <div className="ab-cols">{inOrder.map((lane) => <Column key={lane.id} lane={lane} now={now} viewerId={viewerId} />)}</div>
      ) : (
        inOrder.filter((lane) => lane.sessions.length > 0).map((lane) => (
          <section key={lane.id} className="ab-group" aria-label={lane.name}>
            <h2><State word={lane.name} tone={TONE[lane.id]} strong /><span className="ab-count">{lane.sessions.length}</span></h2>
            <Rows caption={lane.name} items={lane.sessions} now={now} first={IN_THE_LIST} />
          </section>
        ))
      )}
      <section className="ab-group" aria-label="Finished or ended">
        <h2>Finished or ended<span className="ab-count">{ended.length}</span></h2>
        <p className="ab-note">
          {`They finished, were stopped or ended ${from}. What is known to need somebody stands above.`}
          {ended.some((x) => agentState(x.session).key === 'ended') ? ' Where it says Ended, the process ended by itself and nobody marked its work as done.' : ''}
          {data.ended > BOARD_ENDED_MAX ? ` Of the ${data.ended} sessions that ended, the board takes the last ${BOARD_ENDED_MAX}.` : ''}
        </p>
        {ended.length === 0 ? null : <Rows caption="Finished or ended" items={ended} now={now} first={ENDED_SHOWN} />}
      </section>
    </>
  );
}
