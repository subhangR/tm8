/** THE TASKS OF HOME: the three that were touched last. */
import { getKind, TASK_TYPE } from '../domain';
import { EmptyState } from '../kit';
import type { GateData } from '../views/useGateData';
import type { HomeDoors } from './Home';
import { Part, Wait } from './Part';
import { Touched, useTouched } from './Touched';

const TASKS = 3;

export function Tasks({ data, doors }: { data: GateData; doors: HomeDoors }) {
  const { rows, total, loading } = useTouched(data, TASK_TYPE, TASKS);
  const name = getKind(TASK_TYPE).labelPlural;
  return (
    <Part name={name} count={total} some={rows.length > 0} all={() => doors.openList(TASK_TYPE)} testId="home-tasks">
      {rows.length > 0 ? <Touched rows={rows} name={name} data={data} onOpen={(id) => doors.openEntity(TASK_TYPE, id)} testId="home-task" />
        : loading ? <Wait /> : <EmptyState>There is no task yet.</EmptyState>}
    </Part>
  );
}
