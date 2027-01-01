/**
 * WHAT NEEDS THE PERSON, ONE QUESTION AT A TIME, and the place to answer it. It
 * is the largest thing on Home, because it is the one thing here that only a
 * person can move on. When nothing waits, the same place says so.
 *
 * The questions, their order and what an answer is for are the bell's
 * (`attention/`). First stands what is asked of this person, then what waits for
 * anyone here: an agent that names nobody asks whoever comes first. What waits
 * for somebody else is not here.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { AttentionRequest } from '@tm8/contract';
import { past } from '../agents-board/agents';
import { answeredThere, askerOf, inList, screenOf, toAnswer, useAnswer, useAttentionOptional, type AttentionApi } from '../attention';
import { Mic } from '../dictation';
import { useNow } from '../kit/time';
import { useMobileSurface } from '../mobile';
import { instant } from '../observability/words';
import { isSendKey, useEnterSends } from '../rich-input/enterSends';
import type { HomeDoors } from './port';

/** What this person can answer, theirs first, each part in the order of the bell. */
export function waitsHere(api: Pick<AttentionApi, 'queue' | 'viewerId'>): AttentionRequest[] {
  const all = api.queue('all', 'actionable')
    .flatMap((row) => toAnswer(row, api.viewerId))
    .filter((one) => inList(one, 'all', 'actionable', api.viewerId));
  const theirs = (one: AttentionRequest) => one.assigneeId != null && one.assigneeId === api.viewerId;
  return [...all.filter(theirs), ...all.filter((one) => one.assigneeId == null)];
}

/** Words that fill the card when they are few get smaller when they are many: a question can have 500 characters. */
export const sizeOf = (words: string): 'few' | 'some' | 'many' | 'most' =>
  (words.length <= 70 ? 'few' : words.length <= 140 ? 'some' : words.length <= 280 ? 'many' : 'most');

export function NeedsYou({ doors }: { doors: HomeDoors }) {
  const api = useAttentionOptional();
  // A shell without the store behind the bell cannot say what waits, so it does not say that nothing does.
  return api ? <Waiting api={api} doors={doors} /> : null;
}

function Waiting({ api, doors }: { api: AttentionApi; doors: HomeDoors }) {
  /* What waits can be here before it is known who is looking. Not known is not nothing. */
  const status = api.status === 'ready' && !api.viewerId ? 'loading' : api.status;
  const all = useKeptOrder(status === 'ready' ? waitsHere(api) : []);
  /* The open one stays open when another comes in before it. */
  const [picked, pick] = useState<string | null>(null);
  /* What the person is writing stays on the screen when its question is settled elsewhere. */
  const held = picked && !all.some((one) => one.id === picked) ? api.drafts.get(picked) : undefined;
  const gone = held && !held.sent ? held.read : undefined;
  const at = Math.max(0, all.findIndex((one) => one.id === picked));
  const open = gone ?? all[at];

  const openId = open?.id ?? null;
  useEffect(() => { if (openId && openId !== picked) pick(openId); }, [openId, picked]);

  /* Whoever goes on has seen it. The mark comes when they leave it, because what was seen goes behind what was not. */
  const { markSeen, readNames } = api;
  const [item, session] = [open?.entityId, open?.sourceWorkSessionId];
  useEffect(() => (item ? () => void markSeen(item) : undefined), [item, markSeen]);
  useEffect(() => { if (item) readNames(session ? [item, session] : [item]); }, [item, session, readNames]);

  if (open) {
    return (
      <Question key={open.id} request={open} doors={doors} gone={gone !== undefined}
        place={all.length > 1 && !gone ? `${at + 1} of ${all.length}` : null}
        onNext={all.length > 1 && !gone ? () => pick(all[(at + 1) % all.length]!.id) : undefined}
        onAnswered={() => pick(all.find((one) => one.id !== open.id)?.id ?? null)} />
    );
  }
  if (status === 'error') {
    return (
      <Calm title="This could not be loaded" action={{ text: 'Try again', run: api.refresh }}>
        tm8 does not know whether something needs you.
      </Calm>
    );
  }
  // Nothing is said while it is asked: "nothing needs you" would be a guess.
  if (status === 'loading') return <section className="hm-hero hm-calm" aria-busy="true" aria-label="Needs you" data-testid="home-needs-you" data-state="loading" />;
  return <Calm title="Nothing needs you">When an agent gets stuck, its question shows up here and you answer it on the spot.</Calm>;
}

/**
 * They keep the places they had when they came up: the bell puts what was seen behind what was not, and "Next question"
 * would lead from the first to the first.
 */
function useKeptOrder(all: readonly AttentionRequest[]): AttentionRequest[] {
  const order = useRef<readonly string[]>([]);
  const ids = all.map((one) => one.id);
  order.current = [...order.current.filter((id) => ids.includes(id)), ...ids.filter((id) => !order.current.includes(id))];
  return order.current.map((id) => all[ids.indexOf(id)]!);
}

