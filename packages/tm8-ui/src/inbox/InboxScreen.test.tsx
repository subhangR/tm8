// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { NotificationItem } from '@tm8/contract';
import { InboxScreen } from './InboxScreen';

afterEach(cleanup);

function inbox(items: NotificationItem[]) {
  return { items, nextCursor: null, error: null, marking: false, markError: null,
    markRead: vi.fn(async () => {}), markAllRead: vi.fn(async () => {}) };
}

it('keeps an empty inbox free of disabled actions and filters', () => {
  render(<InboxScreen data={inbox([])} />);
  expect(screen.getByRole('status').textContent).toContain('all caught up');
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByText(/seam|teammate/i)).toBeNull();
});

it('filters notifications and still marks the opened row and the whole page', () => {
  const date = '2026-07-22T08:00:00Z';
  const item: NotificationItem = {
    id: 'one', kind: 'mention', spaceId: 's', createdAt: date, readAt: null,
    recipient: { id: 'ada', kind: 'member', displayName: 'Ada', isAgent: false },
  };
  const data = inbox([item, { ...item, id: 'two', kind: 'assignment', readAt: date }]);
  const open = vi.fn();
  render(<InboxScreen data={data} onOpenNotification={open} />);
  fireEvent.click(screen.getByText('Unread'));
  expect(screen.getAllByTestId('inbox-row')).toHaveLength(1);
  fireEvent.click(screen.getByTestId('inbox-row').querySelector('button')!);
  expect(data.markRead).toHaveBeenCalledWith('one');
  expect(open).toHaveBeenCalledWith(expect.objectContaining({ id: 'one' }));
  fireEvent.click(screen.getByText('Type'));
  fireEvent.click(screen.getByLabelText('assignment'));
  expect(screen.queryByTestId('inbox-row')).toBeNull();
  fireEvent.click(screen.getByText('Clear filters'));
  expect(screen.getAllByTestId('inbox-row')).toHaveLength(2);
  fireEvent.click(screen.getByText('Mark all as read'));
  expect(data.markAllRead).toHaveBeenCalledOnce();
});
