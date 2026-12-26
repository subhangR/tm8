// @vitest-environment jsdom
/**
 * A form opened on a phone (26 Dec 2026): the phone page of a form is its
 * questions and Submit, not only its title and links.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EntityDetail } from '@tm8/contract';
import { phoneBodyFor } from '../bridges/phone';
import { PhoneEntityPage } from '../mobile-pages';
import { createFixtureFormsPort } from './fixture-port';
import { FORM_FIXTURE_FORMS, FORM_FIXTURE_IDS } from './fixtures';
import { FormsPortProvider } from './seam';

const realScrollIntoView = Element.prototype.scrollIntoView;
afterEach(() => { cleanup(); vi.unstubAllGlobals(); Element.prototype.scrollIntoView = realScrollIntoView; });

function formDetail(id: string): EntityDetail {
  const f = FORM_FIXTURE_FORMS.find((x) => x.id === id)!;
  return {
    id: f.id, kind: 'form', title: f.title, version: f.version, updatedAt: '2026-12-26T08:00:00Z',
    content: { kind: 'form', ...f.content }, capabilities: { canEdit: false },
    connections: { incoming: [], outgoing: [] },
  } as unknown as EntityDetail;
}

describe('a form on the phone', () => {
  it('shows the questions and a Submit that sends the answer', async () => {
    const port = createFixtureFormsPort();
    const detail = formDetail(FORM_FIXTURE_IDS.migration);
    render(
      <FormsPortProvider port={port}>
        <PhoneEntityPage detail={detail} onOpenEntity={() => {}} bodySlot={phoneBodyFor(detail, {}, () => {})} />
      </FormsPortProvider>,
    );
    expect(screen.getByTestId('phone-form')).toBeTruthy();
    await screen.findByTestId('fill-form');
    // The reader's view only: no author tabs on a phone.
    expect(screen.queryByRole('tab', { name: /Build/ })).toBeNull();
    fireEvent.click(screen.getByLabelText(/Online backfill/));
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await screen.findByTestId('fill-submitted');
    expect(port.rows.some((r) => r.formId === FORM_FIXTURE_IDS.migration && r.status === 'submitted')).toBe(true);
  });

  it('keeps the title visible, once, over the questions', async () => {
    const port = createFixtureFormsPort();
    const detail = formDetail(FORM_FIXTURE_IDS.migration);
    render(
      <FormsPortProvider port={port}>
        <PhoneEntityPage detail={detail} onOpenEntity={() => {}} bodySlot={phoneBodyFor(detail, {}, () => {})} />
      </FormsPortProvider>,
    );
    expect(screen.getByRole('heading', { level: 1, name: detail.title })).toBeTruthy();
    expect(screen.getByText(detail.title, { selector: '.pform__title' })).toBeTruthy();
  });
});

function renderPhoneForm() {
  const port = createFixtureFormsPort();
  const detail = formDetail(FORM_FIXTURE_IDS.migration);
  render(
    <FormsPortProvider port={port}>
      <PhoneEntityPage detail={detail} onOpenEntity={() => {}} bodySlot={phoneBodyFor(detail, {}, () => {})} />
    </FormsPortProvider>,
  );
  return port;
}

describe('after Submit on the phone (F1, 26 Dec 2026)', () => {
  it('brings the Submitted note into view and gives it the focus', async () => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this); };
    renderPhoneForm();
    await screen.findByTestId('fill-form');
    expect(scrolled).toEqual([]);
    fireEvent.click(screen.getByLabelText(/Online backfill/));
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    const done = await screen.findByTestId('fill-submitted');
    expect(scrolled).toEqual([done]);
    expect(document.activeElement).toBe(done);
    expect(done.textContent).toMatch(/Submitted/);
  });

  it('does not move the page when the form opens already answered', async () => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this); };
    const port = renderPhoneForm();
    await screen.findByTestId('fill-form');
    fireEvent.click(screen.getByLabelText(/Online backfill/));
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await screen.findByTestId('fill-submitted');
    cleanup();
    scrolled.length = 0;
    const detail = formDetail(FORM_FIXTURE_IDS.migration);
    render(
      <FormsPortProvider port={port}>
        <PhoneEntityPage detail={detail} onOpenEntity={() => {}} bodySlot={phoneBodyFor(detail, {}, () => {})} />
      </FormsPortProvider>,
    );
    await screen.findByTestId('fill-submitted');
    expect(scrolled).toEqual([]);
  });
});

describe('the round action button stays off the questions (F2, 26 Dec 2026)', () => {
  type Report = (top: number) => void;
  function stubObserver(): { report: Report } {
    let cb: IntersectionObserverCallback = () => {};
    vi.stubGlobal('IntersectionObserver', class {
      constructor(c: IntersectionObserverCallback) { cb = c; }
      observe() {}
      disconnect() {}
    });
    return {
      report: (top) => act(() => cb([{
        boundingClientRect: { top } as DOMRectReadOnly,
        rootBounds: { bottom: 844 - 88 } as DOMRectReadOnly,
      } as IntersectionObserverEntry], {} as IntersectionObserver)),
    };
  }

  it('marks the page while the end of the form is still under the button', async () => {
    const io = stubObserver();
    renderPhoneForm();
    await screen.findByTestId('fill-form');
    const page = screen.getByTestId('phone-form');
    expect(page.dataset.fab).toBe('away');
    io.report(1400); // the end of the form is below the button's strip
    expect(page.dataset.fab).toBe('away');
    io.report(500); // the reader is past Submit
    expect(page.dataset.fab).toBeUndefined();
    io.report(-300); // and far past it, over Linked and Messages
    expect(page.dataset.fab).toBeUndefined();
  });

  it('hides nothing without IntersectionObserver', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    renderPhoneForm();
    await screen.findByTestId('fill-form');
    expect(screen.getByTestId('phone-form').dataset.fab).toBeUndefined();
  });
});
