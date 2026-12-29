// @vitest-environment jsdom
import { act, fireEvent, render, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { EntityId } from '@tm8/contract';
import { ask, back, board, ME, session as onBoard, workPort } from '../../agents-board/work-board.testkit';
import { AttentionProvider } from '../../attention';
import { fakeSeam, req, SPACE as ATTENTION_SPACE } from '../../attention/fake-attention-seam.test-support';
import { CreatedHereStrip } from './CreatedHereStrip';
import { fakeCreatedHereReader, madeSummary } from './created-here.test-support';

const CHAT = '019f0000-0000-7000-8000-00000000c0c0' as EntityId;
const SPACE = '019f0000-0000-7000-8000-000000000090';
const id = (n: number) => `019f0000-0000-7000-8000-${String(n).padStart(12, '0')}`;

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
    key: () => null,
    get length() { return map.size; },
  };
}

const session = (n: number, extra: Record<string, unknown> = {}) =>
  madeSummary({
    id: id(n), kind: 'work_session', parentId: CHAT, title: `Session ${n}`,
    state: { kind: 'work_session', status: 'running', agentTool: 'claude-code', model: 'claude-opus-5', shareMode: 'space', startedAt: null, exitedAt: null, teammate: { displayName: 'Worker' }, ...extra } as never,
  });
const task = (n: number, parentId: string | null = null) =>
  madeSummary({ id: id(n), kind: 'task', parentId, title: `Task ${n}` });

/** One of a menu of the chat: its field, then the entry. */
const choose = (view: ReturnType<typeof render>, field: 'type' | 'state', one: string) => {
  fireEvent.click(view.getByTestId(`created-here-${field}`));
  fireEvent.click(view.getByTestId(`created-here-${field}-${one}`));
};

