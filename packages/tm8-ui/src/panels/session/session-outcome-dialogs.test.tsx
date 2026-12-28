// @vitest-environment jsdom
/**
 * HOW AN AGENT ENDS (spec D1 §5.4, §5.5): the dialogs, as presentation over a
 * port. Scenarios 6, 7 and 13 of §9 are the UI half proved here; the hook that
 * performs the commands is pinned in `views/usePanelPrimaries.test`.
 */
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { CollabError } from '@tm8/contract';
import { retiredWordsIn } from '../../domain/words';
import {
  SessionCompleteDialog,
  SessionReopenDialog,
  SessionTerminateDialog,
  refusalOf,
  type SessionOutcomeFacts,
} from './SessionOutcomeDialogs';

const facts = (over: Partial<SessionOutcomeFacts> = {}): SessionOutcomeFacts => ({
  title: 'Fix the login bug',
  claims: [
    { taskId: 't-a', title: 'Task A', status: 'working' },
    { taskId: 't-b', title: 'Task B', status: 'in_review' },
  ],
  latestMessage: { id: 'm-1', body: 'Done: A merged, B in review.', author: 'Scout', createdAt: '2026-10-06T11:00:00Z' },
  ...over,
});

async function settle() {
  await act(async () => { await Promise.resolve(); });
}
/** Why a button cannot be pressed now. It keeps its place for the keyboard, and says so. */
const held = (button: HTMLElement) => (button.getAttribute('aria-disabled') === 'true' ? button.title : null);

describe('close it as done', () => {
  it('has its latest message as its last word, and its tasks with how each stands', async () => {
    const view = render(<SessionCompleteDialog load={async () => facts()} onComplete={vi.fn()} onCancel={vi.fn()} />);
    await settle();
    expect(view.getByTestId('session-receipt-latest').textContent).toContain('Done: A merged, B in review.');
    const claims = view.getAllByTestId('session-claim').map((li) => li.getAttribute('data-claim-status'));
    expect(claims).toEqual(['working', 'in_review']);
    expect(view.getAllByTestId('session-claim').map((li) => li.textContent)).toEqual(['Task Aat work', 'Task Bwaits to be looked at']);
    expect(retiredWordsIn(view.container.textContent!)).toEqual([]);
  });

  it('scenario 7: a task that it still works on holds it back, says so, and is handed over with a note', async () => {
    let current = facts();
    const onHandOff = vi.fn(async () => {
      current = facts({ claims: [{ taskId: 't-b', title: 'Task B', status: 'in_review' }] });
    });
    const onComplete = vi.fn().mockResolvedValue(undefined);
    const view = render(
      <SessionCompleteDialog load={async () => current} onComplete={onComplete} onHandOff={onHandOff} onCancel={vi.fn()} />,
    );
    await settle();
    expect(held(view.getByTestId('session-complete-dialog-go'))).toBe('It still works on a task. Hand it over first');
    fireEvent.click(view.getByTestId('session-complete-dialog-go'));
    expect(onComplete).not.toHaveBeenCalled();

    fireEvent.click(view.getByRole('button', { name: 'Hand over' }));
    expect(held(view.getByTestId('session-handoff-go'))).toBe('Say where it stands first');
    fireEvent.change(view.getByTestId('session-handoff-note'), { target: { value: 'Needs DB access' } });
    fireEvent.click(view.getByTestId('session-handoff-go'));
    await waitFor(() => expect(onHandOff).toHaveBeenCalledWith('t-a', 'Needs DB access'));
    await waitFor(() => expect(held(view.getByTestId('session-complete-dialog-go'))).toBeNull());

    fireEvent.click(view.getByTestId('session-complete-dialog-go'));
    await waitFor(() => expect(onComplete).toHaveBeenCalledWith({ receiptMessageId: 'm-1', closeProcess: true }));
  });

  it('its terminal ends too, unless somebody wants to keep it (Q3)', async () => {
    const onComplete = vi.fn().mockResolvedValue(undefined);
    const view = render(
      <SessionCompleteDialog
        load={async () => facts({ claims: [] })}
        onComplete={onComplete}
        onCancel={vi.fn()}
      />,
    );
    await settle();
    const box = view.getByTestId('session-close-process') as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    fireEvent.click(view.getByTestId('session-complete-dialog-go'));
    await waitFor(() => expect(onComplete).toHaveBeenCalledWith({ receiptMessageId: 'm-1', closeProcess: false }));
  });

  it('scenario 13: it left no word at all, so somebody writes one, and nothing is sent before that', async () => {
    const onComplete = vi.fn().mockResolvedValue(undefined);
    const view = render(
      <SessionCompleteDialog load={async () => facts({ claims: [], latestMessage: null })} onComplete={onComplete} onCancel={vi.fn()} />,
    );
    await settle();
    const go = view.getByTestId('session-complete-dialog-go');
    expect(held(go)).toBe('Write its last word first');
    fireEvent.change(view.getByTestId('session-receipt-text'), { target: { value: 'Explored the logs; nothing to fix.' } });
    expect(held(go)).toBeNull();
    fireEvent.click(go);
    await waitFor(() => expect(onComplete).toHaveBeenCalledWith({
      receiptText: 'Explored the logs; nothing to fix.',
      closeProcess: true,
    }));
  });

  it('stays when the server refuses, with the reason and the tasks that the server names', async () => {
    const refusal = new CollabError('invariant_violation', 'claims open', {
      details: { reason: 'claims_open', tasks: [{ reason: 'claims_open', taskId: 't-c', title: 'Task C', status: 'working', claimStatus: 'working' }] },
    });
    const onComplete = vi.fn().mockRejectedValue(refusal);
    const view = render(
      <SessionCompleteDialog load={async () => facts({ claims: [] })} onComplete={onComplete} onCancel={vi.fn()} />,
    );
    await settle();
    fireEvent.click(view.getByTestId('session-complete-dialog-go'));
    const alert = await view.findByTestId('session-complete-dialog-error');
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.getAttribute('data-reason')).toBe('claims_open');
    expect(view.getByTestId('session-complete-dialog').textContent).toContain('Task C');
    expect(held(view.getByTestId('session-complete-dialog-go'))).toContain('It still works on a task');
  });

  it('when the server finds no last word there is a field for one', async () => {
    const onComplete = vi.fn().mockRejectedValue(
      new CollabError('invariant_violation', 'no receipt', { details: { reason: 'receipt_required' } }),
    );
    const view = render(<SessionCompleteDialog load={async () => facts({ claims: [] })} onComplete={onComplete} onCancel={vi.fn()} />);
    await settle();
    fireEvent.click(view.getByTestId('session-complete-dialog-go'));
    await view.findByTestId('session-receipt-text');
    expect(view.getByTestId('session-complete-dialog-error').getAttribute('data-reason')).toBe('receipt_required');
  });

  it('refusalOf reads details.reason and the task list', () => {
    const r = refusalOf(new CollabError('invariant_violation', 'x', {
      details: { reason: 'claims_open', tasks: [{ taskId: 't1', title: 'A', claimStatus: 'waiting' }] },
    }));
    expect(r).toMatchObject({ reason: 'claims_open', tasks: [{ taskId: 't1', title: 'A', status: 'waiting' }] });
    expect(refusalOf(new Error('boom'))).toMatchObject({ reason: null, message: 'boom' });
  });
});

