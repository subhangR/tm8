/**
 * THE TASK ITSELF, on one calm page: what it is, its POINTS, its sub-tasks and what was made. The points are the pieces of
 * work inside a task. Somebody who works on it adds one for each new thing it is given and ticks it when it is done, and
 * a person does the same here. What gets a session of its own is a sub-task and not a point. Every other field is on the
 * task's full page, one press away.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { isCollabError, type AcceptanceCriterion, type EntityDetail, type EntityId, type EntitySummary, type PatchTaskInput, type SpaceId, type WorkStatus } from '@tm8/contract';
import { past } from '../agents-board/agents';
import { Mic } from '../dictation';
import { Markdown } from '../kit';
import { createCoalescedTrigger } from '../views/event-refresh';
import type { HostedColumnBundle } from '../views/hostedEntityColumn';
import type { SymphonyTask, Tree } from './symphony-model';
import { NameNew } from './NameNew';
import { Icon, Long, Outputs } from './parts';
import type { Clear } from './clear';
import { Robot, RobotOf } from './Robot';

const STATUS: readonly { id: WorkStatus; name: string }[] = [
  { id: 'open', name: 'To do' }, { id: 'working', name: 'Working' }, { id: 'blocked', name: 'Blocked' }, { id: 'in_review', name: 'In review' }, { id: 'done', name: 'Done' }, { id: 'cancelled', name: 'Cancelled' },
];
const PRIORITY = [{ id: 'low', name: 'Low' }, { id: 'medium', name: 'Medium' }, { id: 'high', name: 'High' }, { id: 'urgent', name: 'Urgent' }] as const;

type Change = (now: Extract<EntityDetail['content'], { kind: 'task' }>) => Omit<PatchTaskInput, 'expectedVersion' | 'clientMutationId'>;

/** The task, read again when it changes. A change is made to what the task says at that moment, and once more when somebody was faster. */
function useTask({ data }: HostedColumnBundle, id: EntityId) {
  const { seam, reconcileCommand } = data;
  const [detail, setDetail] = useState<EntityDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    try { setDetail(await seam.entity(id)); setFailed(false); } catch { setFailed(true); }
  }, [seam, id]);
  useEffect(() => {
    void load();
    const trigger = createCoalescedTrigger({ quietMs: 300, maxWaitMs: 1_500, run: load });
    const stop = seam.onEvent((event) => { if (event.type === 'entity.upsert' && event.entity.id === id) trigger.note(); });
    return () => { stop(); trigger.dispose(); };
  }, [seam, id, load]);
  const change = useCallback(async (make: Change) => {
    for (let again = 0; ; again += 1) {
      const fresh = await seam.entity(id);
      if (fresh.content.kind !== 'task') throw new Error('This is not a task any more.');
      try {
        reconcileCommand(await seam.commands.patchTask(id, { clientMutationId: crypto.randomUUID(), expectedVersion: fresh.version, ...make(fresh.content) }));
        return load();
      } catch (error) {
        if (again >= 2 || !isCollabError(error) || error.code !== 'version_conflict') throw error;
      }
    }
  }, [seam, id, reconcileCommand, load]);
  return { detail, failed, load, change };
}

