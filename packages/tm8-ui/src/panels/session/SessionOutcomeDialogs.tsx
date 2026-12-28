/**
 * HOW AN AGENT ENDS, WHERE A PERSON HAS TO SAY SOMETHING (spec D1 §5.4, §5.5).
 *
 *   Stop      asked while its work is open: stop it, or is the work good and it only has to be closed? This is what ended
 *             the "Stopped by request." that said nothing.
 *   Close     its work is done: its last word, and its tasks. A task that it still works on holds it back, and is handed
 *             over with a note here. That is the server's own check, shown before it refuses.
 *   Again     a closed one goes on. Its last word stays in its history.
 *
 * On a refusal the dialog stays, with the reason beside the button that was pressed. Cancel has the keyboard.
 *
 * Presentation over a port: the host (`usePanelPrimaries`) reads the facts and performs the commands.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { activeClaims, blockingClaims, WORDS, type SessionClaim } from '../../domain';
import { Button } from '../../kit';
import './session-outcome.css';

/** What the dialogs need to know about one agent, read once on open. */
export interface SessionOutcomeFacts {
  title: string;
  claims: readonly SessionClaim[];
  /** The newest message on the agent: its last word, unless somebody writes another. */
  latestMessage: { id: string; body: string; author: string | null; createdAt: string } | null;
}

/** A refusal from the server, already sorted into the cases the dialog draws. */
export interface SessionRefusal {
  reason: string | null;
  message: string;
  /** `claims_open`: the tasks the server says are still being worked on. */
  tasks?: readonly { taskId: string; title: string; status: string }[];
}

/** Read `details.reason` (and `details.tasks`) off a CollabError-shaped failure. */
export function refusalOf(error: unknown): SessionRefusal {
  const e = error as { message?: unknown; details?: Record<string, unknown> } | null;
  const details = e?.details ?? {};
  const reason = typeof details.reason === 'string' ? details.reason : null;
  const tasks = Array.isArray(details.tasks)
    ? (details.tasks as Record<string, unknown>[]).map((t) => ({ taskId: String(t.taskId ?? ''), title: String(t.title ?? 'A task'), status: String(t.claimStatus ?? t.status ?? 'working') }))
    : undefined;
  const message = typeof e?.message === 'string' ? e.message : String(error);
  return { reason, message, ...(tasks ? { tasks } : {}) };
}

const REFUSED: Readonly<Record<string, string>> = {
  claims_open: 'It still works on these tasks. Hand them over, or let it finish them first.',
  receipt_required: 'It left no last word. Write one here.',
  receipt_not_on_anchor: 'That message is not about this agent or one of its tasks. Write its last word here.',
  session_stopped: 'It was stopped. Start it again before you mark it as done.',
};
const sentence = ({ reason, message }: SessionRefusal): string => (reason ? REFUSED[reason] : undefined) ?? message;
const ON_ITS_WAY = 'It is on its way';

const TASK_WORD: Readonly<Record<string, string>> = { working: 'at work', waiting: 'waits for an answer', blocked: 'is blocked', in_review: 'waits to be looked at' };

