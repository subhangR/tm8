/**
 * ALL THE WORK, ON THE RIGHT: what waits for the person, what runs now with its helpers under it, what is still to do, what
 * runs on a schedule and what ended lately. The facts are the agents board's (`agents-board/`) and two plain lists. A row
 * opens its own tab. The one thing written here is a new task, and no agent starts on it.
 */
import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useStore } from 'zustand';
import type { AgentsBoard, EntityId, EntitySummary, SpaceId } from '@tm8/contract';
import { askingOf, became, doing, endedOf, isOver, nameOf, overAt } from '../agents-board/agents';
import type { Doing } from '../agents-board/port';
import { useWork, type WorkReads } from '../agents-board/reads';
import { newEntityInput } from '../authoring';
import {
  KindIcon, loopFacts, OPEN_TASK_STATUSES, OVERVIEW_LOOP_KIND, OVERVIEW_SESSION_KIND, OVERVIEW_TASK_KIND, taskFacts, type RowTone,
} from '../domain';
import { ageLabel, shortDate, clockTime, dayLabel, useNow } from '../kit/time';
import { VectorIcon } from '../kit/VectorIcon';
import { useShellFrame } from '../tab-workspace/view/context';
import { useRecentOf } from '../tab-workspace/view/useRecentOf';
import { overviewStore } from './store';

const VIEWS = [
  { id: 'all', label: 'All' }, { id: 'sessions', label: 'Sessions' }, { id: 'tasks', label: 'Tasks' },
  { id: 'helpers', label: 'Subagents' }, { id: 'scheduled', label: 'Scheduled' },
] as const;
type View = (typeof VIEWS)[number]['id'];

const CLOSE_ART = ['M4 4l8 8', 'M12 4l-8 8'];
const SEARCH_ART = ['M7 11.4a4.4 4.4 0 1 0 0-8.8 4.4 4.4 0 0 0 0 8.8z', 'M10.3 10.3 13.4 13.4'];
const PLUS_ART = ['M8 3.2v9.6', 'M3.2 8h9.6'];
const SEND_ART = ['M8 13V3.4', 'M4 7.2 8 3.2l4 4'];
const CHEVRON_ART = ['M5.5 6.5 8 9l2.5-2.5'];
/** What a group shows before "Show all". */
const FIRST = 8;
const TASKS = 60;

interface Item {
  id: string;
  title: string;
  tone: RowTone;
  /** The state in one or two words, in its own colour. */
  word?: string | undefined;
  says?: string | undefined;
  at?: string | null | undefined;
  place?: string | undefined;
  /** What hangs under it: its helpers and the task it is on. */
  under?: ReactNode;
  /** Every word the search looks at. */
  words: string;
}

const NO_BOARD: AgentsBoard | null = null;

export function OverviewPanel() {
  const { gate } = useShellFrame();
  return gate.home?.agents ? <WithAgents reads={gate.home.agents} /> : <Overview board={NO_BOARD} known={null} reads={null} failed={false} />;
}

function WithAgents({ reads }: { reads: WorkReads }) {
  const board = useWork(reads.board, null, reads.onMoved);
  const known = useWork(reads.doing, null, reads.onStep).data;
  return <Overview board={board.data} known={known} reads={reads} failed={board.failure !== null && board.data === null} />;
}

/** When a loop runs next: a time today, a day and a time later. */
function nextRun(at: string, now: number): string {
  const day = dayLabel(at, now);
  return day === 'Today' ? `Next at ${clockTime(at)}` : `Next on ${shortDate(at, now)}`;
}

