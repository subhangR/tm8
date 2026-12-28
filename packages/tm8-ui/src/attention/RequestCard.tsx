/**
 * ONE REQUEST, WITH THE REAL WAY TO ANSWER IT. A question is answered here, with
 * a note. What tm8 asks is answered where it leads: a merge on its pull request,
 * an approval in its craft, a form in the form. Whoever asked can be told
 * something with a note, and a note never does what was asked.
 *
 * What an answer is for, and what happens to the note when the words change or
 * the request is settled elsewhere, is the same on every surface (`useAnswer`).
 */
import { useId, type ReactNode } from 'react';
import type { AttentionRequest, EntityId } from '@tm8/contract';
import { getKind } from '../domain';
import { AGENT_TYPE, typeWords } from '../domain/words';
import { Button, Timestamp } from '../kit';
import { useMobileSurface } from '../mobile';
import type { NavView } from '../routes';
import { answeredThere, askerOf, levelOf, namedIn, screenOf } from './attention-selectors';
import { goes, useAnswer } from './use-answer';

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
  /** On that page: since when it waits. Not where the line above has just said it. */
  dated?: boolean;
  /** The agents of the line it unfolds under. Of those the line has said the name. */
  within?: readonly string[];
  /** Where the question stands: on the page's plate, as the one thing to do; under a line that has said it already; or in the text, beside others. */
  head?: 'plate' | 'said' | 'plain';
  doors: NeedsYouDoors;
  /** The way to what a question is about, beside its buttons. */
  about?: ReactNode;
  /** An answer to it was begun, or taken away again. */
  onWriting?: (() => void) | undefined;
  onAnswered(): void;
}

export const LEVEL = { urgent: 'Urgent', high: 'High priority', normal: null, fyi: null } as const;
const ON_ITS_WAY = 'It is on its way';

export function RequestCard({ request, noun, above, gone, onPageOf, dated = true, within = [], head = 'plain', doors, about, onWriting, onAnswered }: RequestCardProps) {
  const { oneSurface } = useMobileSurface();
  const {
    api, nameOf, session, pinned, asks, acts, question, words, box, field, note, write, cancel, busy, problem, changed, writing, openNote, readAgain, putAway, settle, form,
  } = useAnswer({ request, above, gone, onAnswered, onWriting });
  const title = useId();

  const sessionWord = (session?.label ?? typeWords(getKind(AGENT_TYPE)).one).toLowerCase();
  const by = askerOf(request);
  const names = namedIn(request).map(nameOf).filter((named) => named.label !== null);

  const others = !request.assigneeId ? 'anyone here' : request.assigneeId === api.viewerId ? null : doors.memberName(request.assigneeId) ?? 'another member';
  const elsewhere = oneSurface ? asks?.phone : undefined;
  const only = answeredThere(request);
  /* Whoever asked can be told something. tm8 itself reads no note, and what is answered there and only there takes none. */
  const listens = asks?.for !== 'tm8' && !asks?.only;
  const next = gone ? '' : [
    asks ? elsewhere ?? ((!only && asks.others) || asks.next) : acts ? `Your answer ${goes(request, sessionWord, noun)}.` : 'Nothing waits on this.',
    asks && listens ? `A note ${goes(request, sessionWord, noun)}. It does nothing else.` : '',
  ].join(' ').trim();

  const screen = screenOf(request);
  /* Each has a key. Without one React turns the button that is pressed into the one that takes its place, and when that
     sends the form, the browser sends it with the same press: "I read it" would send the old answer. */
  const button = (label: string, press: () => void, look: 'primary' | 'plain' | 'quiet' = 'plain') => (
    <Button key={label} className="ny-btn" look={look} refused={busy ? ON_ITS_WAY : null} onClick={press}>{label}</Button>
  );
  const resolve = button(question ? 'Close without an answer' : 'Put it away', settle, 'quiet');
  /* Who asks and since when stand on the line above it. Here is what that line does not have. */
  const inSession = session && session.id !== onPageOf && !(within.includes(session.id) && request.sourceSessionLive !== false) ? (
    <span key="in">{by ? `${by} asks in the ${sessionWord} ` : `Asked by the ${sessionWord} `}<Door onOpen={() => doors.openEntity(session.id, session.kind)}>{session.title}</Door>{request.sourceSessionLive === false ? ', which has ended' : null}</span>
  ) : null;
  const facts = [
    LEVEL[levelOf(request)] && !gone && head !== 'said' ? <span key="level" className="ny-ask__level" data-level={levelOf(request)}>{LEVEL[levelOf(request)]}</span> : null,
    gone ? <span key="gone">Settled</span> : others && acts ? <span key="others">Waits for {others}</span> : null,
    inSession,
    onPageOf && dated ? <Timestamp key="at" at={request.createdAt} prefix="Asked" /> : null,
    onPageOf && pinned.id !== onPageOf && pinned.label ? <span key="on">About the {pinned.label.toLowerCase()} <Door onOpen={() => doors.openEntity(pinned.id, pinned.kind)}>{pinned.title}</Door></span> : null,
    ...names.map(({ id, title: name, kind, label }) => <span key={id}>About the {label!.toLowerCase()} <Door onOpen={() => doors.openEntity(id, kind)}>{name}</Door></span>),
  ].filter(Boolean);

  return (
    <section ref={box} className="ny-ask" data-testid="needs-you-request" data-level={levelOf(request)} aria-labelledby={title} tabIndex={-1}>
      <div className={head === 'plate' ? 'ny-ask__head kit-plate' : 'ny-ask__head'}>
        <h3 id={title} className={head === 'said' ? 'kit-hidden' : 'ny-ask__title'}>{words}</h3>
        {facts.length > 0 ? <p className="ny-ask__line">{facts}</p> : null}
      </div>
      <form className="ny-ask__answer" {...form}>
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
                <Button key="send" type="submit" className="ny-btn" look="primary" refused={busy ? ON_ITS_WAY : null}>{question ? 'Send the answer' : 'Send the note'}</Button>
                {!question ? button('Cancel', cancel, 'quiet') : onPageOf ? null : resolve}
              </>
            ) : (
              <>
                {asks
                  ? button((!elsewhere && asks.open) || `Open the ${pinned.label?.toLowerCase() ?? noun}`, () => (screen && !elsewhere ? doors.openView(screen) : doors.openEntity(request.entityId, pinned.kind)), 'primary')
                  : button('Put it away', settle, 'primary')}
                {listens ? button('Write a note', openNote) : null}
                {asks && !only ? resolve : null}
              </>
            )}
          {!asks && !gone && !changed ? about : null}
        </div>
        {next ? <p className="ny-ask__next">{next}</p> : null}
      </form>
    </section>
  );
}

/** Words that open the thing they name. */
export function Door({ onOpen, children }: { onOpen(): void; children: ReactNode }) {
  return <button type="button" className="ny-door" onClick={onOpen}>{children}</button>;
}
