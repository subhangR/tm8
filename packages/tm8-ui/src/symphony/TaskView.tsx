/**
 * A TASK, AS WHAT MATTERS OF IT. The session works in the background. What it made stands on top, then what happened, then
 * what it asks, and at the end a field to write to it: a message on a task reaches the session that works on it. The
 * session itself and all details of the task are one press away, over this page.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { AttentionRequest, DurableWorkspaceEvent, EntityId, EntitySummary, MessageView, SpaceId } from '@tm8/contract';
import type { Seam } from '../data/seam';
import { doing, isOver, past, whoOf } from '../agents-board/agents';
import { useWork, type WorkReads } from '../agents-board/reads';
import { RequestCard, useAttentionOptional, type NeedsYouDoors } from '../attention';
import { Markdown } from '../kit';
import { AsOf } from '../kit/AsOf';
import { useMobileSurface } from '../mobile';
import type { EmbeddedChrome } from '../panels/EntityDetailPanel';
import type { Clear } from './clear';
import { ofSpace, useKept } from '../data/kept';
import { asideOf } from './later';
import { absTime, useNow } from '../kit/time';
import { isSendKey, useEnterSends } from '../rich-input/enterSends';
import { useLastWords } from '../transcript/last-words';
import { createCoalescedTrigger } from '../views/event-refresh';
import { HostedEntityColumn, type HostedColumnBundle } from '../views/hostedEntityColumn';
import { asksOf, momentsOf, OUTPUT_KINDS, type SymphonyTask, type Tree } from './symphony-model';
import { TaskPage } from './TaskPage';
import { readOutputs } from './outputs';
import { Robot, RobotOf } from './Robot';
import { Icon, IconButton, Long, Outputs } from './parts';

interface Page { messages: readonly MessageView[]; subtasks: readonly EntitySummary[]; made: readonly EntitySummary[] }
const NOTHING: Page = { messages: [], subtasks: [], made: [] };
const MESSAGES = 60;

/** Something that can change what stands here. */
function touches(event: DurableWorkspaceEvent, taskId: string, sessionId: string | null): boolean {
  switch (event.type) {
    case 'message.created': case 'message.updated': case 'message.deleted': return event.anchorId === taskId;
    case 'entity.upsert': case 'entity.deleted':
      return event.entity.id === taskId || event.entity.parentId === taskId || (OUTPUT_KINDS as readonly string[]).includes(event.entity.kind);
    case 'edge.upsert': case 'edge.deleted': return [event.edge.source.id, event.edge.target.id].some((id) => id === taskId || id === sessionId);
    case 'session.talk_changed': case 'session.process_changed': case 'session.outcome_changed': return event.sessionId === sessionId;
    default: return false;
  }
}

const keyOf = (spaceId: string, taskId: string): string => ofSpace(spaceId, `task/${taskId}`);

async function readPage(seam: Seam, spaceId: SpaceId, taskId: EntityId, sessionId: EntityId | null): Promise<Page> {
  const quiet = <T,>(ask: Promise<T>, none: T): Promise<T> => ask.catch(() => none);
  /* The conversation is the page. The rest is beside it: when one of these cannot be read, the others still stand. */
  const [messages, subtasks, made] = await Promise.all([
    seam.messages(taskId, { order: 'newest', limit: MESSAGES }),
    quiet(seam.children(taskId, { limit: 100 }).then((p) => p.items), []),
    quiet(readOutputs(seam, spaceId, taskId, sessionId), []),
  ]);
  return { messages: messages.items, subtasks, made };
}

/** The pointer rests on a row, so its page is probably next. What was kept of it is shown anyway, so that is not read for it. */
export function readAhead({ seam, kept }: HostedColumnBundle['data'], spaceId: SpaceId, task: SymphonyTask): void {
  const key = keyOf(spaceId, task.id);
  if (!kept || kept.has(key)) return;
  void readPage(seam, spaceId, task.id, (task.session?.id ?? null) as EntityId | null).then((page) => kept.put(key, page, { disk: false }), () => undefined);
}

