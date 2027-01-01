/**
 * WHEN THE POINTS OF A TASK WERE TICKED, so that the map can say about how long the rest takes. The list of tasks has only how
 * many there are. So a task is read whole, once for each point that is ticked, and only while somebody works on it.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { BoardSession, EntityId } from '@tm8/contract';
import { isOver } from '../../agents-board/agents';
import type { Seam } from '../../data/seam';
import { instant } from '../../observability/words';
import type { SymphonyTask } from '../symphony-model';
import { restOf } from './status';

/** So many are read at the same time. */
const AT_ONCE = 4;
interface Ticked { key: string; at: readonly number[] }

/** Milliseconds that are left, by task. One of which nobody can say it is not in it. */
export function useRest(seam: Seam, tasks: ReadonlyMap<string, SymphonyTask>, sessions: readonly BoardSession[], now: number): ReadonlyMap<string, number> {
  const working = useMemo(() => {
    const all = new Map<string, number>();
    for (const s of sessions) if (s.task && !isOver(s) && s.status === 'running' && !s.ask) all.set(s.task.id, Math.min(all.get(s.task.id) ?? Infinity, instant(s.startedAt)));
    return all;
  }, [sessions]);
  const keyOf = ({ points }: SymphonyTask) => `${points.done}/${points.of}`;
  const wanted = [...working.keys()].flatMap((id) => { const task = tasks.get(id); return task && task.points.done >= 2 && task.points.done < task.points.of ? [`${id} ${keyOf(task)}`] : []; }).sort().join('\n');
  const [ticked, setTicked] = useState<ReadonlyMap<string, Ticked>>(new Map());
  const asked = useRef(new Map<string, string>());
  useEffect(() => {
    let closed = false;
    const waiting = wanted.split('\n').filter(Boolean).map((line) => line.split(' ') as [string, string]).filter(([id, key]) => asked.current.get(id) !== key);
    for (const [id, key] of waiting) asked.current.set(id, key);
    const next = async (): Promise<void> => {
      const one = waiting.shift();
      if (!one) return;
      const [id, key] = one;
      try {
        const { content } = await seam.entity(id as EntityId);
        const at = content.kind === 'task' ? content.acceptanceCriteria.flatMap(({ done, doneAt }) => (done && doneAt ? [instant(doneAt)] : [])) : [];
        if (!closed) setTicked((was) => new Map(was).set(id, { key, at }));
        else asked.current.delete(id);
      } catch { asked.current.delete(id); /* It is asked for again with the next change. */ }
      if (closed) { for (const [left] of waiting.splice(0)) asked.current.delete(left); return; }
      await next();
    };
    for (let i = 0; i < AT_ONCE; i += 1) void next();
    return () => { closed = true; };
  }, [seam, wanted]);
  return useMemo(() => {
    const all = new Map<string, number>();
    for (const [id, startedAt] of working) {
      const task = tasks.get(id), known = ticked.get(id), rest = task && known && known.key === keyOf(task) ? restOf(known.at, { startedAt, open: task.points.of - task.points.done, now }) : null;
      if (rest !== null) all.set(id, rest);
    }
    return all;
  }, [working, tasks, ticked, now]);
}