function Calm({ title, action, children }: { title: string; action?: { text: string; run(): void }; children: ReactNode }) {
  return (
    <section className="hm-hero hm-calm" data-testid="home-needs-you" data-state="calm">
      <span className="hm-art" data-look="still" aria-hidden />
      <div className="hm-calm__in">
        <h1 className="hm-calm__title">{title}</h1>
        <p className="hm-calm__sub">{children}</p>
        {action ? <p><button type="button" className="hm-btn" onClick={action.run}>{action.text}</button></p> : null}
      </div>
    </section>
  );
}

function Question({ request, doors, gone, place, onNext, onAnswered }: {
  request: AttentionRequest; doors: HomeDoors; gone: boolean; place: string | null;
  onNext: (() => void) | undefined; onAnswered(): void;
}) {
  const { api, nameOf, session, pinned, asks, words, box, field, note, write, busy, problem, changed, readAgain, putAway, settle, form } =
    useAnswer({ request, above: '', gone, onAnswered });
  const now = useNow();
  const sends = useEnterSends();
  const { oneSurface } = useMobileSurface();
  const title = useId();

  /* An agent goes by what its session is called: that is its name everywhere on this page. */
  const asker = asks?.for === 'tm8' ? 'tm8' : session ? session.title : askerOf(request) ?? 'Somebody';
  const elsewhere = oneSurface ? asks?.phone : undefined;
  const only = answeredThere(request);
  const mine = request.assigneeId != null && request.assigneeId === api.viewerId;
  /* Then nobody reads an answer there, and tm8 posts it where the question stands. */
  const ended = !asks && !!session && request.sourceSessionLive === false;
  const then = gone ? '' : asks ? elsewhere ?? ((!only && asks.others) || asks.next)
    : ended ? `Your answer is posted on the ${pinned.label?.toLowerCase() ?? 'item'}.`
    : mine ? 'It waits for your answer.' : 'It waits for anyone here.';

  const screen = screenOf(request);
  const target = nameOf((asks ? null : request.sourceWorkSessionId) ?? request.entityId);
  const openIt = () => (asks && screen && !elsewhere ? doors.openView(screen) : doors.openEntity(target.id, target.kind));
  const doorWords = !asks && session ? 'Open its work' : (!elsewhere && asks?.open) || `Open the ${target.label?.toLowerCase() ?? 'item'}`;
  const link = (label: string, press: () => void) => <button key={label} type="button" className="hm-link" disabled={busy} onClick={press}>{label}</button>;

  return (
    /* Dark in every look, so that a question stands out on a light page: an always-dark scope, as the terminal's is. */
    <section ref={box} className="cv2-root hm-hero hm-ask" data-theme="dark" data-always-dark="true" tabIndex={-1} aria-labelledby={title} data-testid="home-needs-you" data-state="asks" data-request={request.id} data-size={sizeOf(words)}>
      <span className="hm-art" data-look="lit" aria-hidden />
      <div className="hm-ask__in">
        <p className="hm-ask__top">Needs you{place ? <> <span>{place}</span></> : null}</p>
        <div className="hm-ask__room" />
        <h1 id={title} className="hm-ask__words">{words}</h1>
        <p className="hm-ask__who">
          <strong>{asker}</strong> {asks?.for === 'tm8' ? 'wrote' : 'asked'} {past(instant(request.createdAt), now)}{ended ? ' and has ended since' : ''}.{then ? <span className={asks || ended ? undefined : 'hm-ask__waits'}> {then}</span> : null}
        </p>
        <form className="hm-ask__form" {...form}>
          {asks ? null : (
            <div className="hm-ask__field">
              <div className="dt-host dt-line">
                <textarea ref={field} data-keeps-draft rows={1} maxLength={1000} aria-label="Your answer" placeholder="Your answer" enterKeyHint={sends ? 'send' : 'enter'}
                  value={note} readOnly={busy || gone} onChange={(event) => write(event.target.value)}
                  onKeyDown={(event) => {
                    if (!isSendKey(event, sends)) return;
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }} />
                <Mic />
              </div>
              {gone || changed ? null : (
                <button key="send" type="submit" className="hm-ask__send" disabled={busy} aria-label="Send your answer"><span>{busy ? 'Sending' : 'Send'}</span><Up /></button>
              )}
            </div>
          )}
          {gone ? <p className="hm-ask__problem" role="alert">This was settled while you were writing. What you wrote was not sent.</p>
            : changed ? <p className="hm-ask__problem" role="alert">This changed while you were answering.{changed.reason === request.reason ? null : ` It said: “${changed.reason}”`} Read it again before you answer.</p>
            : problem ? <p className="hm-ask__problem" role="alert">{problem}</p> : null}
          <div className="hm-ask__more">
            {gone ? link('Put it away', putAway) : changed ? link('I read it', readAgain) : (
              <>
                {asks ? <button key="open" type="button" className="hm-btn" disabled={busy} onClick={openIt}>{doorWords}</button> : link(doorWords, openIt)}
                {only ? null : link('Resolve', settle)}
              </>
            )}
            {onNext ? link('Next question', onNext) : null}
          </div>
        </form>
      </div>
    </section>
  );
}

const Up = () => (
  <svg aria-hidden="true" width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M8 13V3.4" /><path d="M4 7.2 8 3.2l4 4" /></svg>
);
