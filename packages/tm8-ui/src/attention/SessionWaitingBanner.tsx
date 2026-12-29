/**
 * "WAITING ON YOU" — the terminal / chat banner (chapter 4 "Session", mock
 * tab 4).
 *
 * It shows the REAL reason a session or chat raised: PTY silence alone no
 * longer produces a banner (G1), only an open request this session raised
 * does — wherever that request is pinned (F1). Two verbs:
 *   · Resolve, with an optional note, settles the request the banner shows, and
 *     that one stays on it while the note is written. When its words change
 *     meanwhile, it is sent once the person says that they read them (475).
 *     Another request follows it here.
 *   · Reply messages the session and leaves the request open.
 * Jump to prompt is deferred with permission prompts (F2).
 *
 * Outside an `AttentionProvider` it renders nothing.
 */
import { useRef, useState } from 'react';
import type { AttentionRequest, EntityId } from '@tm8/contract';
import { AttentionChipView, useAttentionOptional, type AttentionQueueRow } from './index';
import { readsTheSame } from './attention-selectors';
import { attentionAge, noteTarget } from './attention-subtitles';
import { READ_MS } from './use-read';
import './attention-surfaces.css';

export interface SessionWaitingBannerProps {
  /** The work session or chat the banner sits on. */
  sessionId: EntityId | string;
  /** `dark` inside the always-dark terminal chrome. */
  tone?: 'dark' | 'light';
}

interface Raised {
  row: AttentionQueueRow;
  request: AttentionRequest;
}

/** The open requests THIS session raised, with the root row each counts on. */
export function raisedBy(
  queue: readonly AttentionQueueRow[],
  sessionId: string,
): Raised[] {
  const out: Raised[] = [];
  for (const row of queue) {
    for (const request of row.requests) {
      if (request.sourceWorkSessionId === sessionId) out.push({ row, request });
    }
  }
  return out.sort((a, b) => b.request.createdAt.localeCompare(a.request.createdAt));
}

export function SessionWaitingBanner({ sessionId, tone = 'light' }: SessionWaitingBannerProps) {
  const api = useAttentionOptional();
  const [mode, setMode] = useState<'idle' | 'resolve' | 'reply'>('idle');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  /** What Resolve was pressed on, as it was read. */
  const [read, setRead] = useState<Raised | null>(null);
  /** When the new words were said to be read. A second press on that does not send the old note to them. */
  const [readAt, setReadAt] = useState(0);
  // What is open NOW, read after the command settles (the closure's is stale).
  const modeNow = useRef(mode);
  modeNow.current = mode;
  if (!api) return null;

  const raised = raisedBy(api.queue('all', 'all'), String(sessionId));
  const chip = api.raisedChipFor(sessionId as EntityId);
  if (raised.length === 0 || !chip) return null;

  const shown = (mode === 'resolve' && read && (raised.find((one) => one.request.id === read.request.id) ?? read)) || raised[0]!;
  const changed = mode === 'resolve' && read !== null && !readsTheSame(read.request, shown.request);
  const root = shown.row.rootId;
  const onOther = root !== sessionId;
  const siblings = api.requestsFor(root).filter((r) => r.id !== shown.request.id);
  const elsewhere = new Set(raised.map((r) => r.row.rootId)).size - 1;
  const where = onOther && shown.row.title ? `${shown.row.kind ?? 'entity'} ${shown.row.title}` : 'this session';
  const put = (next: typeof mode, on: Raised | null = null) => {
    setRead(on);
    setMode(next);
  };

  const submit = async () => {
    const typed = text;
    const submitted = mode === 'reply' ? 'reply' : 'resolve';
    setText('');
    put('idle');
    setBusy(true);
    try {
      const landed = submitted === 'reply'
        ? await api.reply(sessionId as EntityId, typed.trim())
        : await api.resolve(root, typed.trim() || undefined, [shown.request], siblings);
      // A command that did not land gives the text back IN ITS MODE and for the
      // same request: a failed Reply must come back as a Reply, never as a
      // Resolve note one Enter away from settling the task. Not over anything
      // opened meanwhile.
      if (!landed && modeNow.current === 'idle') {
        setText(typed);
        put(submitted, submitted === 'resolve' ? shown : null);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={`att-banner att-banner--${tone}`}
      role="status"
      aria-live="polite"
      data-testid="session-waiting-banner"
    >
      <div className="att-banner__line">
        <AttentionChipView chip={chip} compact />
        <span className="att-banner__label">
          Waiting on you · {shown.request.actionType ?? 'decide'}
        </span>
        <span className="att-banner__reason" data-testid="session-waiting-reason">
          {shown.request.reason}
        </span>
        <span className="att-banner__meta">
          · {attentionAge(shown.request.createdAt)}
          {onOther && shown.row.title ? ` · on ${shown.row.kind ?? 'entity'} ${shown.row.title}` : ''}
          {elsewhere > 0 ? ` · +${elsewhere} more elsewhere` : ''}
        </span>
        <span className="att-banner__actions">
          <button
            type="button"
            className="att-btn att-btn--primary"
            aria-pressed={mode === 'resolve'}
            onClick={() => (mode === 'resolve' ? put('idle') : put('resolve', shown))}
            data-testid="session-waiting-resolve"
          >
            Resolve
          </button>
          <button
            type="button"
            className="att-btn"
            aria-pressed={mode === 'reply'}
            onClick={() => put(mode === 'reply' ? 'idle' : 'reply')}
            data-testid="session-waiting-reply"
          >
            Reply
          </button>
        </span>
      </div>
      {mode === 'resolve' && siblings.length > 0 ? (
        <p className="att-banner__scope" data-testid="session-waiting-scope">
          Resolves this one. {siblings.length} {siblings.length === 1 ? 'other' : 'others'} on {where} {siblings.length === 1 ? 'stays' : 'stay'} open.
        </p>
      ) : null}
      {changed ? (
        <p className="att-banner__scope" data-testid="session-waiting-changed">
          This changed while you were answering. It said: “{read.request.reason}”
        </p>
      ) : null}
      {mode === 'idle' ? null : (
        <form
          className="att-banner__form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy && !changed && Date.now() - readAt >= READ_MS) void submit();
          }}
        >
          <input
            type="text"
            autoFocus
            value={text}
            placeholder={mode === 'reply' ? 'Message the session (the request stays open)' : `Optional note, ${noteTarget([shown.request], shown.row.kind ?? 'work item')}`}
            onChange={(event) => setText(event.target.value)}
            data-testid="session-waiting-input"
          />
          {/* Two keys, two buttons: one that became the other while it is pressed would send the form. */}
          {changed ? (
            <button key="read" type="button" className="att-btn att-btn--primary" onClick={() => { setRead(shown); setReadAt(Date.now()); }}>I read it</button>
          ) : (
            <button key="send" type="submit" className="att-btn att-btn--primary" disabled={busy || (mode === 'reply' && !text.trim())}>
              {mode === 'reply' ? 'Send' : 'Resolve'}
            </button>
          )}
        </form>
      )}
    </div>
  );
}
