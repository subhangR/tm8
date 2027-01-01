// @vitest-environment jsdom
/**
 * A STEP OPENS TO WHAT IT RAN. Folded, a turn still shows no command and no
 * payload (`no-tool-boxes.test.tsx`); pressed, one step shows its command and
 * output, or its input and result, with every secret masked.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { buildChatLedger, foldChatLedger } from './ledger';
import { maskSecrets, SECRET_MASK } from './secret-mask';
import { commandLine, DETAIL_LIMIT, stepDetailOf } from './step-detail';
import { TurnParts } from './TurnParts';
import { thoughtPreview } from './turn-step-lines';
import type { ChatTurn, ChatTurnPart } from './types';

afterEach(cleanup);

const TASK = '019f0000-0000-7000-8000-0000000000a1';

function call(seq: number, name: string, args: unknown, result?: unknown, isError = false): ChatTurnPart[] {
  const toolCallId = `c${seq}`;
  const first: ChatTurnPart = { seq, kind: 'tool_call', toolCallId, name, args, state: 'running' };
  if (result === undefined) return [first];
  return [first,
    { seq: seq + 1, kind: 'tool_result', toolCallId, content: result, ...(isError ? { isError } : {}) },
    { seq: seq + 2, kind: 'tool_call', toolCallId, name, args, state: isError ? 'error' : 'completed' }];
}
const press = (root: HTMLElement, name: string | RegExp) => fireEvent.click(within(root).getByRole('button', { name }));

describe('a shell step', () => {
  it('shows its command and output once pressed, and not before', () => {
    const view = render(<TurnParts parts={call(0, 'Bash', { command: 'make all', description: 'Build the app' }, 'built in 4s')} />);
    expect(view.container.textContent).not.toContain('make all');
    expect(view.container.querySelector('pre')).toBeNull();
    press(view.container, 'Ran a shell command');
    expect(view.getByTestId('chat-step-input').textContent).toBe('make all');
    expect(view.getByTestId('chat-step-output').textContent).toBe('built in 4s');
    press(view.container, 'Ran a shell command');
    expect(view.queryByTestId('chat-step-detail')).toBeNull();
  });

  it('names itself by its first line when the agent gave no description', () => {
    const view = render(<TurnParts parts={call(0, 'Bash', { command: 'git fetch origin\ngit rebase' }, 'ok')} />);
    expect(view.getByTestId('chat-step-line').textContent).toContain('git fetch origin …');
  });

  it('says a running command is running, then shows the answer in the same open step', () => {
    const view = render(<TurnParts parts={call(0, 'Bash', { command: 'make' })} />);
    press(view.container, 'Running a shell command…');
    expect(view.getByTestId('chat-step-detail').textContent).toContain('Running…');
    view.rerender(<TurnParts parts={call(0, 'Bash', { command: 'make' }, 'done')} />);
    expect(view.getByTestId('chat-step-output').textContent).toBe('done');
  });

  it('reads the output and exit code of a Codex command, and keeps a long output’s end', () => {
    const detail = stepDetailOf({ args: { command: 'make' }, result: { output: 'no rule', exitCode: 2 } });
    expect(detail).toMatchObject({ kind: 'command', output: 'no rule', exitCode: 2 });
    const long = stepDetailOf({ args: { command: 'make' }, result: `${'x'.repeat(DETAIL_LIMIT * 3)}THE ERROR` }).output!;
    expect(long.endsWith('THE ERROR')).toBe(true);
    expect(long.length).toBeLessThan(DETAIL_LIMIT + 100);
    expect(long).toContain('more characters');
  });
});

describe('a group of steps', () => {
  const group = [
    ...call(0, 'Bash', { command: 'a', description: 'Check the release' }, 'one'),
    ...call(3, 'Bash', { command: 'b', description: 'List sessions' }, 'two'),
    ...call(6, 'Bash', { command: 'c | wc' }, 'three'),
  ];

  it('names its first steps beside the count, and each member opens on its own', () => {
    const view = render(<TurnParts parts={group} />);
    expect(view.getByTestId('chat-step-line').textContent).toContain('Check the release, List sessions +1');
    press(view.container, 'Ran 3 commands');
    const members = view.getAllByTestId('chat-step-member');
    expect(members.map((m) => m.textContent)).toEqual(['Check the release', 'List sessions', 'c | wc']);
    press(members[1]!, 'List sessions');
    expect(view.getAllByTestId('chat-step-detail')).toHaveLength(1);
    expect(within(members[1]!).getByTestId('chat-step-output').textContent).toBe('two');
  });
});

describe('any other step', () => {
  it('shows a single argument as it is, and JSON answers laid out of their blocks', () => {
    expect(stepDetailOf({ args: { file_path: '/r/a.ts' }, result: 'x' })).toMatchObject({ kind: 'call', input: '/r/a.ts', output: 'x' });
    const graph = stepDetailOf({ args: { operation: 'entities.get', params: { id: TASK } }, result: [{ type: 'text', text: '{"a":1}' }] });
    expect(graph.input).toContain('"operation": "entities.get"');
    expect(graph.output).toBe('{\n  "a": 1\n}');
  });
});

describe('secrets', () => {
  const key = `sk-ant-${'a1'.repeat(12)}`;
  it.each([
    [`export KEY=1; curl -H "x-api-key: ${key}"`, key],
    ['curl -H "Authorization: Bearer abcdef123456"', 'abcdef123456'],
    ['psql postgres://tm8:hunter2@localhost/db', 'hunter2'],
    ['DB_PASSWORD=hunter2 node a.js', 'hunter2'],
    ['mysql --password hunter2', 'hunter2'],
    ['{"client_secret": "hunter2"}', 'hunter2'],
    ['-----BEGIN RSA PRIVATE KEY-----\nMIIhunter2\n', 'hunter2'],
  ])('masks %s', (text, secret) => {
    expect(maskSecrets(text)).not.toContain(secret);
    expect(maskSecrets(text)).toContain(SECRET_MASK);
  });

  it('leaves ordinary code and paths alone', () => {
    for (const text of ['const token: string = next();', 'git log --oneline task-0123456789abcdef', 'cat src/auth/password.ts']) {
      expect(maskSecrets(text)).toBe(text);
    }
  });

  it('never draws one: not on the line, not in the opened command or output', () => {
    const view = render(<TurnParts parts={call(0, 'Bash', { command: `curl -H "x: ${key}"` }, `token ${key}`)} />);
    press(view.container, 'Ran a shell command');
    expect(view.container.innerHTML).not.toContain(key);
    expect(commandLine({ command: `curl ${key}` })).toBe(`curl ${SECRET_MASK}`);
  });

  it('masks a secret that the cut would have split', () => {
    const text = `${'x '.repeat(DETAIL_LIMIT / 2 - 5)}${key}${' y'.repeat(DETAIL_LIMIT)}`;
    expect(stepDetailOf({ args: {}, result: text }).output).not.toContain(key.slice(0, 12));
    expect(stepDetailOf({ args: { command: 'x' }, result: `${key}${' y'.repeat(DETAIL_LIMIT - 10)}` }).output).not.toContain(key.slice(-12));
  });
});

describe('one fact, said once', () => {
  it('leaves the reads out of the header when the turn has its own read line', () => {
    const entity = { entity: { id: TASK, kind: 'task', title: 'Ship it' } };
    const view = render(<TurnParts parts={[
      ...call(0, 'mcp__tm8__tm8_read', { operation: 'entities.get', params: { id: TASK } }, entity),
      ...call(3, 'Bash', { command: 'a' }, 'x'),
      { seq: 9, kind: 'done' },
    ]} />);
    expect(view.getByTestId('chat-ledger-reads').textContent).toBe('Read 1 task');
    expect(view.getByTestId('chat-steps-head').textContent).toBe('2 steps · ran a shell command');
  });

  it('previews a thought by its first sentence, without markdown marks', () => {
    expect(thoughtPreview('**Checking the release**\n\nIt is live.')).toBe('Checking the release');
    expect(thoughtPreview('The build is fine. Now the tests.')).toBe('The build is fine.');
  });
});

describe('a finished step costs nothing while the turn streams on', () => {
  const turn = (id: string, parts: ChatTurnPart[]): ChatTurn =>
    ({ messageId: id, role: 'assistant', author: null, createdAt: '', body: '', parts }) as unknown as ChatTurn;
  const read = (seq: number, title: string) =>
    call(seq, 'mcp__tm8__tm8_read', { operation: 'entities.get', params: { id: TASK } }, { entity: { id: TASK, kind: 'task', title } });

  it('keeps the thread’s ledger through a call that says nothing about the graph', () => {
    const first = turn('a', read(0, 'Ship it'));
    const before = foldChatLedger([first, turn('b', call(0, 'Bash', { command: 'a' }, 'x'))]);
    expect(foldChatLedger([first, turn('b', [...call(0, 'Bash', { command: 'a' }, 'x'), ...call(3, 'Bash', { command: 'b' }, 'y')])])).toBe(before);
  });

  it('but never keeps a stale one: a real change matches a fresh fold', () => {
    const first = turn('a', read(0, 'Ship it'));
    const before = foldChatLedger([first, turn('b', [])]);
    const next = [first, turn('b', call(0, 'mcp__tm8__tm8_act', { operation: 'entities.commands.work', params: { id: TASK }, body: { status: 'working' } }, { ok: true }))];
    const after = foldChatLedger(next);
    expect(after).not.toBe(before);
    expect(after).toEqual(buildChatLedger(next));
    expect(after.turns[0]).toBe(before.turns[0]);
  });

  it('leaves an opened step open, in the same node, as more steps arrive', () => {
    const one = call(0, 'Bash', { command: 'a', description: 'First' }, 'x');
    const view = render(<TurnParts parts={one} />);
    press(view.container, 'Ran a shell command');
    const node = view.getByTestId('chat-step-detail');
    view.rerender(<TurnParts parts={[...one, ...call(3, 'Grep', { pattern: 'n' })]} />);
    expect(view.getByTestId('chat-step-detail')).toBe(node);
  });
});
