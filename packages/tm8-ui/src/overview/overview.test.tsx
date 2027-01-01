// @vitest-environment jsdom
/** The overview panel's groups, its helpers, its one write, and the slide between spaces. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { workReads } from '../agents-board/reads';
import { ask, back, board, finished, ME, NOW, session, SPACE, workPort } from '../agents-board/work-board.testkit';
import { ShellFrameContext, type ShellFrameValue } from '../tab-workspace/view/context';
import { OverviewPanel } from './OverviewPanel';
import { SpaceStepper } from './SpaceStepper';
import { OVERVIEW_OPEN_KEY, overviewStore } from './store';
import { WithOverview } from './WithOverview';

const task = (id: string, title: string, status: string) => ({
  id, kind: 'task', title, activityAt: back(5), state: { kind: 'task', status, priority: 'medium', axes: {}, assignees: [], acceptance: { total: 2, completed: 1 } },
});
const asks = session(1, { title: 'Pick a colour', ask: ask(1, { words: 'Blue or green?' }), asks: 1 });
const busy = session(2, { title: 'Build the map', task: { id: '00000000-0000-4000-9000-000000000077', title: 'Map', status: 'working' } });
const over = session(3, { title: 'Old work', ...finished });

function mount(node: React.ReactNode) {
  const navigateView = vi.fn();
  const createEntity = vi.fn(async () => ({}));
  const onSelectSpace = vi.fn();
  const Switcher = () => null;
  const SwitcherAs = Switcher as React.FC<Record<string, unknown>>;
  const gate = {
    navigateView,
    switcherSlot: <SwitcherAs spaces={[{ id: 'a', name: 'One' }, { id: 'b', name: 'Two' }, { id: 'c', name: 'Three' }]} activeSpaceId="c" onSelectSpace={onSelectSpace} />,
    home: {
      viewerId: ME.id,
      agents: workReads(workPort({
        board: async () => board([asks, busy, over]),
        doing: async () => new Map([[busy.id, { step: { words: 'Reading the map', at: back(1) } as never, helpers: 1 }]]),
        inside: async () => ({ step: null, helpers: [{ key: 'h1', name: 'Explorer', model: null, step: { words: 'Counting rivers', at: back(1) } } as never] }),
      }), SPACE),
    },
    data: {
      spaceId: SPACE, reconcileCommand: vi.fn(),
      seam: {
        onEvent: () => () => undefined, commands: { createEntity },
        query: async ({ kinds }: { kinds: string[] }) => ({ page: { items: kinds[0] === 'task' ? [task('t1', 'Write notes', 'open'), task(busy.task!.id, 'Map', 'working')] : [] } }),
      },
    },
  };
  render(<ShellFrameContext.Provider value={{ gate, spaceId: SPACE } as unknown as ShellFrameValue}>{node}</ShellFrameContext.Provider>);
  return { navigateView, createEntity, onSelectSpace };
}

beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ['Date'] }); window.localStorage.clear(); overviewStore.setState({ open: false, plugins: false }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });
const group = (name: RegExp) => screen.getByRole('button', { name }).closest('section')!;

describe('the overview', () => {
  it('puts the question first, then what runs, what is to do and what ended', async () => {
    const { navigateView } = mount(<OverviewPanel />);
    await screen.findByText('Pick a colour');
    await screen.findByText('Write notes');
    expect([...document.querySelectorAll('.ov-group__head')].map((el) => el.textContent)).toEqual(['Needs you · 1', 'Working now · 1', 'To do · 1', 'Ended lately · 1']);
    expect(group(/^Needs you/).textContent).toContain('Blue or green?');
    fireEvent.click(screen.getByText('Pick a colour'));
    expect(navigateView).toHaveBeenCalledWith({ view: 'tabs', tab: asks.id });
  });

  it('hangs the task and the subagents under the session that uses them', async () => {
    mount(<OverviewPanel />);
    const working = await waitFor(() => { const at = group(/^Working now/); within(at).getByText('Explorer'); return at; });
    expect(working.textContent).toContain('Counting rivers');
    within(working).getByText('Map');
    fireEvent.click(screen.getByRole('button', { name: 'Subagents' }));
    expect(screen.queryByText('Pick a colour')).toBeNull();
    expect(screen.getByText('Build the map')).toBeTruthy();
  });

  it('adds a task, and says so when it was not saved', async () => {
    const { createEntity } = mount(<OverviewPanel />);
    const box = screen.getByRole('textbox', { name: 'Add a task' });
    createEntity.mockRejectedValueOnce(new Error('no'));
    fireEvent.change(box, { target: { value: 'Buy paint' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save the task' }));
    expect((await screen.findByRole('alert')).textContent).toContain('not saved');
    expect((box as HTMLInputElement).value).toBe('Buy paint');
    fireEvent.click(screen.getByRole('button', { name: 'Save the task' }));
    await waitFor(() => expect((box as HTMLInputElement).value).toBe(''));
    expect(createEntity).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'task', title: 'Buy paint' }));
  });

  it('opens with its keys, closes with its cross and remembers it', async () => {
    mount(<WithOverview><p>page</p></WithOverview>);
    fireEvent.keyDown(window, { altKey: true, metaKey: true, code: 'Period' });
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('overview-panel')).toBeNull();
    expect(window.localStorage.getItem(OVERVIEW_OPEN_KEY)).toBe('false');
  });

  it('slides to the space before and after, round the end', () => {
    const { onSelectSpace } = mount(<SpaceStepper />);
    fireEvent.click(screen.getByRole('button', { name: 'Next space: One' }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous space: Two' }));
    expect(onSelectSpace.mock.calls).toEqual([['a'], ['b']]);
  });
});