function Overview({ board, known, reads, failed }: {
  board: AgentsBoard | null; known: ReadonlyMap<string, Doing> | null; reads: WorkReads | null; failed: boolean;
}) {
  const { gate } = useShellFrame();
  const now = useNow();
  const [view, setView] = useState<View>('all');
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const tasks = useRecentOf(OVERVIEW_TASK_KIND, TASKS, OPEN_TASK_STATUSES);
  const loops = useRecentOf(OVERVIEW_LOOP_KIND, TASKS);
  const viewerId = gate.home?.viewerId ?? '';

  const groups = useMemo(() => {
    const sessions = board?.sessions ?? [];
    const asking = askingOf(sessions, viewerId, now);
    const waiting = new Set(asking.map(({ session }) => session.id));
    const under = (s: (typeof sessions)[number]) => {
      const helpers = known?.get(s.id)?.helpers ?? 0;
      return s.task || (reads && helpers > 0) ? (
        <>
          {s.task ? <Under kind={OVERVIEW_TASK_KIND} label={s.task.title ?? 'Its task'} open={s.task.id} /> : null}
          {reads && helpers > 0 ? <Helpers sessionId={s.id} reads={reads} /> : null}
        </>
      ) : undefined;
    };
    const base = (s: (typeof sessions)[number]) => ({
      id: s.id, title: nameOf(s), place: s.project?.title ?? undefined, under: under(s),
      words: [s.title, s.task?.title, s.project?.title, s.teammate?.title].join(' '),
    });
    const needs: Item[] = asking.map(({ session, ask }) => ({ ...base(session), tone: 'wait', word: 'Needs input', says: ask.words, at: ask.at }));
    const working: Item[] = sessions.filter((s) => !isOver(s) && !waiting.has(s.id))
      .map((s) => ({ ...base(s), tone: s.status === 'idle' ? 'todo' : 'run', word: s.status === 'idle' ? 'Waiting' : 'Working', says: doing(s, now, known?.get(s.id)), at: s.statusSince }));
    const ended: Item[] = (board ? endedOf(board) : []).filter((s) => !waiting.has(s.id))
      .map((s) => ({ ...base(s), under: undefined, tone: 'done', says: became(s, now), at: new Date(overAt(s)).toISOString() }));
    const held = new Set(sessions.filter((s) => !isOver(s)).flatMap((s) => (s.task ? [s.task.id] : [])));
    const todo: (Item & { held: boolean })[] = (tasks ?? []).flatMap((task: EntitySummary) => {
      const facts = taskFacts(task);
      return facts ? [{ id: task.id, title: task.title, tone: facts.tone, word: facts.word, says: facts.steps ?? task.excerpt, at: task.activityAt, words: task.title, held: held.has(task.id) }] : [];
    });
    const scheduled: Item[] = (loops ?? []).flatMap((loop) => {
      const facts = loopFacts(loop);
      return facts ? [{
        id: loop.id, title: loop.title, words: loop.title, at: null, tone: facts.error ? 'block' : facts.on ? 'run' : 'todo',
        word: facts.error ? 'Last run failed' : facts.on ? 'On' : 'Off', says: facts.on && facts.nextRunAt ? nextRun(facts.nextRunAt, now) : undefined,
      }] : [];
    });
    return { needs, working, ended, todo, scheduled };
  }, [board, known, reads, tasks, loops, viewerId, now]);

  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = <T extends Item>(items: readonly T[]): T[] => items.filter((item) => words.every((word) => item.words.toLowerCase().includes(word)));
  const withHelpers = (items: readonly Item[]) => items.filter((item) => (known?.get(item.id)?.helpers ?? 0) > 0);
  const shown: { id: string; label: string; items: Item[]; folded?: boolean }[] = ({
    all: [
      { id: 'needs', label: 'Needs you', items: groups.needs },
      { id: 'working', label: 'Working now', items: groups.working },
      { id: 'todo', label: 'To do', items: groups.todo.filter((task) => !task.held) },
      { id: 'ended', label: 'Ended lately', items: groups.ended, folded: true },
    ],
    sessions: [
      { id: 'needs', label: 'Needs you', items: groups.needs },
      { id: 'working', label: 'Working now', items: groups.working },
      { id: 'ended', label: 'Ended lately', items: groups.ended },
    ],
    tasks: [
      { id: 'moving', label: 'In progress', items: groups.todo.filter((task) => task.tone !== 'todo') },
      { id: 'todo', label: 'To do', items: groups.todo.filter((task) => task.tone === 'todo') },
    ],
    helpers: [{ id: 'helpers', label: 'Sessions with subagents at work', items: withHelpers([...groups.needs, ...groups.working]) }],
    scheduled: [{ id: 'scheduled', label: 'On a schedule', items: groups.scheduled }],
  } satisfies Record<View, { id: string; label: string; items: Item[]; folded?: boolean }[]>)[view]
    .map((group) => ({ ...group, items: found(group.items) })).filter((group) => group.items.length > 0);

  const reading = view === 'scheduled' ? loops === undefined : view === 'tasks' ? tasks === undefined : reads !== null && board === null && !failed;
  const nothing = words.length > 0 ? 'Nothing matches these words.' : {
    all: 'No work yet. Add a task above, or start a chat.', sessions: 'No agent has worked here lately.', tasks: 'No open tasks.',
    helpers: 'No subagents are working now. They show here while a session uses them.', scheduled: 'Nothing runs on a schedule.',
  }[view];

  return (
    <aside className="ov-panel" aria-label="Tasks" data-testid="overview-panel">
      <header className="ov-head">
        <h2>Tasks</h2>
        <button type="button" className="tws-icon-btn" aria-label="Close" title="Close" onClick={() => overviewStore.getState().setOpen(false)}>
          <VectorIcon paths={CLOSE_ART} size={16} />
        </button>
      </header>
      <div className="ov-bar">
        <div className="ov-views" role="group" aria-label="What to show">
          {VIEWS.map(({ id, label }) => <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}>{label}</button>)}
        </div>
        <button type="button" className="tws-icon-btn" aria-label="Search" title="Search" aria-pressed={searching}
          onClick={() => { setSearching(!searching); setQuery(''); }}>
          <VectorIcon paths={SEARCH_ART} size={16} />
        </button>
      </div>
      {searching ? <input className="ov-search" type="search" aria-label="Search this list" placeholder="Search this list" autoFocus value={query} onChange={(e) => setQuery(e.target.value)} /> : null}
      {view === 'all' || view === 'tasks' ? <AddTask /> : null}
      <div className="ov-list">
        {failed && view !== 'tasks' && view !== 'scheduled' ? <p className="ov-note" role="alert">The sessions could not be loaded. They are asked for again every minute.</p> : null}
        {shown.map((group) => <Group key={`${view}:${group.id}`} {...group} now={now} />)}
        {shown.length === 0 && !(failed && view !== 'tasks') ? <p className="ov-note" role="status">{reading ? 'Loading…' : nothing}</p> : null}
      </div>
    </aside>
  );
}

