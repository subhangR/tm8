// @vitest-environment jsdom
/** WHAT IS SENT when an agent is started on a task: the choices as they stand, the task as it is written, and the new words beside it. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, waitFor } from '@testing-library/react';
import { LAUNCH_MODEL_CATALOG } from '@tm8/contract';
import { openAllModels, pickModel } from '../chat-home/composer/pick-model.test-support';
import { renderPopup } from './launch-test-kit';

beforeEach(() => { localStorage.clear(); });

describe('one press sends', () => {
  it('the choices as they stand, and leaves to the teammate what nobody chose', async () => {
    const view = renderPopup();
    const input = await view.spawn();
    expect(input).toMatchObject({
      taskIds: ['task-9'], title: 'Wire the launch flow', teamMemberId: 'tm-forge', model: 'claude-sonnet-5', reasoningEffort: 'high', mode: 'worker', projectId: 'pj-a', workdir: { mode: 'worktree' },
    });
    expect([input.accessMode, 'promptExtra' in input, 'selection' in input]).toEqual([undefined, false, false]);
    await waitFor(() => expect(view.onDismiss).toHaveBeenCalledTimes(1));
  });

  it('a short name made of a long task, which stays as it is', async () => {
    const subject = { id: 'task-9', title: 'Please fix the login bug in the new Safari version. Keep every reproduction step.', kind: 'task' };
    const input = await renderPopup({ subject }).spawn();
    expect([input.title, input.taskIds, subject.title]).toEqual(['fix the login bug', ['task-9'], 'Please fix the login bug in the new Safari version. Keep every reproduction step.']);
  });

  it('what somebody chose instead', async () => {
    const view = renderPopup({ mode: 'coordinator' });
    expect(view.getByRole('dialog', { name: 'Split the work' }).getAttribute('aria-description')).toBe('Wire the launch flow');
    fireEvent.click(view.getByTestId('nsx-perm'));
    fireEvent.click(view.getByRole('menuitemradio', { name: /^Never asks/ }));
    fireEvent.click(view.getByTestId('nsx-copy'));
    fireEvent.click(view.getByRole('menuitemradio', { name: /^The project’s own folder/ }));
    expect(await view.spawn()).toMatchObject({ mode: 'coordinator', accessMode: 'fullAccess', workdir: { mode: 'project' } });
  });

  it('every model of this server, each with the tool it runs in', async () => {
    const view = renderPopup();
    openAllModels(view, 'nsx-model');
    expect(LAUNCH_MODEL_CATALOG.filter(({ model }) => !view.queryByTestId(`nsx-model-${model}`))).toEqual([]);
    fireEvent.keyDown(document, { key: 'Escape' });
    // One of each maker, on a task and on the work of an agent.
    const makers = [...new Map(LAUNCH_MODEL_CATALOG.map((entry) => [entry.provider, entry])).values()];
    expect(makers.length).toBeGreaterThan(3);
    view.unmount();
    for (const { model, agentTool } of makers) {
      for (const kind of ['task', 'work_session']) {
        localStorage.clear();
        const one = renderPopup({ subject: { id: 'subject-1', title: 'Work', kind } });
        pickModel(one, model, 'nsx-model');
        expect(await one.spawn()).toMatchObject({ model, agentTool, taskIds: ['subject-1'] });
        one.unmount();
      }
    }
  });
});

describe('the work of an agent that ended', () => {
  it('is read first by the new one, so nothing of it is shown here, and the words say what to do now', async () => {
    const loadDescription = vi.fn(() => Promise.resolve('never shown'));
    const view = renderPopup({ subject: { id: 'ws-7', title: 'Fix the reconnect loop', kind: 'work_session' }, loadDescription });
    expect(view.getByRole('heading', { level: 2 }).textContent).toBe('Go on from “Fix the reconnect loop”');
    expect(view.getByTestId('run-card').textContent).toContain('It first reads what was said and done there.');
    expect([loadDescription.mock.calls.length, view.notes().placeholder]).toEqual([0, 'What should it do now?']);
    view.write('Then check the backoff constants.');
    expect(await view.spawn()).toMatchObject({ taskIds: ['ws-7'], title: 'Continue: Fix the reconnect loop', promptExtra: 'Then check the backoff constants.' });
  });

  it('a craft is made as its pages describe it', () => {
    expect(renderPopup({ subject: { id: 'c-1', title: 'The shop', kind: 'craft' } }).notes().placeholder).toBe('Anything to add? It makes what the pages of this craft describe.');
  });
});

describe('a press beside the card', () => {
  it.each(['nsx-perm', 'nsx-model'])('closes the open menu (%s), and the next one the card', (menu) => {
    const view = renderPopup();
    const beside = () => { fireEvent.pointerDown(view.getByTestId('run-scrim')); fireEvent.click(view.getByTestId('run-scrim')); };
    fireEvent.click(view.getByTestId(menu));
    beside();
    expect([view.getByTestId(menu).getAttribute('aria-expanded'), view.onDismiss.mock.calls.length]).toEqual(['false', 0]);
    beside();
    expect(view.onDismiss).toHaveBeenCalledTimes(1);
  });
});
