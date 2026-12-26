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
 */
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
  return (
    <FormsNavContext.Provider value={onOpenEntity ?? null}>
      <div className="pform" data-testid="phone-form">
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
      </div>
    </FormsNavContext.Provider>
  );
}
