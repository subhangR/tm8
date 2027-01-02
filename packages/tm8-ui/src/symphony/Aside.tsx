/**
 * THE THIRD PANEL: what belongs to the task in the middle. Its sub-tasks stand one below the other, with who works on each, how it
 * stands and what it made. One that is pressed opens here, with its session, and the task it belongs to stays where it is.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import type { EntityId, SpaceId } from '@tm8/contract';
import { doing, isOver } from '../agents-board/agents';
import { useWork, type WorkReads } from '../agents-board/reads';
import { PanelResizer, usePanelWidth } from '../kit/PanelResizer';
import { useNow } from '../kit/time';
import type { GateData } from '../views/useGateData';
import { NameNew } from './NameNew';
import { readOutputs, useOutputs } from './outputs';
import { IconButton, Outputs, useSeen } from './parts';
import { RobotOf } from './Robot';
import { GROUPS, type SymphonyTask, type Tree } from './symphony-model';
import { TaskView, type TaskViewProps } from './TaskView';

const WIDE = { width: 440, min: 320, max: 900 } as const;

/** What waits for the person first, then what runs. What is done is last. */
export const kidsInOrder = (tree: Tree, id: EntityId): readonly SymphonyTask[] =>
  [...(tree.kids.get(id) ?? [])].sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) || (a.activityAt < b.activityAt ? 1 : -1));

export interface AsideProps extends Pick<TaskViewProps, 'task' | 'tree' | 'host' | 'reads' | 'doors' | 'onOpenTask' | 'onPeek' | 'onStart' | 'onBringBack' | 'onChanged' | 'clear' | 'busyOn'> {
  /** The sub-task that is open here. Null: the list. */
  open: SymphonyTask | null;
  /** What the middle may not go below. */
  room: number;
  /** The cursor goes into the box for a new one, each time this is another number. */
  adding: number;
  onAdd(): void;
  onOpen(id: EntityId | null): void;
  onClose(): void;
}

export function Aside({ open, room, adding, onAdd, onOpen, onClose, ...rest }: AsideProps) {
  const { task, tree, host, reads, onStart, onOpenTask } = rest;
  const wide = usePanelWidth('symphony.aside', WIDE.width, WIDE.min);
  const max = Math.max(WIDE.min, Math.min(WIDE.max, room)), width = Math.min(wide.width, max);
  const kids = useMemo(() => kidsInOrder(tree, task.id), [tree, task.id]);
  const runs = kids.filter((kid) => kid.session && !isOver(kid.session)).length;
  return (
    <aside className="dk-aside" style={{ width }} aria-label={`What belongs to ${task.title}`} data-testid="symphony-aside">
      <div className="dk-aside__edge"><PanelResizer side="right" label="Sub-tasks" width={width} minWidth={WIDE.min} maxWidth={max} onResize={wide.setWidth} onReset={wide.reset} /></div>
      {open ? (
        <TaskView {...rest} key={open.id} task={open} place={{ at: 0, of: 0 }} onStep={() => undefined} onSubTask={() => undefined} onGone={() => onOpen(null)}
          within={{ onBack: () => onOpen(null), onFull: () => onOpenTask(open.id) }} />
      ) : (
        <>
          <header className="dk-aside__head"><h2>Sub-tasks</h2><span className="dk-quiet">{[String(kids.length), runs > 0 ? `${runs} running` : ''].filter(Boolean).join(', ')}</span><span className="dk-gap" />
            <IconButton art="plus" label="Add a sub-task" onPress={onAdd} tag="symphony-aside-add" /><IconButton art="close" label="Close the sub-tasks" onPress={onClose} tag="symphony-aside-close" /></header>
          <div className="dk-aside__list">
            <NameNew data={host.data} spaceId={host.data.spaceId as SpaceId} under={task.id} kind="task" stays={adding} onMade={(id) => { if (id) onStart(id, task.id); }} />
            <ul>{kids.map((kid) => <Kid key={kid.id} kid={kid} under={(tree.kids.get(kid.id) ?? []).length} data={host.data} reads={reads} onOpen={onOpen} onPeek={rest.onPeek} />)}</ul>
          </div>
        </>
      )}
    </aside>
  );
}

function Kid({ kid, under, data, reads, onOpen, onPeek }: { kid: SymphonyTask; under: number; data: GateData; reads: WorkReads; onOpen(id: EntityId): void; onPeek(id: EntityId, kind?: string): void }) {
  const box = useRef<HTMLLIElement>(null);
  const seen = useSeen(box);
  const now = useNow();
  const does = useWork(reads.doing, null, reads.onStep).data;
  const { session, points } = kid;
  const live = session && !isOver(session) && kid.group !== 'done';
  return (
    <li ref={box} data-testid="symphony-aside-task" data-task={kid.id}>
      <button type="button" className="dk-kid" onClick={() => onOpen(kid.id)}>
        <RobotOf session={session} size={22} />
        <span className="dk-kid__title">{kid.title}</span>
        <span className="dk-word" data-group={kid.group}>{kid.word}</span>
        {live || points.of > 0 || under > 0 ? <span className="dk-kid__now dk-quiet">{[live ? doing(session, now, does?.get(session.id)) : '', points.of > 0 ? `${points.done} of ${points.of} points` : '', under > 0 ? `${under} sub-task${under === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ')}</span> : null}
      </button>
      {seen ? <Made kid={kid} data={data} onPeek={onPeek} /> : null}
    </li>
  );
}

function Made({ kid, data, onPeek }: { kid: SymphonyTask; data: GateData; onPeek(id: EntityId, kind?: string): void }) {
  const { seam } = data, spaceId = data.spaceId as SpaceId, sessionId = (kid.session?.id ?? null) as EntityId | null;
  const read = useCallback(() => readOutputs(seam, spaceId, kid.id, sessionId), [seam, spaceId, kid.id, sessionId]);
  const made = useOutputs(seam, read, [kid.id, sessionId].filter(Boolean).join(' '), spaceId, data.kept);
  return made && made.length > 0 ? <Outputs small all={made} data={data} onOpen={(e) => onPeek(e.id, e.kind)} /> : null;
}