const useOpen = () => {
  const { gate } = useShellFrame();
  return (id: string) => gate.navigateView({ view: 'tabs', tab: id as EntityId });
};

function Group({ label, items, folded = false, now }: { label: string; items: readonly Item[]; folded?: boolean; now: number }) {
  const open = useOpen();
  const [shut, setShut] = useState(folded);
  const [all, setAll] = useState(false);
  return (
    <section className="ov-group">
      <button type="button" className="ov-group__head" aria-expanded={!shut} onClick={() => setShut(!shut)}>
        {label} <span>· {items.length}</span><VectorIcon paths={CHEVRON_ART} size={13} />
      </button>
      {shut ? null : (
        <ul>
          {(all ? items : items.slice(0, FIRST)).map((item) => (
            <li key={item.id} data-tone={item.tone}>
              <button type="button" className="ov-row" onClick={() => open(item.id)}>
                <span className="ov-ring" aria-hidden />
                <span className="ov-row__title">{item.title}</span>
                {item.at ? <time className="ov-row__time">{ageLabel(item.at, now)}</time> : null}
                <span className="ov-row__says">
                  {item.word ? <b>{item.word}</b> : null}{item.word && item.says ? ' · ' : null}{item.says}
                </span>
                {item.place ? <span className="ov-row__place">{item.place}</span> : null}
              </button>
              {item.under ? <div className="ov-under">{item.under}</div> : null}
            </li>
          ))}
        </ul>
      )}
      {!shut && !all && items.length > FIRST ? <button type="button" className="ov-more" onClick={() => setAll(true)}>Show all {items.length}</button> : null}
    </section>
  );
}

function Under({ kind, label, says, open: id }: { kind: string; label: string; says?: string | undefined; open: string }) {
  const open = useOpen();
  return (
    <button type="button" className="ov-under__row" onClick={() => open(id)}>
      <KindIcon kind={kind} size={14} /><span>{label}{says ? <small>{says}</small> : null}</span>
    </button>
  );
}

/** The helpers inside one session, by name and with their last step. A press opens the session they work in. */
function Helpers({ sessionId, reads }: { sessionId: string; reads: WorkReads }) {
  const helpers = useWork(reads.inside, sessionId, reads.onStep).data?.helpers ?? [];
  return <>{helpers.map((helper) => <Under key={helper.key} kind={OVERVIEW_SESSION_KIND} label={helper.name ?? 'Subagent'} says={helper.step?.words} open={sessionId} />)}</>;
}

function AddTask() {
  const { gate } = useShellFrame();
  const [title, setTitle] = useState('');
  const [state, setState] = useState<'idle' | 'saving' | 'failed'>('idle');
  const add = async (event: FormEvent) => {
    event.preventDefault();
    const words = title.trim();
    const { seam, spaceId } = gate.data;
    if (!words || state === 'saving' || !spaceId) return;
    setState('saving');
    try {
      gate.data.reconcileCommand(await seam.commands.createEntity(newEntityInput(spaceId as SpaceId, OVERVIEW_TASK_KIND, words, null)));
      setTitle('');
      setState('idle');
    } catch {
      setState('failed');
    }
  };
  return (
    <form className="ov-add" onSubmit={(event) => void add(event)}>
      <VectorIcon paths={PLUS_ART} size={15} />
      <input aria-label="Add a task" placeholder="Add a task" value={title} onChange={(e) => { setTitle(e.target.value); setState('idle'); }} />
      <button type="submit" aria-label="Save the task" title="Save the task" disabled={!title.trim() || state === 'saving'}><VectorIcon paths={SEND_ART} size={15} /></button>
      {state === 'failed' ? <p role="alert">The task was not saved. Press the arrow to try again.</p> : null}
    </form>
  );
}
