/**
 * THE PULL REQUESTS tm8 follows, by what they need. Which are open, is one of them stuck, and who has to act?
 *
 * A row opens the pull request's own page, and the merge is there. There is no merge in this list: a merge names one
 * commit, and somebody has looked at it.
 */
import { PULL_REQUESTS_OPEN_MAX, PULL_REQUEST_GROUPS, groupOf, pullRequestState, type PullRequestGroupId, type PullRequestList, type PullRequestRow, type WorkTone } from '@tm8/contract';
import { useNow } from '../kit/time';
import { count, dayName } from '../observability/words';
import { Commit, Door, Face, Facts, Marks, State, useFirst } from './parts';
import { useDoors } from './view';
import { needsOf, nextMove, notKnown, settledLine } from './words';

const TONE: Readonly<Record<PullRequestGroupId, WorkTone>> = { merge: 'done', fix: 'block', look: 'wait', wait: 'info', draft: 'idle', unread: 'idle', settled: 'idle' };
const FIRST: Readonly<Partial<Record<PullRequestGroupId, number>>> = { settled: 10 };

function Name({ pr }: { pr: PullRequestRow }) {
  const { openEntity } = useDoors();
  return (
    <span>
      <Door open={() => openEntity(pr.id, 'pull_request')}><span className="ab-num">#{pr.number}</span> {pr.title ?? 'Without a title'}</Door>
      <span className="ab-quiet">{pr.repository}</span>
    </span>
  );
}

/** Whose work it is: the agent and its teammate, and the task it is for. */
function Owner({ pr }: { pr: PullRequestRow }) {
  const { openEntity } = useDoors();
  const { session, task } = pr;
  return (
    <span className="ab-who">
      {session ? <Face teammate={session.teammate} size={20} /> : null}
      <span>
        {session ? <Door open={() => openEntity(session.id, 'work_session')}>{session.title ?? 'A session without a name'}</Door> : <span className="ab-quiet">No agent known</span>}
        {task ? (
          <span className="ab-task ab-quiet">
            <span>Task: </span>
            <span><Door open={() => openEntity(task.id, 'task')}>{task.title}</Door>{pr.tasks > 1 ? `, and ${pr.tasks - 1} more` : ''}</span>
          </span>
        ) : <span className="ab-quiet">No task tracks it</span>}
      </span>
    </span>
  );
}

function Group({ id, name, means, all, now }: { id: PullRequestGroupId; name: string; means: string; all: readonly PullRequestRow[]; now: number }) {
  const { shown, more } = useFirst(all, FIRST[id] ?? 25);
  const settled = id === 'settled';
  return (
    <section className="ab-group" aria-label={`${name}, ${all.length}`} data-group={id}>
      <h2><State word={name} tone={TONE[id]} strong /><span className="ab-count">{all.length}</span></h2>
      <p className="ab-note">{means}</p>
      <table className="ab-table">
        <caption className="ab-sr">{name}</caption>
        <thead>
          <tr>
            <th scope="col">Pull request</th><th scope="col">Agent and task</th>
            {settled ? <><th scope="col">When</th><th scope="col">Commit</th></> : <><th scope="col">On the newest commit</th><th scope="col">Who acts now</th></>}
          </tr>
        </thead>
        <tbody>
          {shown.map((pr) => {
            const state = pullRequestState(pr, now);
            const move = nextMove(pr, now);
            return (
              <tr key={pr.id}>
                <td><Name pr={pr} /></td>
                <td data-label="Agent and task"><Owner pr={pr} /></td>
                {settled ? (
                  <>
                    <td data-label="When"><State word={settledLine(pr, now)} tone={state.tone} /></td>
                    <td data-label="Commit">{pr.headSha ? <Commit sha={pr.headSha} /> : <span className="ab-quiet">Not recorded</span>}</td>
                  </>
                ) : (
                  <>
                    <td data-label="On the newest commit">
                      {notKnown(pr, now) ?? <Marks label={`What pull request ${pr.number} needs`} items={needsOf(pr, now)} />}
                    </td>
                    <td data-label="Who acts now"><span className="ab-move" data-person={move.person || undefined}>{move.text}</span></td>
                  </>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {more}
    </section>
  );
}

export function PullRequestsView({ data }: { data: PullRequestList }) {
  const now = useNow();
  const all = [...data.open, ...data.unread, ...data.settled];
  const by = (id: PullRequestGroupId) => all.filter((pr) => groupOf(pr, now) === id);
  const from = dayName(data.since.slice(0, 10));
  const groups = PULL_REQUEST_GROUPS.map((g) => ({ ...g, all: by(g.id) })).filter((g) => g.all.length > 0);
  const means = (g: (typeof groups)[number]): string => {
    if (g.id === 'settled') return `Since ${from}${data.settledTotal > data.settled.length ? `, the last ${data.settled.length} of ${data.settledTotal}` : ''}.`;
    return g.id === 'unread' && data.unreadTotal > data.unread.length ? `${g.means} The newest ${data.unread.length} of ${data.unreadTotal}.` : g.means;
  };
  const ready = by('merge').length;
  const stuck = by('fix').filter((pr) => !pr.session?.running).length;
  const none = data.openTotal > 0 ? 'No pull request is ready to merge.' : data.unreadTotal > 0 ? 'tm8 knows of no pull request that is open.' : 'No pull request is open.';
  return (
    <>
      <p className="ab-wait" data-yours={ready > 0 || undefined}>
        {ready > 0 ? `${count(ready, 'pull request')} ${ready === 1 ? 'is' : 'are'} ready for a person to merge.` : none}
        {stuck > 0 ? ` ${stuck} ${stuck === 1 ? 'needs' : 'need'} a fix, and no agent is on ${stuck === 1 ? 'it' : 'them'}.` : ''}
      </p>
      <Facts label="Right now" items={[
        { label: 'Open', value: data.openTotal }, data.unreadTotal > 0 ? { label: 'Not read yet', value: data.unreadTotal } : null,
        { label: `Merged or closed since ${from}`, value: data.settledTotal },
      ]} />
      {data.openTotal > PULL_REQUESTS_OPEN_MAX ? <p className="ab-note">Of the {data.openTotal} open ones the newest {PULL_REQUESTS_OPEN_MAX} are here.</p> : null}
      {all.length === 0 ? (
        <p className="ab-note">There is none yet. One comes here when an agent or a person links a pull request to a task. tm8 then asks GitHub about it by itself, and sends what fails back to its agent.</p>
      ) : groups.map((g) => <Group key={g.id} id={g.id} name={g.name} means={means(g)} all={g.all} now={now} />)}
    </>
  );
}
