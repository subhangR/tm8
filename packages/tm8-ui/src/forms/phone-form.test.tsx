// @vitest-environment jsdom
/**
 * A form opened on a phone (26 Dec 2026): the phone page of a form is its
 * questions and Submit, not only its title and links.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { EntityDetail } from '@tm8/contract';
import { phoneBodyFor } from '../bridges/phone';
import { PhoneEntityPage } from '../mobile-pages';
import { createFixtureFormsPort } from './fixture-port';
import { FORM_FIXTURE_FORMS, FORM_FIXTURE_IDS } from './fixtures';
import { FormsPortProvider } from './seam';

afterEach(() => cleanup());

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