function Tasks({ claims, onHandOff, onOpenTask, testId }: {
  claims: readonly SessionClaim[]; onHandOff?: ((taskId: string, note: string) => Promise<unknown>) | undefined; onOpenTask?: ((taskId: string) => void) | undefined; testId: string;
}) {
  const [handing, setHanding] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  if (claims.length === 0) return <p className="so-dialog__muted" data-testid={`${testId}-no-claims`}>It has no open task.</p>;
  const blocking = new Set(blockingClaims(claims).map((c) => c.taskId));
  const handOver = (taskId: string) => {
    setBusy(true);
    setFailure(null);
    onHandOff!(taskId, note.trim()).then(() => setHanding(null)).catch((error: unknown) => setFailure(refusalOf(error).message)).finally(() => setBusy(false));
  };
  return (
    <ul className="so-dialog__claims" data-testid={`${testId}-claims`}>
      {claims.map((c) => (
        <li key={c.taskId} className="so-dialog__claim" data-testid="session-claim" data-claim-status={c.status}>
          <span className="so-dialog__claimtitle">{c.title}</span>
          <span className="so-dialog__muted">{TASK_WORD[c.status] ?? c.status}</span>
          {blocking.has(c.taskId) && handing !== c.taskId ? (
            <span className="so-dialog__claimacts">
              {onHandOff ? <Button onClick={() => { setHanding(c.taskId); setNote(''); setFailure(null); }}>Hand over</Button> : null}
              {onOpenTask ? <Button look="quiet" onClick={() => onOpenTask(c.taskId)}>Open the task</Button> : null}
            </span>
          ) : null}
          {handing === c.taskId && onHandOff ? (
            <span className="so-dialog__handoff">
              <textarea className="so-dialog__text" aria-label={`Where ${c.title} stands`} data-testid="session-handoff-note" placeholder="Where it stands and what is left" value={note} onChange={(e) => setNote(e.target.value)} />
              {failure ? <span className="so-dialog__error" role="alert">{failure}</span> : null}
              <span className="so-dialog__claimacts">
                <Button data-testid="session-handoff-go" refused={busy ? ON_ITS_WAY : note.trim() ? null : 'Say where it stands first'} onClick={() => handOver(c.taskId)}>{busy ? 'Handing over…' : 'Hand over'}</Button>
                <Button look="quiet" onClick={() => setHanding(null)}>Cancel</Button>
              </span>
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Read once on open; `reload` after a task was handed over. */
function useFacts(load: () => Promise<SessionOutcomeFacts>) {
  const [facts, setFacts] = useState<SessionOutcomeFacts | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadRef = useRef(load);
  loadRef.current = load;
  const reload = useCallback(() => {
    loadRef.current().then((f) => { setFacts(f); setLoadError(null); }).catch((error: unknown) => setLoadError(refusalOf(error).message));
  }, []);
  useEffect(() => { reload(); }, [reload]);
  return { facts, loadError, reload, setFacts };
}

function Dialog({ testId, title, subject, failure, reason, onCancel, actions, children }: {
  testId: string; title: string; subject?: string | undefined; failure: string | null; reason?: string | null; onCancel(): void; actions: ReactNode; children?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const name = useId();
  useEffect(() => { box.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus(); }, []);
  return (
    <div className="so-dialog__scrim" data-testid={`${testId}-scrim`}>
      <div className="so-dialog" role="dialog" aria-modal="true" aria-labelledby={name} data-testid={testId} ref={box}>
        <header>
          <h2 id={name}>{title}</h2>
          {subject ? <p className="so-dialog__muted">{subject}</p> : null}
        </header>
        {children}
        {failure ? <p className="so-dialog__error" role="alert" data-testid={`${testId}-error`} data-reason={reason ?? undefined}>{failure}</p> : null}
        <div className="so-dialog__actions">
          <Button look="quiet" onClick={onCancel} data-autofocus>Cancel</Button>
          {actions}
        </div>
      </div>
    </div>
  );
}
const Loading = ({ facts, error }: { facts: SessionOutcomeFacts | null; error: string | null }) =>
  (error ? <p className="so-dialog__error" role="alert">{error}</p> : facts === null ? <p className="so-dialog__muted">Reading how far it is</p> : null);

export interface SessionCompleteDialogProps {
  load: () => Promise<SessionOutcomeFacts>;
  /**
   * Resolve when the agent is closed. `receiptText` is set when somebody wrote its last word here; the host posts it first
   * and passes the new message's id. A rejection is shown and the dialog stays.
   */
  onComplete: (input: { receiptMessageId?: string; receiptText?: string; closeProcess: boolean }) => Promise<unknown>;
  onHandOff?: (taskId: string, note: string) => Promise<unknown>;
  onOpenTask?: (taskId: string) => void;
  onCancel: () => void;
  /** It came from the question about stopping: its terminal ends as well, that is no option there. */
  closeForced?: boolean;
}

export function SessionCompleteDialog({ load, onComplete, onHandOff, onOpenTask, onCancel, closeForced = false }: SessionCompleteDialogProps) {
  const testId = 'session-complete-dialog';
  const { facts, loadError, reload, setFacts } = useFacts(load);
  const [writing, setWriting] = useState(false);
  const [text, setText] = useState('');
  // Q3: ticked, because somebody who closes an agent does not need its terminal any more.
  const [closeProcess, setCloseProcess] = useState(true);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<SessionRefusal | null>(null);

  const latest = facts?.latestMessage ?? null;
  const written = writing || (facts !== null && latest === null);
  const blocking = facts ? blockingClaims(facts.claims) : [];
  const wordless = written ? text.trim().length === 0 : latest === null;
  const held = busy ? ON_ITS_WAY : facts === null ? 'How far it is, is not known yet' : blocking.length > 0 ? 'It still works on a task. Hand it over first' : wordless ? 'Write its last word first' : null;

  async function complete() {
    setBusy(true);
    setRefusal(null);
    try {
      await onComplete({ ...(written ? { receiptText: text.trim() } : latest ? { receiptMessageId: latest.id } : {}), closeProcess: closeForced || closeProcess });
    } catch (error) {
      const r = refusalOf(error);
      setRefusal(r);
      if (r.reason === 'receipt_required' || r.reason === 'receipt_not_on_anchor') setWriting(true);
      // The server's list of open tasks replaces ours: it is the one that refused.
      if (r.reason === 'claims_open' && r.tasks && facts) {
        const open = new Map(r.tasks.map((t) => [t.taskId, t]));
        setFacts({
          ...facts,
          claims: [
            ...facts.claims.map((c) => (open.has(c.taskId) ? { ...c, status: open.get(c.taskId)!.status, endedAt: null } : c)),
            ...r.tasks.filter((t) => !facts.claims.some((c) => c.taskId === t.taskId)).map((t) => ({ taskId: t.taskId, title: t.title, status: t.status })),
          ],
        });
      }
      setBusy(false);
    }
  }

  return (
    <Dialog testId={testId} title="Mark it as done" subject={facts?.title} failure={refusal ? sentence(refusal) : null} reason={refusal?.reason ?? null} onCancel={onCancel}
      actions={<Button look="primary" data-testid={`${testId}-go`} refused={held} onClick={() => void complete()}>{busy ? 'Marking…' : WORDS.agentVerbs.done}</Button>}>
      <Loading facts={facts} error={loadError} />
      {facts ? (
        <>
          <section className="so-dialog__section">
            <h3>Its last word</h3>
            {!written && latest ? (
              <div data-testid="session-receipt-latest">
                <p className="so-dialog__quote">{latest.body}</p>
                <Button look="quiet" className="so-dialog__other" onClick={() => setWriting(true)}>Write another one</Button>
              </div>
            ) : <textarea className="so-dialog__text" aria-label="Its last word" data-testid="session-receipt-text" placeholder="What was done, and where each task stands" value={text} onChange={(e) => setText(e.target.value)} />}
          </section>
          <section className="so-dialog__section">
            <h3>Its tasks</h3>
            <Tasks claims={activeClaims(facts.claims)} testId={testId} onOpenTask={onOpenTask} onHandOff={onHandOff ? (taskId, note) => onHandOff(taskId, note).then(() => reload()) : undefined} />
          </section>
          {closeForced ? null : (
            <label className="so-dialog__check"><input type="checkbox" checked={closeProcess} data-testid="session-close-process" onChange={(e) => setCloseProcess(e.target.checked)} />End its terminal too</label>
          )}
        </>
      ) : null}
    </Dialog>
  );
}

export interface SessionTerminateDialogProps {
  load: () => Promise<SessionOutcomeFacts>;
  /** Its work is good: the host opens the other dialog, and its terminal ends with it. */
  onCompleteAndClose: () => void;
  /** It ends without being done: terminate with outcome `stop`. */
  onStop: () => Promise<unknown>;
  onCancel: () => void;
}

export function SessionTerminateDialog({ load, onCompleteAndClose, onStop, onCancel }: SessionTerminateDialogProps) {
  const testId = 'session-terminate-dialog';
  const { facts, loadError } = useFacts(load);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  async function stop() {
    setBusy(true);
    setFailure(null);
    try { await onStop(); } catch (error) { setFailure(sentence(refusalOf(error))); setBusy(false); }
  }
  const claims = facts ? activeClaims(facts.claims) : [];
  return (
    <Dialog testId={testId} title="Its work is still open" subject={facts?.title} failure={failure} onCancel={onCancel}
      actions={(
        <>
          <Button data-testid={`${testId}-complete`} refused={busy ? ON_ITS_WAY : null} onClick={onCompleteAndClose}>{WORDS.agentVerbs.done}</Button>
          <Button look="primary" data-testid={`${testId}-stop`} refused={busy ? ON_ITS_WAY : null} onClick={() => void stop()}>{busy ? 'Stopping…' : WORDS.agentVerbs.stop}</Button>
        </>
      )}>
      <Loading facts={facts} error={loadError} />
      {claims.length > 0 ? <section className="so-dialog__section"><h3>It works on</h3><Tasks claims={claims} testId={testId} /></section> : null}
      <p className="so-dialog__muted">Stopped, it lets go of {claims.length > 1 ? 'these tasks, and they stay' : claims.length === 1 ? 'this task, and it stays' : 'its work, and that stays'} open. You can start it again later.</p>
    </Dialog>
  );
}

export interface SessionReopenDialogProps {
  title?: string;
  /** Starts it again (`execution.resume`); a rejection stays in the dialog. */
  onReopen: () => Promise<unknown>;
  onCancel: () => void;
}

/** A closed agent goes on only when somebody asks for that, and it is written down who did. */
export function SessionReopenDialog({ title, onReopen, onCancel }: SessionReopenDialogProps) {
  const testId = 'session-reopen-dialog';
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  async function reopen() {
    setBusy(true);
    setFailure(null);
    try { await onReopen(); } catch (error) { setFailure(refusalOf(error).message); setBusy(false); }
  }
  return (
    <Dialog testId={testId} title="Start it again?" subject={title} failure={failure} onCancel={onCancel}
      actions={<Button look="primary" data-testid={`${testId}-go`} refused={busy ? ON_ITS_WAY : null} onClick={() => void reopen()}>{busy ? 'Starting…' : WORDS.agentVerbs.again}</Button>}>
      <p className="so-dialog__muted">It goes on where it was closed. Its last word stays in its history.</p>
    </Dialog>
  );
}
