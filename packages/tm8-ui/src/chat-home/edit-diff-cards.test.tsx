// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { TurnParts } from './TurnParts';
import type { ChatTurnPart } from './types';

afterEach(cleanup);

const edit = (seq: number, id: string, args: unknown, error = false): ChatTurnPart[] => [
  { seq, kind: 'tool_call', toolCallId: id, name: 'Edit', args, state: 'running' },
  { seq: seq + 1, kind: 'tool_result', toolCallId: id, content: error ? 'old_string not found' : 'ok', ...(error ? { isError: true } : {}) },
  { seq: seq + 2, kind: 'tool_call', toolCallId: id, name: 'Edit', args, state: error ? 'error' : 'completed' },
];

describe('code the agent wrote shows as a diff in the turn', () => {
  it('draws one card per file with its counts, open for a small change, and no tool name', () => {
    const parts: ChatTurnPart[] = [
      ...edit(1, 'c1', { file_path: 'src/app/math.ts', old_string: 'const a = 1;\nconst b = 2;', new_string: 'const a = 1;\nconst b = 3;' }),
      { seq: 9, kind: 'text', text: 'Changed b.' },
      { seq: 10, kind: 'done' },
    ];
    const view = render(<TurnParts parts={parts} />);
    const card = view.getByTestId('chat-edit-diff');
    expect(card.textContent).toContain('src/app/');
    expect(card.textContent).toContain('math.ts');
    expect(card.textContent).toContain('+1');
    expect(card.textContent).toContain('−1');
    expect(card.textContent).toContain('const b = 3;');
    expect(view.container.textContent).not.toContain('Edit');
    fireEvent.click(card.querySelector('.tch-edit__head')!);
    expect(card.textContent).not.toContain('const b = 3;');
  });

  it('draws nothing for a write that failed', () => {
    const view = render(<TurnParts parts={[...edit(1, 'c1', { file_path: 'x.ts', old_string: 'a', new_string: 'b' }, true), { seq: 9, kind: 'done' }]} />);
    expect(view.queryByTestId('chat-edit-diff')).toBeNull();
  });
});
