/**
 * ONE REQUEST, WITH THE REAL WAY TO ANSWER IT. A question is answered here, with
 * a note. What tm8 asks is answered where it leads: a merge on its pull request,
 * an approval in its craft, a form in the form. Whoever asked can be told
 * something with a note, and a note never does what was asked.
 *
 * The answer is for the words that stood here when it was begun (`useRead`).
 * When they change meanwhile the card shows both, keeps the note, and sends once
 * the person says that they read them. When the request is settled elsewhere the
 * note stays on the screen: the words are the person's.
 */
import { useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { AttentionRequest, EntityId } from '@tm8/contract';
import { getKind } from '../domain';
import { connectorAsks, tm8Asks } from '../domain/attention-kinds';
import { Timestamp } from '../kit';
import { useMobileSurface } from '../mobile';
import type { NavView } from '../routes';
import { answeredThere, askerOf, isActionable, levelOf, namedIn, screenOf, shortHandle } from './attention-selectors';
import { useAttention } from './attention-store';
import { noteGoesTo } from './attention-subtitles';
import { useRead } from './use-read';

/** What the page around it can open, and whom it knows by name. */
export interface NeedsYouDoors {
  openEntity(id: EntityId, kind?: string): void;
  openView(view: NavView): void;
  memberName(id: string): string | null | undefined;
}

export interface RequestCardProps {
  request: AttentionRequest;
  /** The kind of the item it counts on, as a word in a sentence. */
  noun: string;
  /** What stands above it on the page. When that goes, this moves up under the finger that was on it. */
  above: string;
  /** It was settled elsewhere while the person was writing. The words stay until they put them away. */
  gone: boolean;
  /** It stands on the page of this session, which asks. Then who asks is above it already, and what it asks about is not. */
  onPageOf?: string;
  doors: NeedsYouDoors;
  onAnswered(): void;
}

const LEVEL = { urgent: 'Urgent', high: 'High priority', normal: null, fyi: null } as const;

/** tm8's own words can end with a command for the command line. The way there is a button here. */
const COMMAND = /:? tm8 (?:bridge|loop) [^"]*$/;

export function RequestCard({ request, noun, above, gone, onPageOf, doors, onAnswered }: RequestCardProps) {
  const api = useAttention();
  const { oneSurface } = useMobileSurface();
  /* Kept while the person looks at something else, with the words it is for. And beyond the answer: Undo brings both back. */
  const [draft] = useState(() => api.drafts.get(request.id));
  /* The card may stand where one was just answered: a second press meant for that one is not for this. */
  const { begin, read, stands, send, end, changed: [changed] } = useRead(useMemo(() => [request], [request]),
    { cameByItself: true, begun: draft ? [draft.read] : null, place: `${above} ${gone}` });

  const nameOf = (id: EntityId) => {
    const name = api.nameOf(id);
    return { id, title: name?.title ?? shortHandle(id), kind: name?.kind, label: name ? getKind(name.kind).label : null };
  };
  const session = request.sourceWorkSessionId ? nameOf(request.sourceWorkSessionId) : null;
  const pinned = nameOf(request.entityId);
  const asks = tm8Asks(request.signal) ?? (session ? null : connectorAsks(pinned.kind, request.actionType));
  const acts = isActionable(request);
  const question = !asks && acts;
  const [note, setNote] = useState(draft?.note ?? '');
  const [opened, setOpened] = useState(note !== '');
  const writing = question || opened || note !== '';
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const title = useId();

  const write = (text: string) => {
    begin(true);
    setNote(text);
    setProblem(null);
    if (text) api.drafts.set(request.id, { note: text, read: read()[0] ?? request });
    else api.drafts.delete(request.id);
  };
  const cancel = () => {
    write('');
    setOpened(false);
    end();
  };
  const readAgain = () => {
    if (!stands()) return;
    end();
    if (note) api.drafts.set(request.id, { note, read: request });
    (field.current ?? box.current)?.focus();
  };
  const putAway = () => {
    if (!stands()) return;
    api.drafts.delete(request.id);
    onAnswered();
  };
  /* A note that is opened takes the keyboard. Two questions on one page do not fight for it. */
  const wasOpened = useRef(opened);
  useLayoutEffect(() => {
    if (opened !== wasOpened.current) (field.current ?? box.current)?.focus();
    wasOpened.current = opened;
  }, [opened]);

  const settle = async (said?: string) => {
    const [answered] = send();
    if (busy || !answered) return;
    setBusy(true);
    setProblem(null);
    const refused = await api.answer(answered, said, () => box.current !== null);
    setBusy(false);
    if (!refused) return onAnswered();
    setProblem(refused);
    /* A button that was off has lost the keyboard. */
    box.current?.focus();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (changed || gone || !stands()) return;
    if (note.trim()) return void settle(note.trim());
    setProblem(question ? 'Write an answer first, or resolve it without a note.' : 'Write the note first.');
    field.current?.focus();
  };

  const sessionLabel = session?.label ?? 'Session';
  const sessionWord = sessionLabel.toLowerCase();
  const by = askerOf(request);
  const about = namedIn(request).map(nameOf).filter((named) => named.label !== null);

  const member = !request.assigneeId ? 'anyone here' : request.assigneeId === api.viewerId ? 'you' : doors.memberName(request.assigneeId) ?? 'another member';
  const elsewhere = oneSurface ? asks?.phone : undefined;
  const only = answeredThere(request);
  /* Whoever asked can be told something. tm8 itself reads no note, and what is answered there and only there takes none. */
  const listens = asks?.for !== 'tm8' && !asks?.only;
  const next = gone ? '' : [
    asks ? elsewhere ?? ((!only && asks.others) || asks.next) : acts ? `Your answer ${goes(request, sessionWord, noun)}.` : 'Nothing waits on this. Resolve it when you have read it.',
    asks && listens ? `A note ${goes(request, sessionWord, noun)}. It does nothing else.` : '',
  ].join(' ').trim();

  const screen = screenOf(request);
  /* Each has a key. Without one React turns the button that is pressed into the one that takes its place, and when that
     sends the form, the browser sends it with the same press: "I read it" would send the old answer. */
  const button = (label: string, press: () => void, look?: 'primary' | 'quiet') => (
    <button key={label} type="button" className={look ? `ny-btn ny-btn--${look}` : 'ny-btn'} disabled={busy} onClick={press}>{label}</button>
  );
  const resolve = button('Resolve without a note', () => void settle(), 'quiet');

  return (
    <section ref={box} className="ny-ask" data-testid="needs-you-request" data-level={levelOf(request)} aria-labelledby={title} tabIndex={-1}>
      <p className="ny-ask__line">
        <span className="ny-state" data-tone={acts && !gone ? 'wait' : 'idle'}>
          <span className="ny-state__dot" aria-hidden />
          {gone ? 'Settled' : acts ? `Waiting for ${member}` : 'For your information'}
        </span>
        {LEVEL[levelOf(request)] ? <span>{LEVEL[levelOf(request)]}</span> : null}
        <Timestamp at={request.createdAt} prefix="Asked" />
        {onPageOf && pinned.id !== onPageOf && pinned.label ? <span>About the {pinned.label.toLowerCase()} <Door onOpen={() => doors.openEntity(pinned.id, pinned.kind)}>{pinned.title}</Door></span> : null}
      </p>
      <h3 id={title} className="ny-ask__title">{asks ? request.reason.replace(COMMAND, '.') : request.reason}</h3>
      {onPageOf ? null : (
        <dl className="ny-ask__facts">
          <div>
            <dt>Asked by</dt>
            <dd>
              {by}
              {session ? <>{by ? `, in ${sessionWord} ` : `${sessionLabel} `}<Door onOpen={() => doors.openEntity(session.id, session.kind)}>{session.title}</Door></> : null}
              {session && request.sourceSessionLive === false ? ', which has ended' : null}
            </dd>
            {about.length > 0 ? <dt>About</dt> : null}
            {about.map(({ id, title: name, kind, label }) => <dd key={id}><Door onOpen={() => doors.openEntity(id, kind)}>{name}</Door>, {label!.toLowerCase()}</dd>)}
          </div>
          {next ? <div><dt>What happens next</dt><dd>{next}</dd></div> : null}
        </dl>
      )}
      <form
        className="ny-ask__answer"
        onSubmit={submit}
        onFocus={() => begin()}
        onPointerDown={() => begin()}
        onBlur={(event) => {
          // Touched and left without a word: the next touch begins anew.
          if (note === '' && !event.currentTarget.contains(event.relatedTarget)) end();
        }}
      >
        {writing ? (
          <label className="ny-ask__note">
            {question ? 'Your answer' : 'Your note'}
            <textarea
              ref={field}
              data-keeps-draft
              rows={3}
              maxLength={1000}
              value={note}
              readOnly={busy || gone}
              onChange={(event) => write(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) event.currentTarget.form?.requestSubmit();
              }}
            />
          </label>
        ) : null}
        {gone ? <p className="ny-ask__problem" role="alert">This was settled while you were writing. What you wrote was not sent.</p>
          : changed ? (
            <p className="ny-ask__problem" role="alert">
              This changed while you were answering.{changed.reason === request.reason ? null : ` It said: “${changed.reason}”`} Read it again before you answer.
            </p>
          ) : problem ? <p className="ny-ask__problem" role="alert">{problem}</p> : null}
        <div className="ny-ask__actions">
          {gone ? button('Put it away', putAway)
            : changed ? button('I read it', readAgain, 'primary')
            : writing ? (
              <>
                <button key="send" type="submit" className="ny-btn ny-btn--primary" disabled={busy}>{question ? 'Send the answer' : 'Send the note'}</button>
                {!question ? button('Cancel', cancel, 'quiet') : onPageOf ? null : resolve}
              </>
            ) : (
              <>
                {asks
                  ? button((!elsewhere && asks.open) || `Open the ${pinned.label?.toLowerCase() ?? noun}`, () => (screen && !elsewhere ? doors.openView(screen) : doors.openEntity(request.entityId, pinned.kind)), 'primary')
                  : button('Resolve', () => void settle(), 'primary')}
                {listens ? button('Answer with a note', () => setOpened(true)) : null}
                {asks && !only ? resolve : null}
              </>
            )}
          {onPageOf && next ? <span className="ny-ask__next">{next}</span> : null}
        </div>
      </form>
    </section>
  );
}

/** Words that open the thing they name. */
export function Door({ onOpen, children }: { onOpen(): void; children: ReactNode }) {
  return <button type="button" className="ny-door" onClick={onOpen}>{children}</button>;
}

/** Where what is written here goes, said before it is written. */
function goes(request: AttentionRequest, session: string, noun: string): string {
  if (noteGoesTo([request]).sessions.length > 0) return `goes to the ${session} that asked`;
  return `is posted on this ${noun}${request.sourceWorkSessionId ? `, because the ${session} that asked has ended` : ''}`;
}
