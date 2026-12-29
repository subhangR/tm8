// @vitest-environment jsdom
/**
 * A form opened on a phone (26 Dec 2026): the phone page of a form is its
 * questions and Submit, not only its title and links.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
