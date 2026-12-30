/**
 * THE ONE BAR: every Space, and under each its tasks as a tree, and its chats. A press on a row shows it in the panel. The
 * plus starts something under what it stands on, and the arrow beside a Space opens the whole app in it.
 */
import { useEffect, useState, type ReactNode } from 'react';
import type { EntityId, EntitySummary, SpaceId } from '@tm8/contract';
import { isOver } from '../agents-board/agents';
import { BrandMark } from '../kit/BrandMark';
import type { Seam } from '../data/seam';
import type { GateData } from '../views/useGateData';
import type { DeskPlace } from '../routes/types';
import { GROUPS, type DeskTask, type Group } from './desk-model';
import type { useBarMemory } from './bar-memory';
import { Icon, IconButton } from './parts';
import { useTasksElsewhere, type SpaceTasks } from './space-tasks';

/** How many trees of a group stand there before "more". What waits for a person is never cut. */
const SHOWN: Readonly<Record<Group, number>> = { needs: 100, working: 100, look: 6, resting: 5, done: 0 };
const CHATS = 5;

export interface BarProps {
  data: GateData;
  here: SpaceTasks;
  memory: ReturnType<typeof useBarMemory>;
  page: DeskPlace;
  id: EntityId | undefined;
  /** The phone's header names the page already. */
  phone: boolean;
  /** Shows something in the panel. Of another Space it enters that one first. */
  onGo(spaceId: SpaceId, page: DeskPlace, id?: EntityId): void;
  /** The whole app, in that Space. */
  onOpenSpace(spaceId: SpaceId): void;
}

export function Bar(props: BarProps) {
  const { data, here, memory, page, id, onGo, onOpenSpace } = props;
  const now = data.spaceId as SpaceId;
  return (
    <nav className="dk-bar" aria-label="Spaces and tasks" data-testid="desk-bar">
      {props.phone ? null : <div className="dk-bar__head"><span className="dk-bar__mark"><BrandMark /></span></div>}
      <button type="button" className="dk-bar__do" aria-current={page === 'new' && !id ? 'page' : undefined} onClick={() => onGo(now, 'new')} data-testid="desk-new"><Icon art="plus" />New task</button>
      <button type="button" className="dk-bar__do" aria-current={page === 'teammates' ? 'page' : undefined} onClick={() => onGo(now, 'teammates')} data-testid="desk-mates"><Icon art="people" />Teammates</button>
      <div className="dk-bar__spaces">
        {data.spaces.map((space) => {
          const current = space.id === now;
          const open = memory.isOpen(space.id) ?? current;
          const tree = here.tree.roots;
          return (
            <section key={space.id} aria-label={space.name} data-testid="desk-space" data-space={space.id}>
              <div className="dk-space" data-here={current || undefined}>
                <button type="button" className="dk-space__name" aria-expanded={open} onClick={() => memory.set(space.id, !open)}>
                  <span className="dk-turn" data-open={open || undefined}><Icon art="turn" size={12} /></span><span>{space.name}</span>
                  {current && tree.needs.length > 0 ? <span className="dk-count" data-waits="" title="Waits for you">{tree.needs.length}</span> : null}
                </button>
                <IconButton art="plus" label={`New task in ${space.name}`} onPress={() => onGo(space.id, 'new')} />
                <IconButton art="open" label={`Open ${space.name} in full`} onPress={() => onOpenSpace(space.id)} tag="desk-open-space" />
              </div>
              {!open ? null : current ? <SpaceTree {...props} spaceId={space.id} all={here} /> : <Elsewhere {...props} spaceId={space.id} />}
            </section>
          );
        })}
      </div>
    </nav>
  );
}

const Elsewhere = (props: BarProps & { spaceId: SpaceId }) => <SpaceTree {...props} all={useTasksElsewhere(props.data.seam, props.spaceId)} />;

function SpaceTree({ all, ...props }: BarProps & { spaceId: SpaceId; all: SpaceTasks }) {
  const { tree, tasks, ready, failed, load } = all;
  if (!ready) return <p className="dk-bar__note" role="status">{failed ? <>Could not be read. <button type="button" className="dk-link" onClick={() => void load()}>Try again</button></> : 'Reading the tasks.'}</p>;
  return (
    <>
      {tasks.size === 0 ? <p className="dk-bar__note">No tasks yet.</p> : GROUPS.map((group) => <Trees key={group} group={group} all={all} roots={tree.roots[group]} {...props} />)}
      <Chats {...props} seam={props.data.seam} />
    </>
  );
}

type RowsProps = BarProps & { spaceId: SpaceId; all: SpaceTasks };

const MORE: Readonly<Record<Group, string>> = { needs: 'more', working: 'more', look: 'more to look at', resting: 'more not running', done: 'done' };

function Trees({ group, roots, ...props }: RowsProps & { group: Group; roots: readonly DeskTask[] }) {
  const [limit, setLimit] = useState(SHOWN[group]);
  /* The task on the screen is always in the bar, whatever is cut. */
  const shown = roots.filter((task, n) => n < limit || holds(task, props));
  if (roots.length === 0) return null;
  return (
    <>
      {shown.length > 0 ? <ul data-group={group}>{shown.map((task) => <Row key={task.id} task={task} depth={0} {...props} />)}</ul> : null}
      {roots.length > shown.length ? <button type="button" className="dk-more" onClick={() => setLimit(limit + 25)}>{roots.length - shown.length} {MORE[group]}</button> : null}
    </>
  );
}

