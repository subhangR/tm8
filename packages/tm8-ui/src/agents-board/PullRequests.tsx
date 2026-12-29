/**
 * THE PULL REQUESTS tm8 follows, by what they need, one line for each: whose work it is, what it is called, and the one thing
 * that decides about it. A press opens its page, which has the rest. There is no merge in this list: a merge names one commit,
 * and somebody has looked at it.
 */
import { PULL_REQUESTS_OPEN_MAX, PULL_REQUEST_GROUPS, groupOf, type PullRequestGroupId, type PullRequestList, type PullRequestRow } from '@tm8/contract';
import { ListHeading, Row, Rows } from '../kit';
import { useNow } from '../kit/time';
import { count, dayName, instant } from '../observability/words';
import { useFirst } from './parts';
import { AgentLine, Face, Who } from './row';
import { useDoors } from './view';
import { pullLine } from './words';

/** What is read from the top of a group. */
const FIRST: Readonly<Partial<Record<PullRequestGroupId, number>>> = { settled: 10 };

function Line({ pr, now }: { pr: PullRequestRow; now: number }) {
  const { openEntity } = useDoors();
  const mate = pr.session?.teammate;
  const { word, rest, tone } = pullLine(pr, now);
  const number = `${pr.repository.split('/').at(-1)} #${pr.number}`;
  return (
    <Row
      lead={<Face who={mate ? { id: mate.id, name: mate.title ?? 'A teammate without a name', isAgent: true } : null} />}
      title={<AgentLine name={pr.title ?? number} word={word} rest={rest} tone={tone} />}
      aside={<Who name={number} since={instant(pr.settledAt ?? pr.firstSeenAt)} now={now} />}
      onOpen={() => openEntity(pr.id, 'pull_request')}
      testId="pull-request-row"
    />
  );
}

function Group({ id, name, note, all, now }: { id: PullRequestGroupId; name: string; note: string | null; all: readonly PullRequestRow[]; now: number }) {
  const { shown, more } = useFirst(all, FIRST[id] ?? 25);
  return (
    <section className="al-part ag-list" aria-label={name} data-group={id}>
      <ListHeading count={all.length}>{name}</ListHeading>
      {note ? <p className="al-quiet">{note}</p> : null}
      <Rows label={name}>{shown.map((pr) => <Line key={pr.id} pr={pr} now={now} />)}</Rows>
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
  /** What a heading does not say: that there are more than stand here, and what "not read" means. */
  const note = ({ id }: { id: PullRequestGroupId }): string | null => {
    if (id === 'settled') return `Since ${from}${data.settledTotal > data.settled.length ? `, the last ${data.settled.length} of ${data.settledTotal}` : ''}`;
    if (id !== 'unread') return null;
    return `tm8 has never read these from GitHub, so it does not know whether they are open.${data.unreadTotal > data.unread.length ? ` The newest ${data.unread.length} of ${data.unreadTotal}.` : ''}`;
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
      {data.openTotal > PULL_REQUESTS_OPEN_MAX ? <p className="al-quiet">Of the {data.openTotal} open ones the newest {PULL_REQUESTS_OPEN_MAX} are here.</p> : null}
      {all.length === 0 ? <p className="al-quiet">One comes here when an agent or a person links a pull request to a task.</p> : groups.map((g) => <Group key={g.id} id={g.id} name={g.name} note={note(g)} all={g.all} now={now} />)}
    </>
  );
}