function useTaskPage(host: HostedColumnBundle, taskId: EntityId, sessionId: EntityId | null): { page: Page; ready: boolean; /** It is from last time, and from when. */ asOf: number | null; failed: boolean; again(): void } {
  const { seam, spaceId, kept } = host.data;
  const key = keyOf(spaceId, taskId);
  const last = useKept<Page>(kept, key);
  const [state, setState] = useState<{ page: Page; ready: boolean; failed: boolean }>({ page: NOTHING, ready: false, failed: false });
  const read = useCallback(() => readPage(seam, spaceId, taskId, sessionId), [seam, spaceId, taskId, sessionId]);

  const run = useRef<() => void>(() => undefined);
  useEffect(() => {
    let closed = false;
    const trigger = createCoalescedTrigger({ quietMs: 500, maxWaitMs: 3_000, run: () => load() });
    const load = async () => {
      try {
        const page = await read();
        if (closed) return;
        kept?.put(key, page);
        setState({ page, ready: true, failed: false });
      } catch {
        if (!closed) setState((now) => ({ ...now, failed: true }));
      }
    };
    run.current = () => void load();
    void load();
    const stop = seam.onEvent((event) => { if (touches(event, taskId, sessionId)) trigger.note(); });
    return () => { closed = true; stop(); trigger.dispose(); };
  }, [read, seam, taskId, sessionId, kept, key]);
  const again = () => run.current();
  return !state.ready && last ? { page: last.data, ready: true, asOf: last.at, failed: state.failed, again } : { ...state, asOf: null, again };
}

export interface TaskViewProps {
  task: SymphonyTask;
  /** For its sub-tasks. */
  tree: Tree;
  host: HostedColumnBundle;
  reads: WorkReads;
  doors: NeedsYouDoors;
  /** Its place among the sessions of the page. Zero: it has none. */
  place: { at: number; of: number };
  onStep(by: 1 | -1): void;
  onOpenTask(id: EntityId): void;
  /** Shows something of it in a dialog, over the task. */
  onPeek(id: EntityId, kind?: string): void;
  onSubTask(): void;
  onBringBack(sessionId: string): Promise<unknown>;
  onChanged(): void;
  clear: Clear;
  busyOn(id: string): boolean;
  /** It was archived, so there is nothing here any more. */
  onGone(): void;
}

