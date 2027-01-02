import type { EntityId } from '@tm8/contract';
import { describe, expect, it, vi } from 'vitest';

import { judgeWith } from '../../src/voice/judge.js';

const known = { tasks: [{ id: 'task-1' as EntityId, title: 'Login page' }], people: [{ id: 'bo' as EntityId, name: 'Bo', agent: false }] };
const said = (n: number) => Array.from({ length: n }, (_, at) => ({ name: 'Ada', text: `line ${at}` }));
const answers = (over: object = {}) => ({ kind: { choice: 'task', confidence: 0.9 }, who: { choice: 'p0', confidence: 0.9 }, which: { choice: 't0', confidence: 0.9 }, called: { noul: 0.1 }, closed: { noul: 0.9 }, ...over });
const ask = (over?: object) => vi.fn(async () => ({ ok: true, response: { answers: answers(over) }, call: {} }) as never);

describe('what one sentence was', () => {
  it('takes who and which only when the model is sure', async () => {
    const heard = { line: { name: 'Ada', text: 'Bo, fix the login page' }, before: said(4), known };
    expect(await judgeWith({ ask: ask() })(heard)).toEqual({ kind: 'task', sure: 0.9, forId: 'bo', taskId: 'task-1', called: false, closed: true });
    expect(await judgeWith({ ask: ask({ who: { choice: 'p0', confidence: 0.5 }, which: { choice: 'new', confidence: 0.99 } }) })(heard)).toMatchObject({ forId: null, taskId: null });
  });
  it('sends names and titles, and no id', async () => {
    const asked = ask();
    await judgeWith({ ask: asked })({ line: { name: 'Ada', text: 'x' }, before: [], known });
    expect(JSON.stringify(asked.mock.calls)).not.toMatch(/task-1|"bo"/);
  });
  it('ends no subject before there is one, and says when there was no answer', async () => {
    expect(await judgeWith({ ask: ask() })({ line: { name: 'Ada', text: 'x' }, before: said(1), known })).toMatchObject({ closed: false });
    expect(await judgeWith({ ask: async () => ({ ok: false, reason: 'timeout' }) as never })({ line: { name: 'Ada', text: 'x' }, before: [], known })).toBeNull();
  });
});
