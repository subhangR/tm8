/** BESIDE THE MAP: the tasks that sessions work on or worked on, one below the other, each with how it stands and what it made. */
import { useCallback, useMemo, useRef, useState } from 'react';
import type { EntityId, SpaceId } from '@tm8/contract';
import type { GateData } from '../../views/useGateData';
import { readOutputs, useOutputs } from '../outputs';
import { Outputs, useSeen } from '../parts';
import { RobotOf } from '../Robot';
import type { IsleOf } from './FarSpace';
import { type Town, type TownAgent, type TownSpot } from './model';
import { Progress } from './Progress';
import { TASK_STATE, TASK_STATES, restWords } from './status';

const SHOWN = 10;
/** Sessions are started on a task, so what has or had one is the work. What waits for the person is first, and what is done last. */
export function workIn(town: Town): { spot: TownSpot; agent: TownAgent | null }[] {
  const rank = (spot: TownSpot): number => (spot.asks ? -1 : TASK_STATES.indexOf(spot.state));
  return [...town.spots.values()].filter((spot) => spot.asks || spot.state === 'blocked' || spot.agents.length > 0 || spot.task?.session)
    .sort((a, b) => rank(a) - rank(b) || ((a.task?.activityAt ?? '~') < (b.task?.activityAt ?? '~') ? 1 : -1))
    .map((spot) => ({ spot, agent: town.agents.get(spot.agents[0] ?? '') ?? null }));
}

export function TaskList({ isles, data, onPick, onPeek }: { isles: readonly IsleOf[]; data: GateData; onPick(id: string): void; onPeek(id: EntityId, kind: string | undefined, spaceId: SpaceId): void }) {
  return <>{isles.map((isle) => <OfSpace key={isle.spaceId} isle={isle} named={isles.length > 1} data={data} onPick={onPick} onPeek={onPeek} />)}</>;
}

function OfSpace({ isle, named, data, onPick, onPeek }: { isle: IsleOf; named: boolean } & Omit<Parameters<typeof TaskList>[0], 'isles'>) {
  const [limit, setLimit] = useState(SHOWN);
  const all = useMemo(() => workIn(isle.town), [isle.town]);
  return (
    <section className="dt-work" aria-label={`Tasks of ${isle.name}`}>
      {named ? <h3>{isle.name}</h3> : null}
      {all.length === 0 ? <p className="dk-quiet">No session has worked here lately.</p> : <ul>{all.slice(0, limit).map((one) => <Line key={one.spot.id} {...one} isle={isle} data={data} onPick={onPick} onPeek={onPeek} />)}</ul>}
      {all.length > limit ? <button type="button" className="dk-more" onClick={() => setLimit(limit + 20)}>{all.length - limit} more</button> : null}
    </section>
  );
}

function Line({ spot, agent, isle, data, onPick, onPeek }: { spot: TownSpot; agent: TownAgent | null; isle: IsleOf } & Omit<Parameters<typeof TaskList>[0], 'isles'>) {
  const box = useRef<HTMLLIElement>(null);
  const seen = useSeen(box);
  const { task, far } = spot;
  const { name, group } = TASK_STATE[spot.state];
  /* What the agent waits for, or that nobody is there. That somebody works is what one expects. */
  const who = spot.state === 'done' || spot.asks ? null : agent ? (agent.mood === 'works' ? null : agent.word) : spot.broke?.word ?? (spot.state === 'started' ? 'Nobody works on it' : null);
  return (
    <li ref={box} data-testid="town-task">
      <button type="button" className="dt-work__task" onClick={() => onPick(spot.id)}>
        <RobotOf session={agent?.session ?? task?.session ?? null} size={22} />
        <span className="dt-work__title">{spot.title}</span>
        <span className="dk-word" data-group={spot.asks ? 'needs' : spot.state === 'blocked' ? 'blocked' : group}>{spot.asks ? 'Asks you' : name}</span>
        {agent ? <span className="dt-work__now dk-quiet">{[agent.name, agent.now !== who ? agent.now : ''].filter(Boolean).join(': ')}</span> : null}
        {(far && spot.state !== 'done') || who ? <span className="dt-far">{far ? <Progress far={far} /> : null}<span>{[far ? `${far.percent}%` : null, spot.rest === null ? null : restWords(spot.rest), far && who ? who[0]!.toLowerCase() + who.slice(1) : who].filter(Boolean).join(', ')}</span></span> : null}
      </button>
      {seen && task ? <Made spaceId={isle.spaceId} taskId={task.id} sessionId={(task.session?.id ?? null) as EntityId | null} data={data} onPeek={onPeek} /> : null}
    </li>
  );
}

function Made({ spaceId, taskId, sessionId, data, onPeek }: { spaceId: SpaceId; taskId: EntityId; sessionId: EntityId | null } & Pick<Parameters<typeof TaskList>[0], 'data' | 'onPeek'>) {
  const { seam } = data;
  const read = useCallback(() => readOutputs(seam, spaceId, taskId, sessionId), [seam, spaceId, taskId, sessionId]);
  const made = useOutputs(seam, read, [taskId, sessionId].filter(Boolean).join(' '), spaceId, data.kept);
  return made && made.length > 0 ? <Outputs small all={made} data={data} onOpen={(e) => onPeek(e.id, e.kind, spaceId)} /> : null;
}