export function TaskView({ task, tree, host, reads, doors, place, onStep, onOpenTask, onPeek, onSubTask, onBringBack, onChanged, clear, busyOn, onGone }: TaskViewProps) {
  const { data } = host;
  const { session } = task;
  const { oneSurface } = useMobileSurface();
  const { page, ready, asOf, failed, again } = useTaskPage(host, task.id, session?.id as EntityId ?? null);
  /* One task, three ways to look at it. What matters of it comes first. */
  const [look, setLook] = useState<'timeline' | 'session' | 'details'>('timeline');
  /* Where the session puts its own controls: into the row of the task, and not in a head of its own. A phone has no room for that. */
  const slotted = look === 'session' && !oneSurface;
  const [stats, setStats] = useState<HTMLElement | null>(null);
  const [kind, setKind] = useState<HTMLElement | null>(null);
  const [verbs, setVerbs] = useState<HTMLElement | null>(null);
  const chrome = useMemo<EmbeddedChrome>(() => ({ verbsSlot: verbs, kindSlot: kind, statsSlot: stats, commonVerbsSlot: null, menuSlot: null, dangerSlot: null, omitFooter: true }), [verbs, kind, stats]);
  const [problem, setProblem] = useState<string | null>(null);
  const now = useNow();
  const does = useWork(reads.doing, null, reads.onStep).data;
  const attention = useAttentionOptional();
  const asks = useMemo(() => {
    const all = new Map<string, AttentionRequest>();
    for (const { requests } of attention?.queue('all', 'all') ?? []) for (const r of requests) all.set(r.id, r);
    return asksOf([...all.values()], task.id, session?.id).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  }, [attention, task.id, session?.id]);
  const moments = useMemo(() => momentsOf(page.messages, page.subtasks, session), [page, session]);

  const inDialog = useMemo<NeedsYouDoors>(() => ({ ...doors, openEntity: onPeek }), [doors, onPeek]);

  const over = session ? isOver(session) : false;
  const live = session && !over && !task.was;
  /* What the session says goes on while the task itself stands still, so it is read by itself. */
  const { words, known } = useLastWords(data.seam, session?.id as EntityId ?? null, live === true);

  /* It opens at its end, where the newest stands, and stays there while the reader is there. */
  const scroller = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  useLayoutEffect(() => {
    const box = scroller.current;
    if (box && atEnd.current) box.scrollTop = box.scrollHeight;
  }, [moments, asks.length, words, ready]);

  const act = async (what: () => Promise<unknown>) => {
    setProblem(null);
    try { await what(); onChanged(); } catch (error) { setProblem(String((error as { message?: string } | null)?.message ?? error)); }
  };

  return (
    <section className="dk-task" aria-label={task.title} data-testid="symphony-task" data-task={task.id}>
      {/* ONE ROW, whichever way the task is looked at: what is below it is what the person came for. The session hands its
          controls and its context reading into it, so its terminal begins right under it. */}
      <header className="dk-task__head" data-look={look}>
        <IconButton art="back" label="Previous session (←)" off={place.of < 2} onPress={() => onStep(-1)} tag="symphony-previous" />
        <IconButton art="next" label="Next session (→)" off={place.of < 2} onPress={() => onStep(1)} tag="symphony-next" />
        <RobotOf session={session} size={22} />
        <h2 title={task.title}>{task.title}</h2>
        <span className="dk-word" data-group={task.was ? undefined : task.group}>{task.word}</span>
        {task.points.of > 0 ? <button type="button" className="dk-quiet dk-head-points" title="Points done" onClick={() => setLook('details')} data-testid="symphony-points">{task.points.done} of {task.points.of}</button> : null}
        <span className="dk-gap" />
        {slotted ? <><div className="dk-slot dk-slot--stats" ref={setStats} /><div className="dk-slot dk-slot--kind" ref={setKind} /><div className="dk-slot dk-slot--verbs" ref={setVerbs} /></> : null}
        <div className="dk-looks" role="group" aria-label="How to see this task">
          <button type="button" aria-pressed={look === 'timeline'} title="Timeline" aria-label="Timeline" onClick={() => setLook('timeline')} data-testid="symphony-timeline"><Icon art="time" /></button>
          {session ? <button type="button" aria-pressed={look === 'session'} title="Session" aria-label="Session" onClick={() => setLook('session')} data-testid="symphony-session"><Icon art="terminal" /></button> : null}
          <button type="button" aria-pressed={look === 'details'} title="The task" aria-label="The task" onClick={() => setLook('details')} data-testid="symphony-details"><Icon art="details" /></button>
        </div>
        <IconButton art="plus" label="Add a sub-task" onPress={onSubTask} tag="symphony-subtask-new" />
        <IconButton art="archive" label="Archive" off={clear.busy || task.was === true} onPress={() => void clear.archive([task]).then(() => { if (asideOf(data.nodeKey).getState().gone.has(task.id)) onGone(); })} tag="symphony-archive" />
        {task.group !== 'done' ? <button type="button" className="dk-btn" disabled={clear.busy || task.was} onClick={() => void clear.done([task], { busyOn })} data-testid="symphony-done">Mark done</button>
          : <button type="button" className="dk-btn" disabled={clear.busy || task.was} onClick={() => void clear.back(task)} data-testid="symphony-reopen">Open again</button>}
      </header>
      <AsOf at={asOf} failed={failed} onAgain={again} note="dk-note dk-task__told" />
      {problem ? <p className="dk-told dk-task__told" role="alert">{problem}</p> : null}

      {look === 'details' ? <TaskPage task={task} tree={tree} host={host} made={page.made} now={now} clear={clear} busyOn={busyOn} onOpenTask={onOpenTask} onPeek={onPeek} onSubTask={onSubTask} onChanged={onChanged} /> : null}
      {look === 'session' && session ? (
        <div className="dk-hosted" data-testid="symphony-look" data-look={look}>
          <HostedEntityColumn {...host} key={look} entityId={session.id as EntityId} omitConnectors embeddedChrome={slotted ? chrome : null} onOpenEntity={(id) => onPeek(id)} onClose={() => setLook('timeline')} />
        </div>
      ) : null}
      <div className="dk-task__scroll" hidden={look !== 'timeline'} ref={scroller} onScroll={(event) => { const b = event.currentTarget; atEnd.current = b.scrollHeight - b.scrollTop - b.clientHeight < 60; }}>
        {session ? <p className="dk-task__line"><span>{whoOf(session)}</span>{live && task.group !== 'done' ? <span className="dk-quiet">{doing(session, now, does?.get(session.id))}</span> : null}</p> : null}
        <Outputs all={page.made} data={data} onOpen={(e) => onPeek(e.id, e.kind)} />
        {!ready ? <p className="dk-note" role="status">{failed ? <>tm8 could not read this task. <button type="button" className="dk-link" onClick={again}>Try again</button></> : 'Reading the task.'}</p> : null}
        <ol className="dk-moments">
          {moments.map((m) => (m.type === 'session' ? <li key={m.id} className="dk-event"><span>{m.words}</span><Ago at={m.at} now={now} /></li>
            : m.type === 'task' ? <SubTask key={m.id} task={m.task} now={now} onOpen={() => onOpenTask(m.task.id)} />
            : <Said key={m.id} message={m.message} mine={m.message.createdBy.id === host.viewerMemberId} now={now} runsOn={session && m.message.createdBy.id === session.teammate?.id ? session.model : null} onOpen={onPeek} />))}
        </ol>
        {ready && known && moments.length === 0 && !words ? <p className="dk-note">Nothing has happened here yet.</p> : null}
        {words ? (
          <section className="dk-last" aria-label="Last words of the session">
            <p className="dk-quiet">{live ? 'Last said in the session' : 'The last words of the session'}{words.at ? <>, <Ago at={words.at} now={now} /></> : null}</p>
            <Long text={words.text}><Markdown source={words.text} /></Long>
          </section>
        ) : null}
        {asks.map((request, n) => (
          <RequestCard key={request.id} request={request} noun="task" above={n > 0 ? asks[n - 1]!.id : ''} gone={false} {...(session ? { onPageOf: session.id } : {})} doors={inDialog} onAnswered={onChanged} />
        ))}
      </div>

      {look !== 'timeline' ? null : <Reply key={task.id} data={data} taskId={task.id} hears={live ? session.teammate?.title ?? 'the session' : null} sure={!task.was}
        onBringBack={session && over && !task.was && session.outcome !== 'completed' ? () => act(() => onBringBack(session.id)) : undefined} onSent={() => { atEnd.current = true; again(); }} />}
    </section>
  );
}

