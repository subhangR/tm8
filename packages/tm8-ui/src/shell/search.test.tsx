// @vitest-environment jsdom
/** SEARCH: it narrows, keeps its order, finds a thing under its old name, and says when it found nothing or was not answered. */
import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CollectionQuery, CollectionResult, EntitySummary } from '@tm8/contract';
import { deferredActions, type ActionContext } from '../domain';
import { FIXTURE_SPACE_ID, docLayoutSpec, taskGuideLines, taskUuidTitle } from '../fixtures';
import { CommandPalette, type CommandPaletteProps, type PaletteView } from './CommandPalette';
import { useSpaceSearch } from './useSpaceSearch';

const ctx: ActionContext = { spaceId: FIXTURE_SPACE_ID };
const VIEWS: PaletteView[] = [
  { id: 'route:work', label: 'Home' },
  { id: 'kind:work_session', label: 'Agents' },
  { id: 'kind:task', label: 'Tasks', hint: 'g t' },
  { id: 'kind:credential', label: 'Logins' },
  { id: 'kind:worktree', label: 'Project copies' },
  { id: 'new:work_session', label: 'Start an agent', group: 'new' },
  { id: 'new:task', label: 'New task', group: 'new' },
  { id: 'file:a', label: 'a.ts — tm8 · src/a.ts', group: 'files' },
];

const mount = (over: Partial<CommandPaletteProps> = {}) => render(<CommandPalette open results={[]} views={VIEWS} ctx={ctx} {...over} />);
const field = () => screen.getByRole('combobox', { name: 'Search this space' });
const type = (text: string) => fireEvent.change(field(), { target: { value: text } });
const groups = () => [...screen.getByTestId('command-palette').querySelectorAll('.pal__group')].map((node) => node.textContent);
const rows = () => screen.queryAllByTestId('palette-row').map((row) => row.querySelector('.pal__row-label')?.textContent);

