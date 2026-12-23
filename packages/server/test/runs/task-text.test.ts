import type { RunPlanTask } from '@tm8/contract';
import { describe, expect, it } from 'vitest';

import { taskCriteria, taskText, type RunTaskCraft } from '../../src/runs/task-text.js';

const task = (over: Partial<RunPlanTask> = {}): RunPlanTask => ({
  key: 't-recorders', title: 'Recorders', hint: 'Server samples, restarts and requests', step: 'build', owner: 'ada', files: ['packages/server/src/telemetry/', 'db/migrations/482_*.sql'],
  done: [{ says: 'Samples match the machine', run: 'pnpm vitest run test/telemetry' }, { says: 'The numbers read well on a phone', run: null }],
  of: null, needs: ['t-tables'], notes: ['Makes the doc “Calls”. Every call with its errors.'], chain: 3, model: null, effort: null, ...over,
});
const craft: RunTaskCraft = {
  id: 'craft-1', title: 'Observability', persons: new Set(['olive']), titles: new Map([['t-recorders', 'Recorders'], ['t-tables', 'Tables']]),
  pages: [{ role: 'brief', entityId: 'page-1' }, { role: 'plan', entityId: 'page-2' }],
};
const test = task({ key: 't-recorders-test', title: 'Test the recorders', hint: null, step: 'test', files: [], notes: [], of: 't-recorders', done: [{ says: 'Every check passes', run: 'pnpm vitest run' }] });

describe('the text of a task of a run', () => {
  it('tells a builder all that was approved, and how it ends', () => {
    expect(taskText(task(), craft)).toBe([
      'Server samples, restarts and requests',
      '- Makes the doc “Calls”. Every call with its errors.',
      'It may change these files and folders, and no others:\n- `packages/server/src/telemetry/`\n- `db/migrations/482_*.sql`',
      'It is part of the craft “Observability” (`tm8 entity context craft-1`). Its pages:\n- Brief: `page-1`\n- Build plan: `page-2`',
      'Done means the criteria on this task. Each is proved by the command beside it. Do not change, skip or weaken a check.\n'
        + 'A person checks at the end: “The numbers read well on a phone”.',
      'When it is done: raise a pull request, not a draft, and link it with `tm8 task link-pr`. Then tick the criteria, complete the task, and complete your session. '
        + 'Its test and its review are tasks of others, so do not leave this one in review.',
      'If you cannot go on: move the task to blocked and say on it what you need.',
      'Push after every step that works. You start no other agents, and you do not merge or deploy.',
    ].join('\n\n'));
  });

  it('a tester or a reviewer completes its task only when all is well: a build lands on that', () => {
    const text = taskText(test, craft);
    expect(text).toContain('It judges “Recorders” (`t-recorders` in the build plan), a task that this one depends on, and the pull request linked there. It changes no files.');
    expect(text).toContain('When all of it holds: tick the criteria, complete the task, and complete your session.');
    expect(text).toContain('If something is wrong, do not complete the task: move it to blocked and write on it what has to change. A person sends the build back.');
    expect(text).not.toContain('raise a pull request');
    expect(text).not.toContain('Push');
    expect(text).toContain('You start no other agents, and you do not merge or deploy.');
  });

  it('a task that only reads has nothing to push and no pull request to raise', () => {
    const text = taskText(task({ files: [], done: [{ says: 'All of it was looked at', run: null }] }), craft);
    expect(text).toContain('It changes no files.');
    expect(text).toContain('When it is done: complete the task, and complete your session.');
    /* No criterion, so none is spoken of. */
    expect(text).toContain('A person checks at the end: “All of it was looked at”.');
    for (const word of ['criteria', 'pull request', 'Push']) expect(text).not.toContain(word);
  });

  it('a person reads what it is about, and no rules for agents', () => {
    const text = taskText(task({ owner: 'olive', files: [], done: [{ says: 'Every text is there', run: null }] }), craft);
    expect(text).toContain('Server samples, restarts and requests');
    expect(text).toContain('When it is done, complete the task. What waits for it goes on then.');
    for (const word of ['session', 'agents', 'blocked']) expect(text).not.toContain(word);
    expect(taskText(task({ owner: 'olive' }), craft)).toContain('When it is done, raise a pull request, link it to this task, and complete the task. What waits for it goes on when that is merged.');
    /* A build lands on a person's review as on an agent's. */
    expect(taskText({ ...test, owner: 'olive' }, craft)).toContain('Complete the task only when all of it holds. If something is wrong, move it to blocked and write on it what has to change.');
  });

  it('says nothing of what it waits for: that can change while an agent is at work', () => {
    expect(taskText(task(), craft)).not.toContain('Tables');
    expect(taskText(task({ needs: [], chain: 1 }), craft)).toBe(taskText(task(), craft));
  });

  it('leaves out what nobody wrote', () => {
    expect(taskText(task({ hint: null, notes: [] }), { ...craft, pages: [] }).split('\n\n').slice(0, 2)).toEqual([
      'It may change these files and folders, and no others:\n- `packages/server/src/telemetry/`\n- `db/migrations/482_*.sql`',
      'It is part of the craft “Observability” (`tm8 entity context craft-1`).',
    ]);
  });
});

describe('the criteria of a task of a run', () => {
  it('are the lines that a command proves: nobody could tick what a person checks at the end', () => {
    expect(taskCriteria(task())).toEqual([{ id: 'c1', text: 'Samples match the machine: `pnpm vitest run test/telemetry`', done: false }]);
    expect(taskCriteria(task({ done: [{ says: 'It is quick.', run: 'pnpm bench' }, { says: 'pnpm lint', run: 'pnpm lint' }] }))).toEqual([
      { id: 'c1', text: 'It is quick: `pnpm bench`', done: false }, { id: 'c2', text: '`pnpm lint`', done: false },
    ]);
  });
});