describe('CreatedHereStrip', () => {
  it('renders nothing when the chat created nothing', async () => {
    const reader = fakeCreatedHereReader({});
    const view = render(<CreatedHereStrip chatId={CHAT} spaceId={SPACE} reader={reader} storage={memoryStorage()} />);
    await waitFor(() => expect(reader.calls.roots).toBe(1));
    expect(view.queryByTestId('created-here')).toBeNull();
  });

  /* It was a frame of up to 27 icon buttons; it is one line and one press. */
  it('is one line that says what was made and how many agents work, and one button', async () => {
    const reader = fakeCreatedHereReader({ roots: [session(1), session(2), task(3)] });
    const view = render(
      <CreatedHereStrip chatId={CHAT} spaceId={SPACE} reader={reader} storage={memoryStorage()} livenessOf={() => 'live'} />,
    );
    const line = await view.findByTestId('created-here-toggle');
    expect(view.getAllByRole('button')).toEqual([line]);
    expect(line.textContent).toBe('Made here 2 agents and 1 task2 working');
    expect(view.queryByTestId('created-here-body')).toBeNull();
    fireEvent.click(line);
    expect(view.getByTestId('created-here-body')).toBeTruthy();
    expect(view.getAllByTestId('created-here-kind').map((group) => [group.getAttribute('data-kind'), within(group).getAllByTestId('created-here-row').length]))
      .toEqual([['work_session', 2], ['task', 1]]);
    fireEvent.click(line);
    expect(view.queryByTestId('created-here-body')).toBeNull();
  });

  it('has the word the page of the agents has: who asks is counted in yellow, and one that is quiet is idle and in no count', async () => {
    const idle = { status: 'idle', statusSince: back(11) } as const;
    const question = ask(3);
    const agents = [onBoard(1), onBoard(2, idle), onBoard(3, { ...idle, ask: question, asks: 1 })];
    const fake = fakeSeam([req({ id: question.id, entityId: question.entityId })], { v2: true });
    Object.assign(fake.seam.commands, { workBoard: workPort({ board: async () => board(agents) }) });
    const reader = fakeCreatedHereReader({ roots: agents.map((agent) => madeSummary({ id: agent.id, kind: 'work_session', parentId: CHAT, title: agent.title!, state: { kind: 'work_session', status: agent.status } as never })) });
    const view = render(
      <AttentionProvider seam={fake.seam} spaceId={ATTENTION_SPACE} viewerId={ME.id} delayMs={0}>
        <CreatedHereStrip chatId={CHAT} spaceId={SPACE} reader={reader} storage={memoryStorage()} livenessOf={() => 'live'} />
      </AttentionProvider>,
    );
    const line = await view.findByTestId('created-here-toggle');
    await waitFor(() => expect(line.textContent).toBe('Made here 3 agents1 needs you1 working'));
    fireEvent.click(line);
    const stands = view.getAllByTestId('created-here-row').map((row) => [row.querySelector('.tch-made__title')!.textContent, row.querySelector('.kit-state')!.textContent]);
    expect(stands.sort()).toEqual([['Work 1', 'Working'], ['Work 2', 'Idle'], ['Work 3', 'Has a question']]);
  });

  it('shows five of a type and the rest on a press; finds by words, by type and by state', async () => {
    const done = madeSummary({ id: id(20), kind: 'task', title: 'Closed one', category: 'done' as never,
      state: { kind: 'task', status: 'done', priority: 'medium', axes: {}, assignees: [], acceptance: { total: 0, completed: 0 } } as never });
    const reader = fakeCreatedHereReader({ roots: [session(1), ...[2, 3, 4, 5, 6, 7].map((n) => task(n)), done] });
    const storage = memoryStorage();
    storage.setItem(`tm8.chat.createdHere.${CHAT}`, JSON.stringify({ expanded: true, kind: null }));
    const view = render(<CreatedHereStrip chatId={CHAT} spaceId={SPACE} reader={reader} storage={storage} livenessOf={() => 'live'} />);
    const titles = () => view.getAllByTestId('created-here-row').map((row) => row.querySelector('.tch-made__title')!.textContent);
    await waitFor(() => expect(titles()).toHaveLength(6));
    fireEvent.click(view.getByRole('button', { name: 'Show all 7' }));
    expect(titles()).toHaveLength(7);
    expect(view.getByTestId('created-here-type').textContent).toContain('Tasks');

    choose(view, 'type', 'work_session');
    expect(titles()).toEqual(['Session 1']);
    choose(view, 'type', 'all');
    fireEvent.change(view.getByLabelText('Find in this list'), { target: { value: 'closed' } });
    expect(titles()).toEqual(['Closed one']);
    fireEvent.change(view.getByLabelText('Find in this list'), { target: { value: '' } });
    choose(view, 'state', 'done');
    expect(titles()).toEqual(['Closed one']);
    choose(view, 'state', 'running');
    expect(titles()).toEqual(['Session 1']);
    fireEvent.change(view.getByLabelText('Find in this list'), { target: { value: 'nothing like it' } });
    expect(view.getByText('Nothing here matches.')).toBeTruthy();
  });

  it('opens what is under an entry, opens an entry, and keeps its place per chat', async () => {
    const storage = memoryStorage();
    const reader = fakeCreatedHereReader({
      roots: [session(1), task(3)],
      children: { [id(3)]: [task(4, id(3))], [id(4)]: [task(5, id(4))] },
    });
    const opened: string[] = [];
    const view = render(
      <CreatedHereStrip chatId={CHAT} spaceId={SPACE} reader={reader} storage={storage} onOpenEntity={(e) => opened.push(e)} />,
    );
    fireEvent.click(await view.findByTestId('created-here-toggle'));
    const body = await view.findByTestId('created-here-body');
    await waitFor(() => expect(within(body).getAllByTestId('created-here-row')).toHaveLength(2));

    // With Alt, everything under it.
    const twisty = await within(body).findByRole('button', { name: 'Show what is under Task 3' });
    await act(async () => {
      fireEvent.click(twisty, { altKey: true });
    });
    await waitFor(() => expect(within(body).getByText('Task 5')).toBeTruthy());

    fireEvent.click(within(body).getByText('Task 4'));
    expect(opened).toEqual([id(4)]);

    // The keyboard: ← folds, → unfolds, Enter opens.
    const row = within(body).getByText('Task 3').closest<HTMLElement>('.tch-made__row')!;
    fireEvent.keyDown(row, { key: 'ArrowLeft' });
    expect(within(body).queryByText('Task 4')).toBeNull();
    // Folded, the row says how many stand under it.
    expect(row.textContent).toContain('1 under it');
    fireEvent.keyDown(row, { key: 'ArrowRight' });
    expect(within(body).getByText('Task 4')).toBeTruthy();
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(opened).toEqual([id(4), id(3)]);

    expect(JSON.parse(storage.getItem(`tm8.chat.createdHere.${CHAT}`)!)).toEqual({ expanded: true, kind: null });
    view.unmount();
    const again = render(<CreatedHereStrip chatId={CHAT} spaceId={SPACE} reader={reader} storage={storage} />);
    await again.findByTestId('created-here-body');
  });

  it('"More" on a working agent: its last words, a message to it, and stopping it', async () => {
    const storage = memoryStorage();
    storage.setItem(`tm8.chat.createdHere.${CHAT}`, JSON.stringify({ expanded: true, kind: 'work_session' }));
    const reader = fakeCreatedHereReader({ roots: [session(1)] });
    const view = render(<CreatedHereStrip chatId={CHAT} spaceId={SPACE} reader={reader} storage={storage} livenessOf={() => 'live'} />);
    const row = await view.findByTestId('created-here-row');
    expect(within(row).getByText('Worker on claude-opus-5')).toBeTruthy();
    expect(within(row).getByText('Working')).toBeTruthy();

    fireEvent.click(within(row).getByRole('button', { name: 'More about Session 1' }));
    expect(await view.findByText('Running the focused tests now.')).toBeTruthy();
    const input = view.getByLabelText('Message Session 1');
    fireEvent.change(input, { target: { value: 'status?' } });
    await act(async () => {
      fireEvent.submit(input.closest('form')!);
    });
    expect(reader.calls.message).toEqual([[id(1), 'status?']]);

    expect(view.getByText('Sent.')).toBeTruthy();

    await act(async () => {
      fireEvent.click(within(row).getByRole('button', { name: 'Stop this agent' }));
    });
    expect(reader.calls.stop).toEqual([id(1)]);
  });

  it('a finished agent still shows its last words, and offers neither a message nor a stop', async () => {
    const storage = memoryStorage();
    storage.setItem(`tm8.chat.createdHere.${CHAT}`, JSON.stringify({ expanded: true, kind: 'work_session' }));
    const reader = fakeCreatedHereReader({ roots: [session(1, { status: 'exited', outcome: 'completed' })] });
    const view = render(<CreatedHereStrip chatId={CHAT} spaceId={SPACE} reader={reader} storage={storage} livenessOf={() => 'not-running'} />);
    const row = await view.findByTestId('created-here-row');
    expect(row.querySelector('.tch-made__row')!.hasAttribute('data-closed')).toBe(true);
    expect(within(row).getByText('Done')).toBeTruthy();
    fireEvent.click(within(row).getByRole('button', { name: 'More about Session 1' }));
    expect(await view.findByText('Running the focused tests now.')).toBeTruthy();
    expect(within(row).queryByRole('button', { name: 'Stop this agent' })).toBeNull();
    expect(within(row).queryByLabelText('Message Session 1')).toBeNull();
  });

  it('adds what the transcript created when the server recorded nothing', async () => {
    const turns = [{
      messageId: id(50) as EntityId, role: 'assistant' as const, author: null, createdAt: '2026-10-17T10:00:00.000Z', body: '',
      parts: [
        { kind: 'tool_call' as const, seq: 0, toolCallId: 'tc', name: 'mcp__tm8__tm8_act',
          args: { operation: 'entities.create', body: { kind: 'task', title: 'From the transcript' } }, state: 'completed' as const },
        { kind: 'tool_result' as const, seq: 1, toolCallId: 'tc', content: { entity: { id: id(60), kind: 'task', title: 'From the transcript' } } },
      ],
    }];
    const reader = fakeCreatedHereReader({ reads: [madeSummary({ id: id(60), kind: 'task', title: 'From the transcript' })] });
    const view = render(
      <CreatedHereStrip chatId={CHAT} spaceId={SPACE} reader={reader} storage={memoryStorage()} turns={turns as never} />,
    );
    expect((await view.findByTestId('created-here-toggle')).textContent).toBe('Made here 1 task');
  });

  it('updates a row from the event stream', async () => {
    const storage = memoryStorage();
    storage.setItem(`tm8.chat.createdHere.${CHAT}`, JSON.stringify({ expanded: true, kind: 'task' }));
    const reader = fakeCreatedHereReader({ roots: [task(3)] });
    const view = render(<CreatedHereStrip chatId={CHAT} spaceId={SPACE} reader={reader} storage={storage} />);
    await view.findByText('Task 3');
    act(() => {
      reader.emit({
        type: 'entity.upsert', spaceId: SPACE as never, seq: 1, occurredAt: '', schemaVersion: 1,
        entity: { ...task(3), title: 'Task 3, renamed' },
      } as never);
    });
    expect(await view.findByText('Task 3, renamed')).toBeTruthy();
  });
});