describe('the search', () => {
  it('starts with what changed last, then every place, then what can be made', () => {
    mount({ results: [taskGuideLines] });
    expect(groups()).toEqual(['Recent', 'Go to', 'New']);
    expect(rows()).toContain('Agents');
  });

  it('narrows as you type: places, things to make, entries, files, in that order', () => {
    mount({ results: [taskGuideLines] });
    type('task');
    expect(groups()).toEqual(['Go to', 'New', 'In this space']);
    expect(rows()).toEqual(['Tasks', 'New task', 'Session tree guide lines']);
  });

  it('keeps no row that does not have every word', () => {
    mount();
    type('new task');
    expect(rows()).toEqual(['New task']);
    type('xyzzy');
    expect(rows()).toEqual([]);
    expect(screen.getByRole('status').textContent).toBe('Nothing here is called “xyzzy”.');
  });

  it.each([['session', ['Agents', 'Start an agent']], ['launch', ['Start an agent']], ['credential', ['Logins']], ['worktree', ['Project copies']], ['workspace', ['Home']]])(
    'finds a thing under the name it had: “%s”',
    (old, now) => {
      mount();
      type(old);
      expect(rows()).toEqual(now);
    },
  );

  it('shows no id as a name', () => {
    mount({ results: [taskUuidTitle] });
    expect(rows()[0]).toBe('A task without a name');
    expect(screen.getByTestId('command-palette').textContent).not.toContain(taskUuidTitle.title);
  });

  it('says what is not built yet, with its reason, only to whoever looks for it', () => {
    mount();
    expect(screen.queryAllByTestId('palette-disabled-row')).toHaveLength(0);
    for (const action of deferredActions()) {
      type(action.label);
      const row = screen.getAllByTestId('palette-disabled-row').find((one) => one.textContent?.includes(action.label))!;
      expect(row.getAttribute('aria-disabled')).toBe('true');
      expect(row.querySelector('.hon-tip')?.textContent?.length ?? 0, action.label).toBeGreaterThan(0);
    }
  });

  it('the arrows walk the rows and never stop on what is not built; Enter opens the one that is chosen', () => {
    const onOpenView = vi.fn();
    const onDismiss = vi.fn();
    mount({ onOpenView, onDismiss });
    type('task');
    expect(field().getAttribute('aria-activedescendant')).toContain('kind:task');
    for (let i = 0; i < 9; i += 1) fireEvent.keyDown(field(), { key: 'ArrowDown' });
    expect(field().getAttribute('aria-activedescendant')).toContain('new:task');
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(onOpenView).toHaveBeenCalledExactlyOnceWith('new:task');
    expect(onDismiss).toHaveBeenCalled();
  });

  it('hands over an entry with its type; Esc closes this window and nothing else', () => {
    const onOpenEntity = vi.fn();
    const onDismiss = vi.fn();
    mount({ results: [docLayoutSpec], onOpenEntity, onDismiss });
    fireEvent.click(screen.getByText('Layout spec'));
    expect(onOpenEntity).toHaveBeenCalledWith(docLayoutSpec.id, 'doc');
    onDismiss.mockClear();
    expect(fireEvent.keyDown(field(), { key: 'Escape' })).toBe(false);
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it('keeps the chosen row when entries come in below it', () => {
    const { rerender } = mount();
    type('task');
    fireEvent.keyDown(field(), { key: 'ArrowDown' });
    rerender(<CommandPalette open results={[taskGuideLines, docLayoutSpec]} views={VIEWS} ctx={ctx} />);
    expect(field().getAttribute('aria-activedescendant')).toContain('new:task');
  });

  it('says that the server did not answer, and asks it again', () => {
    const onTryAgain = vi.fn();
    mount({ state: 'failed', onTryAgain });
    expect(screen.getByRole('status').textContent).toContain('The server did not answer');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onTryAgain).toHaveBeenCalledOnce();
  });

  it('is empty again each time it opens', () => {
    const onQueryChange = vi.fn();
    const { rerender } = mount({ onQueryChange });
    type('task');
    rerender(<CommandPalette open={false} results={[]} views={VIEWS} ctx={ctx} onQueryChange={onQueryChange} />);
    rerender(<CommandPalette open results={[]} views={VIEWS} ctx={ctx} onQueryChange={onQueryChange} />);
    expect((field() as HTMLInputElement).value).toBe('');
    expect(onQueryChange).toHaveBeenLastCalledWith('');
  });
});

describe('what it finds in the space', () => {
  const page = (items: EntitySummary[]) => ({ query: {}, page: { items, nextCursor: null } }) as unknown as CollectionResult;
  function Harness({ query }: { query: (input: CollectionQuery) => Promise<CollectionResult> }) {
    const [typed, setTyped] = useState('');
    const found = useSpaceSearch({ query, spaceId: FIXTURE_SPACE_ID, open: true, typed });
    return <CommandPalette open results={found.rows} state={found.state} onTryAgain={found.again} views={[]} ctx={ctx} onQueryChange={setTyped} />;
  }

  it('is what the server finds by the words, in every type, and not what this page has read', async () => {
    const query = vi.fn(async (input: CollectionQuery) => page(input.filters?.words ? [docLayoutSpec] : [taskGuideLines]));
    render(<Harness query={query} />);
    await waitFor(() => expect(rows()).toEqual(['Session tree guide lines']));
    expect(query.mock.calls[0]![0]).toMatchObject({ limit: 8, sort: 'activityAt_desc' });
    type('layout');
    await waitFor(() => expect(rows()).toEqual(['Layout spec']));
    const asked = query.mock.calls.at(-1)![0];
    expect(asked.filters?.words).toBe('layout');
    expect(asked.kinds).toEqual(expect.arrayContaining(['task', 'doc', 'commit', 'credential']));
  });

  it('asks once for a word that is typed in one go', async () => {
    const query = vi.fn(async (input: CollectionQuery) => page(input.filters?.words ? [docLayoutSpec] : []));
    render(<Harness query={query} />);
    for (const text of ['l', 'la', 'lay', 'layo', 'layout']) type(text);
    await waitFor(() => expect(rows()).toEqual(['Layout spec']));
    expect(query.mock.calls.filter(([input]) => input.filters?.words)).toHaveLength(1);
  });

  it('says so when the server is not there, and finds it when asked again', async () => {
    let there = false;
    const query = vi.fn(async (input: CollectionQuery) => {
      if (input.filters?.words && !there) throw new Error('offline');
      return page(input.filters?.words ? [docLayoutSpec] : []);
    });
    render(<Harness query={query} />);
    type('layout');
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('The server did not answer'));
    there = true;
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })); });
    await waitFor(() => expect(rows()).toEqual(['Layout spec']));
  });
});