export function TaskPage({ task, tree, host, made, now, clear, busyOn, onOpenTask, onPeek, onStart, onChanged }: {
  task: SymphonyTask; tree: Tree; host: HostedColumnBundle; made: readonly EntitySummary[]; now: number; clear: Clear; busyOn(id: string): boolean;
  onOpenTask(id: EntityId): void; onPeek(id: EntityId, kind?: string): void; onStart(id: EntityId, under: EntityId | null): void; onChanged(): void;
}) {
  const { data, viewerMemberId } = host;
  const { detail, failed, load, change } = useTask(host, task.id);
  const [problem, setProblem] = useState<string | null>(null);
  const run = async (what: () => Promise<unknown>): Promise<boolean> => {
    setProblem(null);
    try { await what(); onChanged(); return true; } catch (error) { setProblem(String((error as { message?: string } | null)?.message ?? error)); return false; }
  };
  if (!detail || detail.content.kind !== 'task' || detail.state.kind !== 'task') {
    return <div className="dk-tp"><p className="dk-note" role="status">{failed ? <>tm8 could not read this task. <button type="button" className="dk-link" onClick={() => void load()}>Try again</button></> : 'Reading the task.'}</p></div>;
  }
  const { content, state } = detail;
  const kids = tree.kids.get(task.id) ?? [];
  return (
    <div className="dk-tp" data-testid="symphony-task-page">
      <div className="dk-tp__facts">
        <select aria-label="Status" value={state.status} onChange={(event) => void run(async () => {
          if (event.target.value === 'done') { await clear.done([task], { after: load, busyOn }); return; }
          data.reconcileCommand(await data.seam.commands.work(task.id, { clientMutationId: crypto.randomUUID(), status: event.target.value as WorkStatus }));
          await load();
        })}>
          {STATUS.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          {STATUS.some(({ id }) => id === state.status) ? null : <option value={state.status}>{state.status}</option>}
        </select>
        <select aria-label="Priority" value={state.priority} onChange={(event) => void run(() => change(() => ({ priority: event.target.value as PatchTaskInput['priority'] })))}>
          {PRIORITY.map(({ id, name }) => <option key={id} value={id}>{name} priority</option>)}
        </select>
        {state.assignees.map((who) => <span key={who.id} className="dk-tp__who">{who.isAgent ? <Robot id={who.id} name={who.displayName} size={22} /> : null}{who.displayName}</span>)}
      </div>
      {problem ? <p className="dk-told" role="alert">{problem}</p> : null}

      <Description text={content.description} onSave={(text) => run(() => change(() => ({ description: text })))} />
      <Points all={content.acceptanceCriteria} now={now} by={viewerMemberId ?? null} nameOf={(id) => data.members.find((one) => one.id === id)?.displayName ?? data.launch.teammates.find((one) => one.id === id)?.name ?? null}
        onChange={(make) => run(() => change((is) => ({ acceptanceCriteria: make(is.acceptanceCriteria) })))} />

      <Part title="Sub-tasks" count={kids.length || null}>
        <NameNew data={data} spaceId={data.spaceId as SpaceId} under={task.id} kind="task" stays={0} onMade={(id) => { if (id) onStart(id, task.id); }} />
        {kids.length === 0 ? null : (
          <ul className="dk-tp__kids">
            {kids.map((kid) => <li key={kid.id}><button type="button" onClick={() => onOpenTask(kid.id)}><RobotOf session={kid.session} size={22} /><span className="dk-row__title">{kid.title}</span><span className="dk-word" data-group={kid.group}>{kid.word}</span></button></li>)}
          </ul>
        )}
      </Part>
      {made.length > 0 ? <Part title="Made here" count={made.length}><Outputs all={made} data={data} onOpen={(e) => onPeek(e.id, e.kind)} /></Part> : null}
      <p className="dk-tp__rest"><button type="button" className="dk-link" onClick={() => onPeek(task.id, 'task')}>All fields, links, git and access</button></p>
    </div>
  );
}

function Part({ title, count, action, children }: { title: string; count?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return <section className="dk-part" aria-label={title}><header><h3>{title}</h3>{count ? <span className="dk-quiet">{count}</span> : null}<span className="dk-gap" />{action}</header>{children}</section>;
}

function Description({ text, onSave }: { text: string; onSave(text: string): Promise<boolean> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (draft === null || busy) return;
    setBusy(true);
    if (await onSave(draft)) setDraft(null);
    setBusy(false);
  };
  if (draft !== null) {
    return (
      <form className="dk-tp__edit" onSubmit={(event) => void save(event)}>
        <div className="dt-host dt-line">
          <textarea autoFocus data-keeps-draft aria-label="Description" value={draft} rows={Math.min(24, Math.max(6, draft.split('\n').length + 1))} onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) event.currentTarget.form?.requestSubmit(); }} />
          <Mic />
        </div>
        <p><button type="submit" className="dk-btn dk-btn--main" disabled={busy}>Save</button><button type="button" className="dk-btn" disabled={busy} onClick={() => setDraft(null)}>Cancel</button></p>
      </form>
    );
  }
  if (!text.trim()) return <p className="dk-tp__none"><button type="button" className="dk-link" onClick={() => setDraft('')}>Add a description</button></p>;
  return <div className="dk-tp__text"><Long text={text}><Markdown source={text} /></Long><button type="button" className="dk-link" onClick={() => setDraft(text)}>Edit</button></div>;
}