/** The task that is open stands in this tree. */
function holds(root: DeskTask, { id, all }: Pick<RowsProps, 'id' | 'all'>): boolean {
  for (let at = id ? all.tasks.get(id) : undefined, up = 0; at && up < 30; at = at.parentId ? all.tasks.get(at.parentId) : undefined, up += 1) if (at.id === root.id) return true;
  return false;
}

/** Something in it runs or asks, or is on the screen: such a tree is open until the person closes it. */
function lively(task: DeskTask, { all, id }: Pick<RowsProps, 'all' | 'id'>, depth = 0): boolean {
  return depth < 30 && (all.tree.kids.get(task.id) ?? []).some((kid) => kid.id === id || kid.group === 'needs' || kid.group === 'working' || lively(kid, { all, id }, depth + 1));
}

function Row({ task, depth, ...props }: RowsProps & { task: DeskTask; depth: number }) {
  const { all, memory, page, id, spaceId, onGo } = props;
  const kids = all.tree.kids.get(task.id) ?? [];
  const open = memory.isOpen(task.id) ?? lively(task, props);
  const current = id === task.id && page === 'tasks';
  const { more } = all;
  /* What is remembered as open came without its sub-tasks. */
  useEffect(() => { if (open) void more(task.id).catch(() => undefined); }, [open, more, task.id]);
  return (
    <li data-testid="desk-row" data-task={task.id}>
      <div className="dk-row" data-current={current || undefined} style={{ paddingInlineStart: `calc(${Math.min(depth, 8)} * var(--dk-step))` }}>
        <button type="button" className="dk-turn" data-open={open || undefined} aria-expanded={open} aria-label={`${open ? 'Close' : 'Open'} the sub-tasks of ${task.title}`} hidden={kids.length === 0} onClick={() => memory.set(task.id, !open)}><Icon art="turn" size={12} /></button>
        <button type="button" className="dk-row__main" aria-current={current ? 'page' : undefined} title={`${task.title}: ${task.word}`} onClick={() => onGo(spaceId, 'tasks', task.id)}>
          <Mark task={task} /><span className="dk-row__title">{task.title}</span><span className="dk-sr">{task.word}</span>
        </button>
        <IconButton art="plus" label={`Add a sub-task to ${task.title}`} onPress={() => onGo(spaceId, 'new', task.id)} tag="desk-add" />
      </div>
      {open && kids.length > 0 ? <ul>{kids.map((kid) => <Row key={kid.id} task={kid} depth={depth + 1} {...props} />)}</ul> : null}
    </li>
  );
}

/** Each state has a shape of its own, so none is told by its colour alone. */
function Mark({ task }: { task: DeskTask }): ReactNode {
  const { group, session } = task;
  const busy = group === 'working' && session !== null && !isOver(session) && session.status !== 'idle';
  return (
    <svg className="dk-mark" data-group={group} data-busy={busy || undefined} aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {group === 'needs' ? <><circle cx="8" cy="8" r="6.6" fill="currentColor" stroke="none" /><path d="M8 4.8v3.8M8 11.1v.01" stroke="var(--dk-bar-bg)" /></>
        : group === 'working' ? <><circle cx="8" cy="8" r="5.6" opacity=".35" /><path d="M8 2.4A5.6 5.6 0 0 1 13.6 8" /></>
        : group === 'look' ? <><circle cx="8" cy="8" r="5.6" /><circle cx="8" cy="8" r="2.2" fill="currentColor" stroke="none" /></>
        : group === 'done' ? <path d="m3.6 8.4 2.9 2.9 5.9-6.4" />
        : <circle cx="8" cy="8" r="5.6" strokeDasharray="2.2 2.6" />}
    </svg>
  );
}

/** The last chats of a Space. A chat is a talk without a task, and opens in the panel as one. */
function Chats({ seam, spaceId, page, id, memory, onGo }: { seam: Seam } & Omit<RowsProps, 'all' | 'data' | 'here' | 'onOpenSpace'>) {
  const key = `chats:${spaceId}`;
  const open = memory.isOpen(key) ?? page === 'chats';
  const [chats, setChats] = useState<readonly EntitySummary[] | null>(null);
  const [limit, setLimit] = useState(CHATS);
  useEffect(() => {
    if (!open) return;
    let closed = false;
    seam.query({ spaceId, kinds: ['chat'], sort: 'activityAt_desc', limit: 50 }).then((r) => { if (!closed) setChats(r.page.items); }, () => { if (!closed) setChats([]); });
    return () => { closed = true; };
  }, [seam, spaceId, open, id]);
  return (
    <div className="dk-chats">
      <button type="button" className="dk-space__name dk-chats__head" aria-expanded={open} onClick={() => memory.set(key, !open)}><span className="dk-turn" data-open={open || undefined}><Icon art="turn" size={12} /></span><span>Chats</span></button>
      {open && chats ? (
        <ul>
          {chats.length === 0 ? <li className="dk-bar__note">No chats yet.</li> : null}
          {chats.slice(0, limit).map((chat) => (
            <li key={chat.id}>
              <div className="dk-row" data-current={id === chat.id || undefined}>
                <span className="dk-turn" aria-hidden="true" />
                <button type="button" className="dk-row__main" aria-current={id === chat.id ? 'page' : undefined} title={chat.title} onClick={() => onGo(spaceId, 'chats', chat.id)}><Icon art="chat" size={14} /><span className="dk-row__title">{chat.title}</span></button>
              </div>
            </li>
          ))}
          {chats.length > limit ? <li><button type="button" className="dk-more" onClick={() => setLimit(limit + 25)}>{chats.length - limit} more</button></li> : null}
        </ul>
      ) : null}
    </div>
  );
}
