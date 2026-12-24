/**
 * WORK V2: THE PAGE. Chats on the left, the coordinator chat or an opened task
 * in the centre, and one nested tree of the work on the right.
 *
 * ROUTE-ONLY, like Board v2: it is reached at `/work-v2` and from the command
 * palette, and it changes nothing about Work, the board or any other page.
 * Everything it shows comes from the same reads those pages use.
 *
 * Three depths, so a row is never more than it has to be:
 *   a row      one line, the status as a word, a second line only when live;
 *   a peek     the question and the way to answer it, beside the tree;
 *   the centre the task with its session, its updates and its terminal.
 */
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import type { AttentionRequest, EntityId, EntitySummary, SpaceId } from '@tm8/contract';
import { RequestCard, useAttention, type NeedsYouDoors } from '../attention';
import { BoardEntityColumn } from '../board-v2/BoardEntityColumn';
import { ChatHomeSurface } from '../chat-home';
import { NewSessionScreen } from '../new-session';
import type { DetailReasons } from '../panels';
import type { NavView } from '../routes';
import type { Notice } from '../shell/notices';
import type { GateData } from '../views/useGateData';
import { useRowLifecycle } from '../views/useRowLifecycle';
import { acceptanceOf, askFactsOf, linkFactsOf, sessionFactsOf, taskFactOf, taskStatusOf } from './facts';
import {
  CHAT_KIND,
  LOOP_KIND,
  SESSION_KIND,
  TASK_KIND,
  TASK_STATUS,
  buildWorkTree,
  queuePlace,
  type WorkLens,
  type WorkNode,
} from './model';
import { TaskBerth, shortfallOf, type BerthTab } from './TaskBerth';
import { useQuickStart, type QuickStarted } from './useQuickStart';
import { WorkTreePane, type ScheduledRow } from './WorkTreePane';
import './work-v2.css';

/** How long the Undo on "Marked complete" stays. */
const UNDO_MS = 8_000;

type Berth =
  | { at: 'chat' }
  | { at: 'task'; id: string; tab: BerthTab; sessionId: string | null }
  | { at: 'session'; id: string }
  | { at: 'launch' };

export interface WorkV2ScreenProps {
  data: GateData & { pull?: (id: string) => void };
  viewerMemberId?: string | null;
  onNotice: (notice: Notice) => void;
  reasons: DetailReasons;
  serverBaseUrl?: string | undefined;
  /** Leave for another page of tm8. */
  onNavigate: (view: NavView) => void;
}

const words = (cause: unknown): string => String((cause as { message?: string })?.message ?? cause);

function isTyping(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  return !!element?.closest?.('input, textarea, select, [contenteditable="true"], [role="textbox"]');
}

