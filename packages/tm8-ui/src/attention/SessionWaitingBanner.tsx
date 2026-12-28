/**
 * WHAT THIS CHAT OR AGENT ASKED, over its page: the question in one line, and under it, when it is opened, the way to answer
 * it. Only what it really asked is here: that it is quiet is no question. Answered, the next one follows.
 *
 * Whoever wants to say something without answering writes to it, in the box below.
 */
import { useMemo, useState } from 'react';
import { Button, StateMark } from '../kit';
import { isActionable } from './attention-selectors';
import { useAttentionOptional } from './attention-store';
import { doorsOf } from './AttentionBlock';
import { RequestCards } from './RequestCards';
import './attention-surfaces.css';
import './needs-you.css';

export function SessionWaitingBanner({ sessionId }: { sessionId: string }) {
  const api = useAttentionOptional();
  const [open, setOpen] = useState(false);
  /* What was put away is kept beside the store, so nobody else says that it is gone. */
  const [, setAnswers] = useState(0);
  const doors = useMemo(() => doorsOf(undefined), []);
  const asked = (api?.queue('all', 'all') ?? []).flatMap(({ requests }) => requests).filter((r) => r.sourceWorkSessionId === sessionId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  /* What was being written when it was settled elsewhere stays. */
  const unsent = [...(api?.drafts.values() ?? [])].filter(({ read, sent }) => !sent && read.sourceWorkSessionId === sessionId && !asked.some(({ id }) => id === read.id)).map(({ read }) => read);
  const first = asked.find(isActionable) ?? asked[0] ?? unsent[0];
  if (!api || !first) return null;
  const more = asked.length - 1;
  return (
    <section className="att-banner" role="status" aria-label="What it asks" data-testid="session-waiting-banner" data-open={open || undefined}>
      <div className="att-banner__line">
        <StateMark tone={isActionable(first) ? 'wait' : 'quiet'}>{isActionable(first) ? 'Asks' : 'Tells you'}</StateMark>
        {open ? <span className="att-banner__reason" /> : <span className="att-banner__reason" title={first.reason} data-testid="session-waiting-reason">{first.reason}{more > 0 ? <small> and {more} more</small> : null}</span>}
        <Button aria-expanded={open} data-testid="session-waiting-answer" onClick={() => setOpen(!open)}>{open ? 'Close' : isActionable(first) ? 'Answer' : 'Read it'}</Button>
      </div>
      {open ? <div className="att-banner__in"><RequestCards requests={asked} unsent={unsent} noun="chat" doors={doors} onPageOf={sessionId} onAnswered={(_answered, left) => { setAnswers((n) => n + 1); if (left.length === 0) setOpen(false); }} /></div> : null}
    </section>
  );
}
