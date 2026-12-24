/**
 * WORK V2: A TASK, OPEN IN THE CENTRE. The task and its session are one view.
 *
 * On top is where the task stands and the one thing to do about it: answer,
 * review, start, or nothing. Under that, what done means, who is on it, what
 * it made, and what was said. The reply at the bottom goes to this task's
 * session and nowhere else. The terminal and the full detail are tabs of the
 * same view, drawn by tm8's own panel.
 */
import { useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import type { AttentionRequest, EntityDetail, MessageView } from '@tm8/contract';
import { RequestCard, type NeedsYouDoors } from '../attention';
import { KindIcon } from '../domain';
import { Kbd, Markdown, Pill, Timestamp, type PillTone } from '../kit';
import {
  SESSION_KIND,
  criteriaShortfall,
  queueWords,
  type LinkFact,
  type QueuePlace,
  type SessionFact,
  type WorkNode,
  type WorkTone,
} from './model';

export type BerthTab = 'updates' | 'terminal' | 'details';

const TABS: readonly { id: BerthTab; label: string }[] = [
  { id: 'updates', label: 'Updates' },
  { id: 'terminal', label: 'Terminal' },
  { id: 'details', label: 'Details' },
];

/** How many updates show before the fold. */
const UPDATES_SHOWN = 3;

const PILL_TONE: Readonly<Record<WorkTone, PillTone>> = {
  wait: 'wait',
  info: 'info',
  block: 'block',
  run: 'run',
  idle: 'idle',
};

interface Criterion {
  id: string;
  text: string;
  done: boolean;
}

function criteriaOf(detail: EntityDetail | undefined): Criterion[] {
  const list = (detail?.content as { acceptanceCriteria?: unknown } | undefined)?.acceptanceCriteria;
  if (!Array.isArray(list)) return [];
  return list.flatMap((item: unknown) => {
    const row = item as { id?: unknown; text?: unknown; done?: unknown } | null;
    return row && typeof row.id === 'string' && typeof row.text === 'string'
      ? [{ id: row.id, text: row.text, done: row.done === true }]
      : [];
  });
}

function descriptionOf(detail: EntityDetail | undefined): string {
  const description = (detail?.content as { description?: unknown } | undefined)?.description;
  return typeof description === 'string' ? description : '';
}

export interface TaskBerthProps {
  node: WorkNode;
  detail: EntityDetail | undefined;
  sessions: readonly SessionFact[];
  /** What waits on the person for this task, oldest first. */
  requests: readonly AttentionRequest[];
  links: readonly LinkFact[];
  messages: readonly MessageView[] | undefined;
  tab: BerthTab;
  onTab(next: BerthTab): void;
  /** The session the Terminal tab shows. */
  sessionId: string | null;
  onSession(id: string): void;
  queue: QueuePlace;
  onQueue(taskId: string): void;
  onBack(): void;
  /** Why the task cannot be marked complete now. Null when it can. */
  completeBlocked: string | null;
  completing: boolean;
  onComplete(): void;
  onReopen(): void;
  doors: NeedsYouDoors;
  onAnswered(): void;
  starting: boolean;
  /** Why a session cannot start now. Null when it can. */
  startBlocked: string | null;
  onStartSession(): void;
  onAddSubtask(): void;
  onQuickLook(id: string): void;
  /** Send the reply. Resolves true when it went. */
  onSend(targetId: string, body: string): Promise<boolean>;
  /** tm8's own panel for an entity, filling the tab. */
  renderEntity(id: string, onClose: () => void): ReactNode;
}

export function TaskBerth(props: TaskBerthProps) {
  const { node, detail, sessions, requests, tab } = props;
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const [allUpdates, setAllUpdates] = useState(false);

  const criteria = criteriaOf(detail);
  const description = descriptionOf(detail);
  const open = sessions.filter((session) => session.state !== 'resolved');
  const shown = sessions.find((session) => session.id === props.sessionId) ?? open[0] ?? sessions[0] ?? null;
  const shownAt = shown ? sessions.findIndex((session) => session.id === shown.id) : -1;
  const lead = open[0] ?? null;
  const replyTo = lead ? lead.id : node.id;
  const resolved = node.state === 'resolved';

  const messages = props.messages ?? [];
  const hidden = allUpdates ? 0 : Math.max(0, messages.length - UPDATES_SHOWN);
  const visible = hidden > 0 ? messages.slice(-UPDATES_SHOWN) : messages;

  const send = (event?: FormEvent) => {
    event?.preventDefault();
    const body = reply.trim();
    if (body === '' || sending) return;
    setSending(true);
    void props.onSend(replyTo, body).then((went) => {
      if (went) setReply('');
      setSending(false);
    });
  };

  const onReplyKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      send();
    }
  };

  const startButton = (
    <>
      <button
        type="button"
        className="wv2-btn wv2-btn--primary"
        disabled={props.starting || props.startBlocked !== null}
        aria-describedby={props.startBlocked ? 'wv2-start-why' : undefined}
        data-testid="wv2-start-session"
        onClick={props.onStartSession}
      >
        {props.starting ? 'Starting…' : 'Start session'}
      </button>
      {props.startBlocked ? <span className="wv2-why" id="wv2-start-why">{props.startBlocked}</span> : null}
    </>
  );

  const now = (() => {
    if (resolved) {
      return (
        <div className="wv2-now" data-tone="idle" data-testid="wv2-now">
          <p className="wv2-now__lead">This task is resolved.</p>
          <div className="wv2-now__acts">
            <button type="button" className="wv2-btn" onClick={props.onReopen}>Reopen</button>
          </div>
        </div>
      );
    }
    if (node.state === 'needs_input' && requests.length > 0) {
      return (
        <div className="wv2-now wv2-now--asks" data-tone="wait" data-testid="wv2-now">
          {requests.map((request) => (
            <RequestCard
              key={request.id}
              request={request}
              noun="task"
              above={node.title}
              gone={false}
              doors={props.doors}
              onAnswered={props.onAnswered}
            />
          ))}
        </div>
      );
    }
    if (node.state === 'needs_input' || node.state === 'interrupted') {
      return (
        <div className="wv2-now" data-tone={node.tone} data-testid="wv2-now">
          <p className="wv2-now__lead">{node.line ?? node.word}</p>
          <div className="wv2-now__acts">
            <button type="button" className="wv2-btn wv2-btn--primary" onClick={() => props.onTab('terminal')}>
              Open the session
            </button>
          </div>
        </div>
      );
    }
    if (node.state === 'review') {
      return (
        <div className="wv2-now" data-tone="info" data-testid="wv2-now">
          <p className="wv2-now__lead">{node.line ?? 'The work is ready for you to look over.'}</p>
          {requests.map((request) => (
            <RequestCard
              key={request.id}
              request={request}
              noun="task"
              above={node.title}
              gone={false}
              doors={props.doors}
              onAnswered={props.onAnswered}
            />
          ))}
          {props.links.length > 0 ? (
            <div className="wv2-now__links">
              {props.links.map((link) => (
                <button type="button" key={link.id} className="wv2-chip wv2-chip--btn" onClick={() => props.onQuickLook(link.id)}>
                  <KindIcon kind={link.kind} size={14} />
                  {link.title}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      );
    }
    if (node.state === 'working' || node.state === 'starting') {
      return (
        <div className="wv2-now" data-tone="run" data-testid="wv2-now">
          <p className="wv2-now__lead">
            {lead?.teammate ?? lead?.title ?? 'A session'} is {node.state === 'starting' ? 'starting' : 'working'} on this.
          </p>
          {node.line ? <p className="wv2-now__line">{node.line}</p> : null}
          <div className="wv2-now__acts">
            <button type="button" className="wv2-btn" onClick={() => props.onTab('terminal')}>Watch the terminal</button>
          </div>
        </div>
      );
    }
    if (node.state === 'blocked') {
      return (
        <div className="wv2-now" data-tone="block" data-testid="wv2-now">
          <p className="wv2-now__lead">This task is blocked. What it waits on is under Details.</p>
          <div className="wv2-now__acts">
            <button type="button" className="wv2-btn" onClick={() => props.onTab('details')}>Open details</button>
          </div>
        </div>
      );
    }
    return (
      <div className="wv2-now" data-tone="idle" data-testid="wv2-now">
        <p className="wv2-now__lead">
          {open.length > 0 ? 'A session is on this task and is quiet.' : 'No session is working on this yet.'}
        </p>
        <div className="wv2-now__acts">{startButton}</div>
      </div>
    );
  })();

  return (
    <section className="wv2-berth" aria-label={node.title} data-testid="wv2-task">
      <header className="wv2-berth__bar">
        <button type="button" className="wv2-link" onClick={props.onBack} data-testid="wv2-back">‹ Coordinator</button>
        <span className="wv2-berth__spacer" />
        <span className="wv2-queue__words">{queueWords(props.queue)}</span>
        {props.queue.total > 0 ? (
          <span className="wv2-queue__nav">
            <button
              type="button"
              className="wv2-iconbtn"
              aria-label="Previous that needs you"
              aria-keyshortcuts="Shift+K"
              disabled={props.queue.previous === null}
              onClick={() => props.queue.previous && props.onQueue(props.queue.previous)}
            >
              ‹
            </button>
            <button
              type="button"
              className="wv2-iconbtn"
              aria-label="Next that needs you"
              aria-keyshortcuts="Shift+J"
              disabled={props.queue.next === null}
              onClick={() => props.queue.next && props.onQueue(props.queue.next)}
            >
              ›
            </button>
          </span>
        ) : null}
      </header>

      <div className="wv2-berth__head">
        <div className="wv2-berth__titlerow">
          <h1 className="wv2-berth__title">{node.title}</h1>
          {resolved ? null : (
            <span className="wv2-berth__complete">
              {props.completeBlocked ? <span className="wv2-why" id="wv2-complete-why">{props.completeBlocked}</span> : null}
              <button
                type="button"
                className="wv2-btn wv2-btn--primary"
                disabled={props.completing || props.completeBlocked !== null}
                aria-describedby={props.completeBlocked ? 'wv2-complete-why' : undefined}
                data-testid="wv2-complete"
                onClick={props.onComplete}
              >
                {props.completing ? 'Completing…' : 'Mark complete'}
              </button>
            </span>
          )}
        </div>
        <div className="wv2-berth__meta">
          <Pill tone={PILL_TONE[node.tone]} dot={node.state === 'working' || node.state === 'starting' ? 'pulse' : 'solid'}>
            {node.word}
          </Pill>
          {lead?.teammate ? <span className="wv2-meta">{lead.teammate}</span> : null}
          {lead?.branch ? <span className="wv2-meta wv2-meta--mono">{lead.branch}</span> : null}
          <button type="button" className="wv2-link" onClick={props.onAddSubtask}>Add a subtask</button>
        </div>
        <div className="wv2-tabs" role="tablist" aria-label="Task views">
          {TABS.map((item) => (
            <button
              type="button"
              role="tab"
              key={item.id}
              className="wv2-tab"
              aria-selected={tab === item.id}
              disabled={item.id === 'terminal' && sessions.length === 0}
              title={item.id === 'terminal' && sessions.length === 0 ? 'No session has run on this task' : undefined}
              data-testid={`wv2-tab-${item.id}`}
              onClick={() => props.onTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'details' ? (
        <div className="wv2-berth__panel" role="tabpanel" aria-label="Details">
          {props.renderEntity(node.id, () => props.onTab('updates'))}
        </div>
      ) : tab === 'terminal' && shown ? (
        <div className="wv2-berth__panel" role="tabpanel" aria-label="Terminal">
          {sessions.length > 1 ? (
            <div className="wv2-sessionnav">
              <span>Session {shownAt + 1} of {sessions.length}</span>
              <button
                type="button"
                className="wv2-iconbtn"
                aria-label="Previous session"
                disabled={shownAt <= 0}
                onClick={() => { const to = sessions[shownAt - 1]; if (to) props.onSession(to.id); }}
              >
                ‹
              </button>
              <button
                type="button"
                className="wv2-iconbtn"
                aria-label="Next session"
                disabled={shownAt >= sessions.length - 1}
                onClick={() => { const to = sessions[shownAt + 1]; if (to) props.onSession(to.id); }}
              >
                ›
              </button>
              <span className="wv2-meta">{shown.title} · {shown.word}</span>
            </div>
          ) : null}
          {props.renderEntity(shown.id, () => props.onTab('updates'))}
        </div>
      ) : (
        <>
          <div className="wv2-berth__scroll" role="tabpanel" aria-label="Updates">
            {now}

            {description !== '' ? (
              <section className="wv2-sec">
                <h2 className="wv2-sec__h">What was asked</h2>
                <Markdown source={description} className="wv2-prose" testId="wv2-description" />
              </section>
            ) : null}

            {criteria.length > 0 ? (
              <section className="wv2-sec">
                <h2 className="wv2-sec__h">
                  Done means
                  <span className="wv2-sec__count">
                    {criteria.filter((item) => item.done).length} of {criteria.length}
                  </span>
                </h2>
                <ul className="wv2-steps">
                  {criteria.map((item) => (
                    <li key={item.id} className="wv2-step" data-done={item.done || undefined}>
                      <span className="wv2-step__mark" aria-hidden="true">{item.done ? '✓' : ''}</span>
                      <span>{item.text}</span>
                      <span className="wv2-visually-hidden">{item.done ? ' (met)' : ' (not met yet)'}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {sessions.length > 0 ? (
              <section className="wv2-sec">
                <h2 className="wv2-sec__h">Sessions</h2>
                {sessions.map((session) => (
                  <button
                    type="button"
                    key={session.id}
                    className="wv2-row wv2-row--flat"
                    data-tone={session.state === 'resolved' ? 'idle' : undefined}
                    data-quiet={session.state === 'resolved' || undefined}
                    onClick={() => { props.onSession(session.id); props.onTab('terminal'); }}
                  >
                    <span className="wv2-row__top">
                      <KindIcon kind={SESSION_KIND} size={14} className="wv2-row__icon" />
                      <span className="wv2-row__title">{session.title}</span>
                      <span className="wv2-row__word">{session.word}</span>
                    </span>
                    {session.line && session.state !== 'resolved' ? <span className="wv2-row__line">{session.line}</span> : null}
                  </button>
                ))}
              </section>
            ) : null}

            {props.links.length > 0 && node.state !== 'review' ? (
              <section className="wv2-sec">
                <h2 className="wv2-sec__h">Linked</h2>
                {props.links.map((link) => (
                  <button type="button" key={link.id} className="wv2-row wv2-row--flat" onClick={() => props.onQuickLook(link.id)}>
                    <span className="wv2-row__top">
                      <KindIcon kind={link.kind} size={14} className="wv2-row__icon" />
                      <span className="wv2-row__title">{link.title}</span>
                      {link.note ? <span className="wv2-row__word">{link.note}</span> : null}
                    </span>
                  </button>
                ))}
              </section>
            ) : null}

            {messages.length > 0 ? (
              <section className="wv2-sec">
                <h2 className="wv2-sec__h">Updates</h2>
                {hidden > 0 ? (
                  <button type="button" className="wv2-link" onClick={() => setAllUpdates(true)} data-testid="wv2-earlier">
                    Show {hidden} earlier {hidden === 1 ? 'update' : 'updates'}
                  </button>
                ) : null}
                {visible.map((message) => (
                  <article key={message.id} className="wv2-update">
                    <header className="wv2-update__by">
                      <span>{message.createdBy.displayName}</span>
                      <Timestamp at={message.createdAt} className="wv2-meta" />
                    </header>
                    <Markdown source={message.content.body} className="wv2-prose" testId="wv2-update-body" />
                  </article>
                ))}
              </section>
            ) : null}
          </div>

          <form className="wv2-reply" onSubmit={send}>
            <label className="wv2-reply__to" htmlFor="wv2-reply-box">
              {lead ? `To ${lead.teammate ?? lead.title}, on this task` : 'A note on this task'}
            </label>
            <div className="wv2-reply__row">
              <textarea
                id="wv2-reply-box"
                className="wv2-reply__box"
                rows={2}
                value={reply}
                placeholder={lead ? 'Reply to this session' : 'Write a note'}
                disabled={sending}
                data-testid="wv2-reply"
                onChange={(event) => setReply(event.target.value)}
                onKeyDown={onReplyKey}
              />
              <button type="submit" className="wv2-btn wv2-btn--primary" disabled={sending || reply.trim() === ''}>
                {sending ? 'Sending…' : 'Send'} <Kbd bare>↵</Kbd>
              </button>
            </div>
          </form>
        </>
      )}
    </section>
  );
}

export function shortfallOf(detail: EntityDetail | undefined, fallback: { total: number; completed: number }): string | null {
  const criteria = criteriaOf(detail);
  if (criteria.length === 0) return criteriaShortfall(fallback);
  return criteriaShortfall({ total: criteria.length, completed: criteria.filter((item) => item.done).length });
}