export function WorkV2Screen({ data, viewerMemberId, onNotice, reasons, serverBaseUrl, onNavigate }: WorkV2ScreenProps) {
  const attention = useAttention();
  const lifecycle = useRowLifecycle({ data, viewerMemberId: viewerMemberId ?? null, onNotice });

  const [berth, setBerth] = useState<Berth>({ at: 'chat' });
  const [chatId, setChatId] = useState<EntityId | 'new' | null>(null);
  const [lens, setLens] = useState<WorkLens>('all');
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [peekKey, setPeekKey] = useState<string | null>(null);
  const [lookId, setLookId] = useState<string | null>(null);
  const [under, setUnder] = useState<string | null>(null);
  const [startedOn, setStartedOn] = useState<ReadonlyMap<string, readonly string[]>>(new Map());
  const [completing, setCompleting] = useState<string | null>(null);
  const rootRef = useRef<HTMLElement | null>(null);
  const quickRef = useRef<HTMLInputElement | null>(null);

  const { ensureKind, pull } = data;
  useEffect(() => {
    for (const kind of [TASK_KIND, SESSION_KIND, CHAT_KIND, LOOP_KIND]) ensureKind(kind);
  }, [ensureKind, data.spaceId]);

  /* Keys belong to the page while the pointer or the keyboard is in it. */
  useEffect(() => {
    if (document.activeElement === document.body) rootRef.current?.focus({ preventScroll: true });
  }, []);

  const taskRows = data.rowsFor(TASK_KIND)(undefined);
  const taskPage = data.pageStateOf(TASK_KIND)(undefined);
  const sessionRows = data.rowsFor(SESSION_KIND)(undefined);
  const chatRows = data.rowsFor(CHAT_KIND)(undefined, 'activityAt_desc');
  const loopRows = data.rowsFor(LOOP_KIND)(undefined);

  const queueRows = attention.queue('mine', 'actionable');
  const requestsByTask = useMemo(() => {
    const out = new Map<string, AttentionRequest[]>();
    for (const row of queueRows) out.set(row.rootId, [...(out.get(row.rootId) ?? []), ...row.requests]);
    return out;
  }, [queueRows]);

  const sessionFacts = useMemo(
    () => sessionFactsOf(sessionRows, taskRows, data.graph.edges, {
      livenessOf: data.livenessOf,
      streaming: (id) => data.activity[id] === true,
      waiting: (id) => attention.raisedChipFor(id) !== null,
      startedOn,
    }),
    [sessionRows, taskRows, data.graph.edges, data.livenessOf, data.activity, attention, startedOn],
  );
  const linkFacts = useMemo(() => linkFactsOf(taskRows), [taskRows]);
  const tree = useMemo(
    () => buildWorkTree({
      tasks: taskRows.map(taskFactOf),
      sessions: sessionFacts,
      asks: askFactsOf(queueRows),
      links: linkFacts,
    }),
    [taskRows, sessionFacts, queueRows, linkFacts],
  );

  const taskRowOf = useCallback(
    (id: string): EntitySummary | undefined => taskRows.find((row) => row.id === id),
    [taskRows],
  );

  const openTask = useCallback((id: string, tab: BerthTab = 'updates', sessionId: string | null = null) => {
    setPeekKey(null);
    setBerth({ at: 'task', id, tab, sessionId });
  }, []);

  const openEntity = useCallback(
    (id: string) => {
      if (tree.taskNode.has(id)) {
        openTask(id);
        return;
      }
      const session = sessionFacts.find((fact) => fact.id === id);
      if (session) {
        const taskId = session.taskIds.find((task) => tree.taskNode.has(task));
        if (taskId) openTask(taskId, 'terminal', id);
        else { setPeekKey(null); setBerth({ at: 'session', id }); }
        return;
      }
      if (chatRows.some((row) => row.id === id)) {
        setChatId(id as EntityId);
        setBerth({ at: 'chat' });
        return;
      }
      setLookId(id);
    },
    [tree, sessionFacts, chatRows, openTask],
  );

  const onRow = useCallback(
    (node: WorkNode) => {
      if (node.type === 'link') {
        setLookId(node.id);
        return;
      }
      if (node.type === 'session') {
        if (node.taskId) openTask(node.taskId, 'terminal', node.id);
        else { setPeekKey(null); setBerth({ at: 'session', id: node.id }); }
        return;
      }
      /* A task that waits on the person answers from the tree first: the peek. */
      const waits = node.state === 'needs_input' || node.state === 'review' || node.state === 'interrupted';
      const isOpen = berth.at === 'task' && berth.id === node.id;
      if (waits && !isOpen && peekKey !== node.key) {
        setPeekKey(node.key);
        return;
      }
      openTask(node.id);
    },
    [berth, peekKey, openTask],
  );

  const onStarted = useCallback((sessionId: string, taskId: string) => {
    setStartedOn((now) => new Map(now).set(sessionId, [taskId]));
  }, []);
  const quick = useQuickStart(data, onStarted);

  const onQuickStarted = useCallback(
    (result: QuickStarted) => {
      setUnder(null);
      if (under) setToggled((now) => new Map(now).set(under, true));
      /* A started session opens at once. A task only added stays in the tree. */
      if (result.sessionId) openTask(result.taskId, 'updates', result.sessionId);
    },
    [under, openTask],
  );

  const openTaskId = berth.at === 'task' ? berth.id : null;
  const openNode = openTaskId ? tree.taskNode.get(openTaskId) : undefined;
  const place = queuePlace(tree.queue, openTaskId);

  /* The opened task's detail and messages, read once it is open. */
  useEffect(() => {
    if (openTaskId) pull?.(openTaskId);
  }, [openTaskId, pull]);

  const goQueue = useCallback((taskId: string) => openTask(taskId), [openTask]);

  const reopen = useCallback(
    (id: string, status: string) => {
      void data.seam.commands
        .work(id as EntityId, { status: status as never })
        .then((result) => data.reconcileCommand(result))
        .catch((cause: unknown) => onNotice({
          id: `wv2-reopen-failed:${id}`,
          tone: 'error',
          title: 'The task could not be reopened',
          body: words(cause),
          ttlMs: 6_000,
        }));
    },
    [data, onNotice],
  );

  const complete = useCallback(
    (id: string) => {
      const row = taskRowOf(id);
      if (!row || completing) return;
      const before = taskStatusOf(row);
      const next = queuePlace(tree.queue, id).next;
      setCompleting(id);
      const cached = data.detailOf(id);
      const source: Promise<{ version: number }> = cached ? Promise.resolve(cached) : data.seam.entity(id as EntityId);
      void source
        .then((detail) => data.seam.commands.complete(id as EntityId, {
          expectedVersion: detail.version,
          completerIds: viewerMemberId ? [viewerMemberId as EntityId] : [],
        }))
        .then((result) => {
          data.reconcileCommand(result);
          onNotice({
            id: `wv2-completed:${id}`,
            tone: 'info',
            title: 'Marked complete',
            body: row.title,
            ttlMs: UNDO_MS,
            action: { label: 'Undo', run: () => reopen(id, before) },
          });
          /* On to the next that needs the person, when there is one. */
          if (next && next !== id) openTask(next);
        })
        .catch((cause: unknown) => onNotice({
          id: `wv2-complete-failed:${id}`,
          tone: 'error',
          title: 'The task could not be completed',
          body: words(cause),
          ttlMs: 6_000,
        }))
        .finally(() => setCompleting(null));
    },
    [taskRowOf, completing, tree.queue, data, viewerMemberId, onNotice, reopen, openTask],
  );

  const completeBlockedOf = useCallback(
    (id: string): string | null => {
      const row = taskRowOf(id);
      if (!row) return 'This task is not loaded.';
      if (data.capabilitiesOf(id)?.canComplete === false) return 'You cannot complete this task.';
      return shortfallOf(data.detailOf(id), acceptanceOf(row));
    },
    [taskRowOf, data],
  );

  const send = useCallback(
    async (targetId: string, body: string): Promise<boolean> => {
      try {
        const result = await data.postMessage({
          clientMutationId: `wv2-msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          anchorIds: [targetId as EntityId],
          body,
        });
        const missed = 'delivery' in result
          && (result.delivery ?? []).some((item) => item.status === 'undelivered');
        if (missed) {
          onNotice({
            id: `wv2-undelivered:${targetId}`,
            tone: 'warn',
            title: 'Sent, but the session did not take it',
            body: 'The message is saved on the session. It is not running to read it now.',
            ttlMs: 6_000,
          });
        }
        if (openTaskId) data.refetchDetail(openTaskId);
        return true;
      } catch (cause) {
        onNotice({ id: `wv2-send-failed:${targetId}`, tone: 'error', title: 'The message was not sent', body: words(cause), ttlMs: 6_000 });
        return false;
      }
    },
    [data, onNotice, openTaskId],
  );

  const doors = useMemo<NeedsYouDoors>(
    () => ({
      openEntity: (id) => openEntity(id),
      openView: (view) => onNavigate(view),
      memberName: (id) => data.members.find((member) => member.id === id)?.displayName ?? null,
    }),
    [openEntity, onNavigate, data.members],
  );

  const renderEntity = useCallback(
    (id: string, onClose: () => void): ReactNode => (
      <BoardEntityColumn
        key={id}
        data={data}
        reasons={reasons}
        serverBaseUrl={serverBaseUrl}
        viewerMemberId={viewerMemberId}
        onNotice={onNotice}
        rowLifecycle={lifecycle}
        entityId={id as EntityId}
        onOpenEntity={(next) => openEntity(next)}
        onClose={onClose}
      />
    ),
    [data, reasons, serverBaseUrl, viewerMemberId, onNotice, lifecycle, openEntity],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented) return;
    if (event.key === 'Escape') {
      if (lookId !== null) { setLookId(null); event.preventDefault(); return; }
      if (peekKey !== null) { setPeekKey(null); event.preventDefault(); }
      return;
    }
    if (isTyping(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'n') {
      event.preventDefault();
      quickRef.current?.focus();
    } else if (event.key === 'J' && place.next) {
      event.preventDefault();
      goQueue(place.next);
    } else if (event.key === 'K' && place.previous) {
      event.preventDefault();
      goQueue(place.previous);
    }
  };

  const scheduled = useMemo<ScheduledRow[]>(
    () => loopRows.map((row) => ({ id: row.id, title: row.title, note: row.excerpt ?? null })),
    [loopRows],
  );

  const shownChat: EntityId | 'new' = chatId ?? (chatRows[0]?.id ?? 'new');
  const chatTitle = shownChat === 'new' ? 'New chat' : chatRows.find((row) => row.id === shownChat)?.title ?? 'Chat';
  const peekNode = peekKey ? tree.byKey.get(peekKey) : undefined;
  const underNode = under ? tree.taskNode.get(under) : undefined;
  const openKey = berth.at === 'task' ? berth.id : berth.at === 'session' ? berth.id : null;

  const centre = (() => {
    if (berth.at === 'task' && openNode) {
      const row = taskRowOf(openNode.id);
      return (
        <TaskBerth
          key={openNode.id}
          node={openNode}
          detail={data.detailOf(openNode.id)}
          sessions={sessionFacts.filter((fact) => fact.taskIds.includes(openNode.id))}
          requests={requestsByTask.get(openNode.id) ?? []}
          links={linkFacts.filter((link) => link.taskId === openNode.id)}
          messages={data.messagesOf(openNode.id)}
          tab={berth.tab}
          onTab={(tab) => setBerth({ ...berth, tab })}
          sessionId={berth.sessionId}
          onSession={(sessionId) => setBerth({ ...berth, tab: 'terminal', sessionId })}
          queue={place}
          onQueue={goQueue}
          onBack={() => setBerth({ at: 'chat' })}
          completeBlocked={completeBlockedOf(openNode.id)}
          completing={completing === openNode.id}
          onComplete={() => complete(openNode.id)}
          onReopen={() => reopen(openNode.id, TASK_STATUS.open)}
          doors={doors}
          onAnswered={() => setPeekKey(null)}
          starting={quick.busy}
          startBlocked={quick.refusal}
          onStartSession={() => {
            void quick.startOn(openNode.id, row?.title ?? openNode.title).then((sessionId) => {
              if (sessionId) openTask(openNode.id, 'terminal', sessionId);
            });
          }}
          onAddSubtask={() => { setUnder(openNode.id); quickRef.current?.focus(); }}
          onQuickLook={setLookId}
          onSend={send}
          renderEntity={renderEntity}
        />
      );
    }
    if (berth.at === 'task') {
      return (
        <section className="wv2-berth" data-testid="wv2-task-gone">
          <header className="wv2-berth__bar">
            <button type="button" className="wv2-link" onClick={() => setBerth({ at: 'chat' })}>‹ Coordinator</button>
          </header>
          <p className="wv2-empty" role="status">
            {taskPage.loading ? 'Loading the task…' : 'This task is not in the list any more.'}
          </p>
        </section>
      );
    }
    if (berth.at === 'session') {
      return (
        <section className="wv2-berth" data-testid="wv2-session">
          <header className="wv2-berth__bar">
            <button type="button" className="wv2-link" onClick={() => setBerth({ at: 'chat' })}>‹ Coordinator</button>
          </header>
          <div className="wv2-berth__panel">{renderEntity(berth.id, () => setBerth({ at: 'chat' }))}</div>
        </section>
      );
    }
    if (berth.at === 'launch') {
      return (
        <section className="wv2-berth" data-testid="wv2-launch">
          <header className="wv2-berth__bar">
            <button type="button" className="wv2-link" onClick={() => setBerth({ at: 'chat' })}>‹ Coordinator</button>
            <span className="wv2-berth__spacer" />
            <span className="wv2-meta">New session, all settings</span>
          </header>
          <div className="wv2-berth__panel">
            <NewSessionScreen
              spaceId={data.spaceId as SpaceId}
              commands={data.seam.commands}
              spawn={data.spawn}
              launch={data.launch}
              {...(serverBaseUrl ? { serverBaseUrl } : {})}
              {...(data.skillOptions ? { skillOptions: data.skillOptions } : {})}
              onSessionReady={(sessionId) => openEntity(sessionId)}
              onSpawned={(sessionId) => { setPeekKey(null); setBerth({ at: 'session', id: sessionId }); }}
            />
          </div>
        </section>
      );
    }
    return (
      <section className="wv2-berth" aria-label={chatTitle} data-testid="wv2-chat">
        <header className="wv2-berth__bar">
          <h1 className="wv2-berth__chat">{chatTitle}</h1>
          <span className="wv2-berth__spacer" />
          {tree.queue.length > 0 ? (
            <button type="button" className="wv2-btn" data-testid="wv2-chat-needs" onClick={() => { const first = tree.queue[0]; if (first) goQueue(first); }}>
              {tree.queue.length} {tree.queue.length === 1 ? 'needs' : 'need'} you
            </button>
          ) : null}
        </header>
        <div className="wv2-berth__panel wv2-berth__panel--chat">
          <Suspense fallback={<p className="wv2-empty" role="status">Loading the chat…</p>}>
            <ChatHomeSurface
              key={shownChat}
              seam={data.seam}
              spaceId={data.spaceId}
              nodeKey={data.nodeKey}
              soloConversation
              coldStart="composer"
              routeThreadId={shownChat === 'new' ? null : shownChat}
              onThreadSelected={(id) => setChatId(id ?? 'new')}
              onOpenEntity={(id) => openEntity(id)}
              {...(data.skillOptions ? { skillOptions: data.skillOptions } : {})}
              {...(data.viewerActor ? { viewerName: data.viewerActor.displayName } : {})}
              {...(viewerMemberId ? { viewerId: viewerMemberId } : {})}
            />
          </Suspense>
        </div>
      </section>
    );
  })();

  return (
    <section
      ref={rootRef}
      className="wv2"
      data-testid="work-v2-screen"
      data-owns-keys=""
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <nav className="wv2-chats" aria-label="Chats" data-testid="wv2-chats">
        <div className="wv2-chats__head">
          <span className="wv2-chats__label">Chats</span>
          <button
            type="button"
            className="wv2-link"
            data-testid="wv2-new-chat"
            onClick={() => { setChatId('new'); setBerth({ at: 'chat' }); }}
          >
            New chat
          </button>
        </div>
        <div className="wv2-scroll">
          {chatRows.length === 0 ? <p className="wv2-empty">No chats yet. Start one in the centre.</p> : null}
          {chatRows.map((row) => (
            <button
              type="button"
              key={row.id}
              className="wv2-chat"
              aria-current={berth.at === 'chat' && shownChat === row.id ? 'page' : undefined}
              data-testid={`wv2-chat-${row.id}`}
              onClick={() => { setChatId(row.id); setBerth({ at: 'chat' }); }}
            >
              {row.title}
            </button>
          ))}
        </div>
      </nav>

      <main className="wv2-centre">{centre}</main>

      <WorkTreePane
        tree={tree}
        loading={taskPage.loading && taskRows.length === 0}
        hasMore={taskPage.hasMore}
        onLoadMore={() => data.loadMore(TASK_KIND)(undefined)}
        lens={lens}
        onLens={setLens}
        toggled={toggled}
        onToggle={(key, next) => setToggled((now) => new Map(now).set(key, next))}
        openKey={openKey}
        peekKey={peekKey}
        onRow={onRow}
        queue={place}
        onQueue={goQueue}
        quick={quick}
        quickRef={quickRef}
        under={underNode ? { id: underNode.id, title: underNode.title } : null}
        onClearUnder={() => setUnder(null)}
        onQuickStarted={onQuickStarted}
        onAllSettings={() => { setPeekKey(null); setBerth({ at: 'launch' }); }}
        scheduled={scheduled}
        onScheduled={setLookId}
      />

      {peekNode ? (
        <aside className="wv2-peek" aria-label={`${peekNode.title}: ${peekNode.word}`} data-tone={peekNode.tone} data-testid="wv2-peek">
          <header className="wv2-peek__head">
            <span className="wv2-peek__word"><span className="wv2-dot" aria-hidden="true" />{peekNode.word}</span>
            <button type="button" className="wv2-iconbtn" aria-label="Close" onClick={() => setPeekKey(null)}>×</button>
          </header>
          <h2 className="wv2-peek__title">{peekNode.title}</h2>
          {(requestsByTask.get(peekNode.id) ?? []).length > 0 ? (
            (requestsByTask.get(peekNode.id) ?? []).slice(0, 1).map((request) => (
              <RequestCard
                key={request.id}
                request={request}
                noun="task"
                above={peekNode.title}
                gone={false}
                doors={doors}
                onAnswered={() => setPeekKey(null)}
              />
            ))
          ) : (
            <p className="wv2-peek__line">
              {peekNode.line ?? (peekNode.state === 'review' ? 'The work is ready for you to look over.' : 'Open the task to see what it needs.')}
            </p>
          )}
          <div className="wv2-peek__acts">
            <button type="button" className="wv2-btn wv2-btn--primary" data-testid="wv2-peek-open" onClick={() => openTask(peekNode.id)}>
              Open task
            </button>
            {peekNode.state === 'review' ? (
              <button
                type="button"
                className="wv2-btn"
                disabled={completing !== null || completeBlockedOf(peekNode.id) !== null}
                title={completeBlockedOf(peekNode.id) ?? undefined}
                onClick={() => { setPeekKey(null); complete(peekNode.id); }}
              >
                Mark complete
              </button>
            ) : null}
          </div>
        </aside>
      ) : null}

      {lookId !== null ? (
        <div className="wv2-look" role="dialog" aria-modal="true" aria-label="Quick look" data-testid="wv2-look">
          <button type="button" className="wv2-look__scrim" aria-label="Close quick look" onClick={() => setLookId(null)} />
          <div className="wv2-look__card">{renderEntity(lookId, () => setLookId(null))}</div>
        </div>
      ) : null}
    </section>
  );
}
