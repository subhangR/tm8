// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FormPreview, formatExactTotal, type FormPreviewData } from './FormPreview';

afterEach(cleanup);
const now = () => Date.parse('2026-12-05T10:00:00Z');
function fixture(): FormPreviewData {
  return { previewId: 'fake-preview', merchantOrigin: 'http://travel.test',
    actionSummary: 'POST http://travel.test/declaration', expiresAt: '2026-12-05T10:05:00Z',
    fields: [{ fieldRef: 'name', label: 'Full name', displayValue: 'FAKE-CANARY-HIDDEN', redacted: true },
      { fieldRef: 'seat', label: 'Seat', displayValue: 'Window', redacted: false }],
    total: { minorUnits: '1099', currency: 'INR', exponent: 2 }, mismatches: [] };
}
describe('redacted form preview UI', () => {
  it('shows full destination/action/method/all fields and exact total; masks even an erroneous raw redacted value', async () => {
    const request = vi.fn(async () => {}); const cancel = vi.fn();
    const view = render(<FormPreview preview={fixture()} onRequestApproval={request} onCancel={cancel} now={now} />);
    expect(view.container.textContent).toContain('http://travel.test/declaration');
    expect(view.container.textContent).toContain('POST'); expect(view.container.textContent).toContain('Full name (Masked)');
    expect(view.container.textContent).toContain('[masked]'); expect(view.container.textContent).not.toContain('FAKE-CANARY');
    expect(view.container.textContent).toContain('Window'); expect(view.container.textContent).toContain('INR 10.99');
    fireEvent.click(screen.getByText('Approve these details'));
    await waitFor(() => expect(request).toHaveBeenCalledWith('fake-preview'));
    await waitFor(() => expect((screen.getByText('Approve these details') as HTMLButtonElement).disabled).toBe(true));
    fireEvent.click(screen.getByText('Cancel')); expect(cancel).toHaveBeenCalledTimes(1);
  });
  it.each(['expiry', 'mismatch'])('blocks %s previews before requesting approval', failure => {
    const preview = fixture(); const request = vi.fn();
    if (failure === 'expiry') preview.expiresAt = '2026-12-05T10:00:00Z';
    else preview.mismatches.push({ code: 'changed', fieldRef: null, expected: 'FAKE-CANARY', actual: 'FAKE-CANARY' });
    const view = render(<FormPreview preview={preview} onRequestApproval={request} onCancel={vi.fn()} now={now} />);
    fireEvent.click(screen.getByText('Approve these details')); expect(request).not.toHaveBeenCalled();
    expect(view.container.textContent).not.toContain('FAKE-CANARY');
  });
  it('suppresses raw adapter failures and allows review request retry', async () => {
    const request = vi.fn().mockRejectedValueOnce(new Error('FAKE-CANARY-ERROR')).mockResolvedValue(undefined);
    const view = render(<FormPreview preview={fixture()} onRequestApproval={request} onCancel={vi.fn()} now={now} />);
    fireEvent.click(screen.getByText('Approve these details'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Approval review could not be requested.'));
    expect(view.container.textContent).not.toContain('FAKE-CANARY');
    fireEvent.click(screen.getByText('Approve these details')); await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  });
  it('formats large minor-unit totals without floating point loss', () => {
    expect(formatExactTotal({ minorUnits: '999999999999999999999999', currency: 'USD', exponent: 2 })).toBe('USD 9999999999999999999999.99');
    expect(formatExactTotal({ minorUnits: '0', currency: 'JPY', exponent: 0 })).toBe('JPY 0');
  });
  it('checks expiry at the click even before the next timer render', () => {
    let clock = now(); const request = vi.fn();
    render(<FormPreview preview={fixture()} onRequestApproval={request} onCancel={vi.fn()} now={() => clock} />);
    clock += 300_000; fireEvent.click(screen.getByText('Approve these details'));
    expect(request).not.toHaveBeenCalled();
  });
  it('an earlier pending request cannot disable a newly received preview', async () => {
    let resolve!: () => void;
    const request = vi.fn(() => new Promise<void>(done => { resolve = done; }));
    const cancel = vi.fn();
    const view = render(<FormPreview preview={fixture()} onRequestApproval={request} onCancel={cancel} now={now} />);
    fireEvent.click(screen.getByText('Approve these details'));
    const next = { ...fixture(), previewId: 'fake-new-preview' };
    view.rerender(<FormPreview preview={next} onRequestApproval={request} onCancel={cancel} now={now} />);
    await act(async () => { resolve(); });
    expect((screen.getByText('Approve these details') as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText('Approval review requested.')).toBeNull();
  });
});
