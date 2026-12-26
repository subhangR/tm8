/**
 * A FORM ON A PHONE: its questions and Submit, on its own page.
 *
 * The phone draws a form through the generic `PhoneEntityPage`, which showed
 * the title, the description and the links, and no question at all: whoever
 * opened an approval link on a phone had nothing to answer (26 Dec 2026), and
 * had to find the requesting session under Linked and its Answer button.
 *
 * This is the computer's Fill view (the same `FillTab` over the same forms
 * port), without the author's Build and Responses tabs, which a phone reader
 * does not need. `phone-form.css` makes it a phone page: 16 px text, answers
 * at least 44 px tall, and Submit as one full-width button under the last question.
 *
 * THE ROUND ACTION BUTTON STAYS OFF THE QUESTIONS. It floats over the bottom
 * right corner, where it covered the 'Optional' label and the right end of an
 * answer (26 Dec 2026). While the end of the form is still below that corner
 * the page marks itself `data-fab="away"` and `phone-form.css` hides the
 * button; it comes back once the reader is past Submit, over Linked and
 * Messages, and whenever it holds focus or its menu is open.
 */

/** The bottom strip the round button can cover: 56px button, its 12px offset, and air. */
export const FAB_CLEARANCE_PX = 88;

/**
 * Is the end of the form still under the button's strip? Off a real browser
 * (no IntersectionObserver) nothing is hidden.
 */
function useFormReachesFab(end: RefObject<HTMLElement | null>): boolean {
  const [reaches, setReaches] = useState(() => typeof IntersectionObserver !== 'undefined');
  useEffect(() => {
    const el = end.current;
    if (!el || typeof IntersectionObserver === 'undefined') { setReaches(false); return; }
    const io = new IntersectionObserver(([entry]) => {
      if (!entry?.rootBounds) return;
      setReaches(entry.boundingClientRect.top >= entry.rootBounds.bottom);
    }, { rootMargin: `0px 0px -${FAB_CLEARANCE_PX}px 0px`, threshold: [0, 1] });
    io.observe(el);
    return () => io.disconnect();
  }, [end]);
  return reaches;
}
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { EntityDetail } from '@tm8/contract';
import { Markdown } from '../kit';
import { FillTab } from './FillTab';
import { FormStatusChip, FormsNavContext } from './parts';
import { useQuestionnaire } from './useQuestionnaire';
import './questionnaire.css';
import './phone-form.css';

export function PhoneFormBody({ detail, onOpenEntity }: {
  detail: Pick<EntityDetail, 'id' | 'title' | 'version' | 'content'> & Partial<Pick<EntityDetail, 'capabilities'>>;
  onOpenEntity?: (id: string) => void;
}) {
  const q = useQuestionnaire(detail);
  const content = q.form?.content;
  const end = useRef<HTMLSpanElement>(null);
  const fabAway = useFormReachesFab(end);
  return (
    <FormsNavContext.Provider value={onOpenEntity ?? null}>
      <div className="pform" data-testid="phone-form" data-fab={fabAway ? 'away' : undefined}>
        {/* The page's own h1 is kept for screen readers; this is the visible one. */}
        <p className="pform__title" aria-hidden="true">{detail.title || 'Untitled'}</p>
        {content ? (
          <>
            <FormStatusChip status={content.status} />
            {content.description ? <Markdown source={content.description} className="pn-prose pform__desc" /> : null}
          </>
        ) : null}
        {!q.form ? (
          q.detailError
            ? <p className="fq__issues" role="alert">This form’s questions didn’t load: {q.detailError}</p>
            : <p className="qn-muted">Loading the form…</p>
        ) : (
          <>
            {q.error ? <p className="fq__issues" role="alert">{q.error}</p> : null}
            {q.loading ? (q.error ? null : <p className="qn-muted">Loading…</p>) : <FillTab q={q} />}
          </>
        )}
        <span ref={end} className="pform__end" aria-hidden="true" />
      </div>
    </FormsNavContext.Provider>
  );
}