const Ago = ({ at, now }: { at: string; now: number }) => <time className="dk-quiet" dateTime={at} title={absTime(Date.parse(at))}>{past(Date.parse(at), now)}</time>;

function SubTask({ task, now, onOpen }: { task: EntitySummary; now: number; onOpen(): void }) {
  const status = task.state.kind === 'task' ? task.state.status.replace('_', ' ') : '';
  return (
    <li className="dk-sub"><button type="button" onClick={onOpen} data-testid="symphony-subtask"><span className="dk-quiet">Sub-task</span><strong>{task.title}</strong><span className="dk-quiet">{status}</span></button><Ago at={task.createdAt} now={now} /></li>
  );
}

function Said({ message, mine, now, runsOn, onOpen }: { message: MessageView; mine: boolean; now: number; /** The model of the session, when the one that works here wrote it: then it is the same robot as above. */ runsOn: string | null; onOpen(id: EntityId, kind?: string): void }) {
  const { body, attachments } = message.content;
  const author = message.createdBy;
  return (
    <li className="dk-said" data-mine={mine || undefined} data-testid="symphony-message">
      <p className="dk-said__who">{author.isAgent || author.kind === 'team_member' ? <Robot id={author.id} name={author.displayName} size={22} model={runsOn} /> : null}<strong>{mine ? 'You' : message.createdBy.displayName}</strong><Ago at={message.createdAt} now={now} />{message.replyCount > 0 ? <span className="dk-quiet">{message.replyCount === 1 ? '1 reply' : `${message.replyCount} replies`}</span> : null}</p>
      <Long text={body}><Markdown source={body} onOpenEntity={(id) => onOpen(id as EntityId)} /></Long>
      {attachments.length > 0 ? <p>{attachments.map((file) => <button key={file.fileEntityId} type="button" className="dk-link" onClick={() => onOpen(file.fileEntityId, 'file')}>{file.name}</button>)}</p> : null}
    </li>
  );
}

const unsent = new Map<string, string>();
function Reply({ data, taskId, hears, sure, onBringBack, onSent }: {
  data: HostedColumnBundle['data']; taskId: EntityId; hears: string | null; /** Whether a session runs on it is known. */ sure: boolean; onBringBack?: (() => void) | undefined; onSent(): void;
}) {
  const [words, setWords] = useState(() => unsent.get(taskId) ?? '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const sends = useEnterSends();
  useEffect(() => { if (words) unsent.set(taskId, words); else unsent.delete(taskId); }, [taskId, words]);
  useEffect(() => { const box = field.current; if (box) { box.style.height = 'auto'; box.style.height = `${Math.min(box.scrollHeight, 200)}px`; } }, [words]);
  const send = async (event: FormEvent) => {
    event.preventDefault();
    const body = words.trim();
    if (!body || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await data.postMessage({ clientMutationId: crypto.randomUUID(), anchorIds: [taskId], body });
      setWords((now) => (now.trim() === body ? '' : now));
      onSent();
    } catch (error) { setProblem(String((error as { message?: string } | null)?.message ?? error)); } finally { setBusy(false); field.current?.focus(); }
  };
  return (
    <form className="dk-reply" onSubmit={(event) => void send(event)}>
      {problem ? <p className="dk-told" role="alert">{problem}</p> : null}
      {hears || !sure ? null : <p className="dk-note">No session is running on this, so your words are only kept here.{onBringBack ? <> <button type="button" className="dk-link" onClick={onBringBack}>Bring the session back</button></> : null}</p>}
      <div className="dk-reply__row">
        <textarea ref={field} rows={1} data-keeps-draft value={words} aria-label="Reply" placeholder={hears ? `Write to ${hears}` : 'Write on this task'} enterKeyHint={sends ? 'send' : 'enter'}
          onChange={(event) => setWords(event.target.value)}
          onKeyDown={(event) => { if (isSendKey(event, sends)) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} data-testid="symphony-reply" />
        <button type="submit" className="dk-btn dk-btn--main" disabled={busy || !words.trim()}>Send</button>
      </div>
    </form>
  );
}