describe('stop it, while its work is open', () => {
  it('says that its work is open, on what it works, and what becomes of that', async () => {
    const view = render(
      <SessionTerminateDialog load={async () => facts()} onCompleteAndClose={vi.fn()} onStop={vi.fn()} onCancel={vi.fn()} />,
    );
    await settle();
    const dialog = view.getByTestId('session-terminate-dialog');
    expect(dialog.textContent).toContain('Its work is still openFix the login bug');
    expect(view.getAllByTestId('session-claim').map((li) => li.textContent)).toEqual(['Task Aat work', 'Task Bwaits to be looked at']);
    expect(dialog.textContent).toContain('Stopped, it lets go of these tasks, and they stay open. You can start it again later.');
    expect(retiredWordsIn(dialog.textContent!)).toEqual([]);
  });

  it('scenario 6: Stop it stops it; what the server says against it stays in the dialog', async () => {
    const onStop = vi.fn()
      .mockRejectedValueOnce(new Error('node unreachable'))
      .mockResolvedValueOnce(undefined);
    const view = render(
      <SessionTerminateDialog load={async () => facts()} onCompleteAndClose={vi.fn()} onStop={onStop} onCancel={vi.fn()} />,
    );
    await settle();
    fireEvent.click(view.getByTestId('session-terminate-dialog-stop'));
    expect((await view.findByTestId('session-terminate-dialog-error')).textContent).toBe('node unreachable');
    fireEvent.click(view.getByTestId('session-terminate-dialog-stop'));
    await waitFor(() => expect(onStop).toHaveBeenCalledTimes(2));
  });

  it('its work was good after all: that leads to closing it. Cancel has the keyboard', async () => {
    const onCompleteAndClose = vi.fn();
    const view = render(
      <SessionTerminateDialog load={async () => facts()} onCompleteAndClose={onCompleteAndClose} onStop={vi.fn()} onCancel={vi.fn()} />,
    );
    await settle();
    expect(document.activeElement?.textContent).toBe('Cancel');
    fireEvent.click(view.getByTestId('session-terminate-dialog-complete'));
    expect(onCompleteAndClose).toHaveBeenCalledTimes(1);
  });
});

it('one that was closed goes on when somebody asks for it, and a refusal stays beside the button', async () => {
  const onReopen = vi.fn().mockRejectedValueOnce(new Error('The folder of this agent is gone.')).mockResolvedValueOnce(undefined);
  const view = render(<SessionReopenDialog title="Fix the login bug" onReopen={onReopen} onCancel={vi.fn()} />);
  expect(view.getByTestId('session-reopen-dialog').textContent).toContain('It goes on where it was closed. Its last word stays in its history.');
  fireEvent.click(view.getByTestId('session-reopen-dialog-go'));
  expect((await view.findByTestId('session-reopen-dialog-error')).textContent).toBe('The folder of this agent is gone.');
  fireEvent.click(view.getByTestId('session-reopen-dialog-go'));
  await waitFor(() => expect(onReopen).toHaveBeenCalledTimes(2));
});
