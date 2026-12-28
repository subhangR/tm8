/**
 * THE TASKS OF HOME: the three that were touched last, by anybody. One line each: what it is called, where it stands, and
 * since when. Whatever moves a task brings it here, so this is where a person sees what the others and the agents do.
 */
import type { EntitySummary } from '@tm8/contract';
import { roughly } from '../agents-board/agents';
import { getKind, KindIcon, plainName, TASK_TYPE, type StateTone } from '../domain';
import { EmptyState, Row, Rows, StateMark, useNow } from '../kit';
import { useMobileSurface } from '../mobile/surface';
import type { GateData } from '../views/useGateData';
import type { HomeDoors } from './Home';
import { Part, Wait } from './Part';

const TASKS = 3;
/** The order in which the server gives them. Asked for as such: its first page of any other order would miss the newest. */
const LAST_TOUCHED = 'activityAt_desc' as const;

/** Where a task stands, by the names of the lists of the tasks. A space may have words of its own: they are shown as they are. */
const STANDS: Readonly<Record<string, readonly [word: string, tone: StateTone]>> = {
  open: ['To do', 'quiet'],
  pulled: ['To do', 'quiet'],
  working: ['In progress', 'quiet'],
  in_review: ['In review', 'quiet'],
  blocked: ['Blocked', 'trouble'],
  done: ['Done', 'quiet'],
  cancelled: ['Cancelled', 'quiet'],
};

export function taskStands(status: string | null | undefined): readonly [word: string, tone: StateTone] {
  if (!status) return ['To do', 'quiet'];
  const own = status.replace(/[_-]+/g, ' ');
  return STANDS[status] ?? [own.charAt(0).toUpperCase() + own.slice(1), 'quiet'];
}

export function Tasks({ data, doors }: { data: GateData; doors: HomeDoors }) {
  const now = useNow();
  const rows = data.rowsFor(TASK_TYPE)(undefined, LAST_TOUCHED);
  const { total, loading } = data.pageStateOf(TASK_TYPE)(undefined, LAST_TOUCHED);
  const shown = rows.slice(0, TASKS);
  const name = getKind(TASK_TYPE).labelPlural;
  return (
    <Part name={name} count={total ?? null} some={shown.length > 0} all={() => doors.openList(TASK_TYPE)} testId="home-tasks">
      {shown.length > 0 ? (
        <Rows label={name}>
          {shown.map((task) => <TaskRow key={task.id} task={task} now={now} onOpen={() => doors.openEntity(TASK_TYPE, task.id)} />)}
        </Rows>
      ) : loading ? <Wait /> : <EmptyState>There is no task yet.</EmptyState>}
    </Part>
  );
}

function TaskRow({ task, now, onOpen }: { task: EntitySummary; now: number; onOpen(): void }) {
  /* On the phone its title has the whole width, and how it stands is under it. */
  const { oneSurface: phone } = useMobileSurface();
  const [word, tone] = taskStands((task.state as { status?: string }).status);
  const name = plainName(task);
  const stands = <StateMark tone={tone}>{`${word} · ${roughly(now - Date.parse(task.activityAt))}`}</StateMark>;
  return (
    <Row
      lead={<KindIcon kind={TASK_TYPE} size={18} />}
      title={<span title={name}>{name}</span>}
      {...(phone ? { detail: stands } : { aside: stands })}
      onOpen={onOpen}
      testId="home-task"
    />
  );
}