/** Of what is done, the last ones. */
const DONE_SHOWN = 5;

function Points({ all, now, by, nameOf, onChange }: {
  all: readonly AcceptanceCriterion[]; now: number; by: string | null; nameOf(id: string): string | null; onChange(make: (now: AcceptanceCriterion[]) => AcceptanceCriterion[]): Promise<boolean>;
}) {
  const [text, setText] = useState('');
  /* A press is seen at once. What the server says stands as soon as it has answered. */
  const [turning, setTurning] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const isDone = (one: AcceptanceCriterion) => turning.get(one.id) ?? one.done;
  const turn = async (one: AcceptanceCriterion) => {
    const done = !isDone(one);
    setTurning((was) => new Map(was).set(one.id, done));
    await onChange((is) => is.map((each) => {
      if (each.id !== one.id) return each;
      const { doneBy: _by, doneAt: _at, ...rest } = each;
      return done ? { ...rest, done, ...(by ? { doneBy: by as EntityId } : {}), doneAt: new Date().toISOString() } : { ...rest, done };
    }));
    setTurning((was) => { const next = new Map(was); next.delete(one.id); return next; });
  };
  const add = async (event: FormEvent) => {
    event.preventDefault();
    const said = text.trim();
    if (!said || busy) return;
    setBusy(true);
    if (await onChange((is) => [...is, { id: crypto.randomUUID(), text: said, done: false }])) setText('');
    setBusy(false);
    field.current?.focus();
  };
  const [allDone, setAllDone] = useState(false);
  const left = all.filter((one) => !isDone(one));
  // The one that was finished last stands last.
  const done = all.filter(isDone).sort((a, b) => (a.doneAt ?? '').localeCompare(b.doneAt ?? ''));
  const line = (one: AcceptanceCriterion) => (
    <li key={one.id} data-done={isDone(one) || undefined} data-testid="symphony-point">
      <button type="button" className="dk-point__box" role="checkbox" aria-checked={isDone(one)} aria-label={one.text} onClick={() => void turn(one)}>{isDone(one) ? <Icon art="done" size={13} /> : null}</button>
      <span className="dk-point__text">{one.text}</span>
      {isDone(one) && one.doneAt ? <span className="dk-quiet">{[one.doneBy ? nameOf(one.doneBy) : null, past(Date.parse(one.doneAt), now)].filter(Boolean).join(', ')}</span> : null}
      <button type="button" className="dk-point__off" aria-label={`Remove: ${one.text}`} title="Remove" onClick={() => void onChange((is) => is.filter((each) => each.id !== one.id))}><Icon art="close" size={11} /></button>
    </li>
  );
  return (
    <Part title="Points" count={all.length > 0 ? `${done.length} of ${all.length} done` : null}>
      {all.length > 0 ? <div className="dk-points__bar" aria-hidden="true"><span style={{ width: `${(done.length / all.length) * 100}%` }} /></div> : null}
      {left.length > 0 ? <ul className="dk-points">{left.map(line)}</ul> : null}
      <form className="dk-points__add" onSubmit={(event) => void add(event)}>
        <Icon art="plus" size={14} />
        <input ref={field} value={text} readOnly={busy} maxLength={500} aria-label="Add a point" placeholder={all.length > 0 ? 'Add a point' : 'Add a point: one thing to do in this task'} onChange={(event) => setText(event.target.value)} data-testid="symphony-point-add" />
      </form>
      {done.length > 0 ? <ul className="dk-points">{(allDone ? done : done.slice(-DONE_SHOWN)).map(line)}</ul> : null}
      {done.length > DONE_SHOWN ? <button type="button" className="dk-link dk-points__rest" aria-expanded={allDone} onClick={() => setAllDone(!allDone)}>{allDone ? 'Show fewer' : `${done.length - DONE_SHOWN} more done`}</button> : null}
    </Part>
  );
}
