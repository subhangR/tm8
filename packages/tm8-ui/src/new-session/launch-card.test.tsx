// @vitest-environment jsdom
/**
 * The launch dialog: the task, the notes, five icons, Launch.
 *
 * What must hold: every icon says its value as its name and a number only for
 * what is on; a panel stays open while things are changed in it; what is set
 * behind an icon is what is sent; a refusal is never hidden behind one; the
 * notes ride as promptExtra and nothing is written onto the task; Launch
 * commits on its first press and the dialog collapses to one line (or hands
 * off through `onLaunchStarted`); a timed-out spawn is checked before any
 * retry; Escape closes a panel, then the dialog; a closed dialog keeps a draft.
 *
 * jsdom has no layout, so none of this says anything about clipping or width.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, waitFor, within } from '@testing-library/react';

import { LAUNCH_DEFAULTS } from '../views/launch-fixtures';
import { McpProvider } from '../mcp/context';
import type { McpPort } from '../mcp/port';
import { DETACH_AFTER_MS, LaunchComposerPopup } from './LaunchComposerPopup';
import { controlledUpload, file, renderPopup } from './launch-test-kit';

beforeEach(() => { localStorage.clear(); });

describe('the head', () => {
  it('names the task; its text is read-only and never edits the task', async () => {
    const view = renderPopup({ loadDescription: () => Promise.resolve('Reconnect drops after 30s.'), canEditSubject: true });
    expect(view.getByTestId('lcd3-subject').textContent).toContain('Wire the launch flow');
    fireEvent.click(view.getByTestId('lcd3-subject'));
    await waitFor(() => expect(view.getByTestId('lcd3-description').textContent).toBe('Reconnect drops after 30s.'));
    expect(view.getByTestId('lcd3-subject-peek').querySelector('textarea')).toBeNull();
    fireEvent.click(view.getByTestId('lcd3-edit-subject'));
    expect(view.onDismiss).toHaveBeenCalled();
  });

  it('hides "Edit on the task" from a viewer who cannot edit it', () => {
    const view = renderPopup({ canEditSubject: false });
    fireEvent.click(view.getByTestId('lcd3-subject'));
    expect(view.queryByTestId('lcd3-edit-subject')).toBeNull();
  });

});

describe('the notes', () => {
  it('ride as promptExtra and the spawn is titled from the task', async () => {
    const view = renderPopup();
    fireEvent.change(view.getByTestId('lcd3-notes'), { target: { value: '  focus on the reconnect path  ' } });
    const input = await view.spawn();
    expect(input.promptExtra).toBe('focus on the reconnect path');
    expect(input.title).toBe('Wire the launch flow');
  });

  it('survive closing the card, as a draft for the same task, until a launch succeeds', async () => {
    const first = renderPopup();
    fireEvent.change(first.getByTestId('lcd3-notes'), { target: { value: 'half-written thought' } });
    first.unmount();
    const second = renderPopup();
    expect((second.getByTestId('lcd3-notes') as HTMLTextAreaElement).value).toBe('half-written thought');
    await second.spawn();
    second.unmount();
    const third = renderPopup();
    expect((third.getByTestId('lcd3-notes') as HTMLTextAreaElement).value).toBe('');
  });
});

describe('the icons', () => {
  it('say their value, and carry a number only for what is on', async () => {
    const view = renderPopup();
    await view.ready();
    expect(view.says('robot')).toBe('forge, Claude Sonnet 5, effort high');
    expect(view.says('connectors')).toBe('Connectors: none on');
    expect(view.says('place')).toBe('tm8-ui, own worktree');
    expect(view.says('attached')).toBe('Attached: 1 file, 1 memory, 1 doc');
    expect(view.getByTestId('lcd-i-attached').textContent).toBe('3');
    expect(view.getByTestId('lcd-i-connectors').textContent).toBe('');
  });

  it('open one panel at a time, which stays open while things are changed and closes on Done', async () => {
    const view = renderPopup();
    view.panel('robot');
    fireEvent.click(view.getByTestId('lcd-bot-tm-scout'));
    fireEvent.click(view.getByTestId('nsx-effort-low'));
    expect(view.getByTestId('lcd-panel-robot')).toBeTruthy();
    view.panel('place');
    expect(view.queryByTestId('lcd-panel-robot')).toBeNull();
    fireEvent.click(view.getByTestId('lcd-panel-place-done'));
    expect(view.queryByTestId('lcd-panel-place')).toBeNull();
    expect(document.activeElement).toBe(view.getByTestId('lcd-i-place'));
  });

  it('what is set behind the robot is what runs', async () => {
    const view = renderPopup();
    view.panel('robot');
    fireEvent.click(view.getByTestId('lcd-bot-tm-scout'));
    fireEvent.click(view.getByTestId('nsx-effort-low'));
    fireEvent.click(view.getByTestId('lcd-verb-coordinator'));
    expect(await view.spawn()).toMatchObject({ teamMemberId: 'tm-scout', reasoningEffort: 'low', mode: 'coordinator' });
  });

  it('the place: another folder, another branch, or no project at all', async () => {
    const view = renderPopup();
    view.panel('place');
    fireEvent.change(view.getByTestId('lcd-base-ref'), { target: { value: 'release' } });
    expect(view.says('place')).toBe('tm8-ui, own worktree from release');
    expect((await view.spawn()).workdir).toEqual({ mode: 'worktree', baseRef: 'release' });
    view.panel('place');
    fireEvent.click(view.getByTestId('nsx-copy-project'));
    expect(view.says('place')).toBe('tm8-ui, shared folder');
    fireEvent.click(view.getByTestId('nsx-workdir-scratch'));
    expect(view.says('place')).toBe('No project');
    expect(view.queryByTestId('nsx-copy')).toBeNull();
  });
});

describe('what it reads', () => {
  it('an untouched launch sends no selection', async () => {
    const view = renderPopup();
    await view.ready();
    expect((await view.spawn()).selection).toBeUndefined();
  });

  it('says where each came from; unticked, it stays in the list and out of the launch', async () => {
    const view = renderPopup();
    await view.ready();
    view.panel('attached');
    expect(view.getByTestId('lcd3-row-ent-doc-spec').textContent).toContain('linked to the task');
    view.tick('ent-doc-spec');
    expect(view.says('attached')).toBe('Attached: 1 file, 1 memory');
    expect((await view.spawn()).selection?.referenceIds).toEqual(['ent-file-log']);
    view.panel('attached');
    view.tick('ent-doc-spec');
    expect(view.says('attached')).toContain('1 doc');
  });

  it('adds what is found, never the task itself; skills are a row of their own', async () => {
    const view = renderPopup();
    await view.ready();
    view.panel('attached');
    fireEvent.focus(view.getByTestId('lcd-context-attached-find'));
    expect(view.queryByTestId('lcd-context-attached-add-task-9')).toBeNull();
    expect(view.queryByTestId('lcd-context-attached-add-sk-extra')).toBeNull();
    fireEvent.click(view.getByTestId('lcd-context-attached-add-ent-doc-other'));
    fireEvent.change(view.getByTestId('lcd-context-attached-find'), { target: { value: '7778' } });
    expect(view.queryByTestId('lcd-context-attached-add-ent-task-2')).toBeNull();
    fireEvent.click(view.getByTestId('lcd-context-attached-add-mem-extra'));
    view.openRow('more', 'skills');
    fireEvent.focus(view.getByTestId('lcd-context-skills-find'));
    fireEvent.click(view.getByTestId('lcd-context-skills-add-sk-extra'));
    const input = await view.spawn();
    expect(input.selection?.referenceIds).toEqual(['ent-doc-spec', 'ent-file-log', 'ent-doc-other']);
    expect(input.selection?.memoryIds).toEqual(['ent-mem-tokens', 'mem-extra']);
    expect(input.selection?.skillIds).toEqual(['ent-sk-review', 'sk-extra']);
  });

  it('offers the other teammates, and one that is picked is sent as someone to ask', async () => {
    const view = renderPopup();
    await view.ready();
    view.panel('attached');
    fireEvent.focus(view.getByTestId('lcd-context-attached-find'));
    expect(view.queryByTestId('lcd-context-attached-add-tm-forge')).toBeNull(); // it runs the launch
    fireEvent.click(view.getByTestId('lcd-context-attached-add-tm-scout'));
    expect(view.says('attached')).toContain('1 teammate');
    expect((await view.spawn()).selection).toEqual({ teammateIds: ['tm-scout'] });
  });
});

describe('files from this computer', () => {
  it('upload into Files; Launch waits while one is in flight', async () => {
    const { upload, complete } = controlledUpload();
    const view = renderPopup({ upload });
    await view.ready();
    view.panel('attached');
    const picked = file('launch-card-sketch.png');
    fireEvent.change(view.getByTestId('lcd3-file-input'), { target: { files: [picked] } });
    expect(upload).toHaveBeenCalledWith(picked);
    expect(view.getByTestId('lcd3-upload-upload:1').textContent).toContain('Uploading…');
    expect(view.getByTestId('nsx-send').getAttribute('aria-disabled')).toBe('true');
    expect(view.getByRole('alert').textContent).toContain('Waiting for 1 upload');
    await complete(0, 'file-1', 'launch-card-sketch.png');
    const input = await view.spawn();
    expect(input.selection?.referenceIds).toEqual(['ent-doc-spec', 'ent-file-log', 'file-1']);
  });

  it('a failed upload says why, and can be retried or removed', async () => {
    const { upload, failAt, complete } = controlledUpload();
    const view = renderPopup({ upload });
    await view.ready();
    view.panel('attached');
    fireEvent.change(view.getByTestId('lcd3-file-input'), { target: { files: [file('big.har')] } });
    const key = view.getByTestId('lcd-panel-attached').querySelector('[data-testid^="lcd3-upload-upload:"]')!.getAttribute('data-testid')!.slice('lcd3-upload-'.length);
    await failAt(0, 'too large');
    expect(view.getByTestId(`lcd3-upload-${key}`).textContent).toContain('too large');
    expect(view.getByTestId('lcd-alert-uploads').textContent).toContain('did not upload');
    fireEvent.click(view.getByTestId(`lcd3-upload-retry-${key}`));
    expect(upload).toHaveBeenCalledTimes(2);
    await complete(1, 'file-2', 'big.har');
    expect(view.queryByTestId(`lcd3-upload-${key}`)).toBeNull();
  });

  it('can be dropped anywhere on the card', async () => {
    const { upload } = controlledUpload();
    const view = renderPopup({ upload });
    await view.ready();
    const dropped = file('boot.log');
    fireEvent.drop(view.getByTestId('launch-card'), { dataTransfer: { files: [dropped], types: ['Files'] } });
    expect(upload).toHaveBeenCalledWith(dropped);
  });

  it('with no upload path, it says so', () => {
    const view = renderPopup();
    view.panel('attached');
    expect(view.getByTestId('lcd3-no-upload').textContent).toContain('cannot be uploaded from here');
    expect(view.queryByTestId('lcd3-attach-files')).toBeNull();
  });
});

describe('the role', () => {
  it('opens on the opening verb’s, and is what is sent', async () => {
    const view = renderPopup({ mode: 'coordinator', verbLabel: 'Coordinate' });
    view.panel('robot');
    expect(view.getByTestId('lcd-verb-coordinator').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(view.getByTestId('lcd-verb-worker'));
    expect((await view.spawn()).mode).toBe('worker');
  });

  const WITH_MODES = [
    { id: 'tm-forge', label: 'forge', agentTool: 'claude-code', model: 'claude-sonnet-5', mode: 'worker' },
    { id: 'tm-router', label: 'router', agentTool: 'claude-code', model: 'claude-sonnet-5', mode: 'dispatcher' },
  ];
  const asDispatcher = (over: Parameters<typeof renderPopup>[0]) => {
    const view = renderPopup(over);
    view.panel('robot');
    fireEvent.click(view.getByTestId('lcd-verb-dispatcher'));
    return view;
  };

  it('a host that cannot hand over starts a dispatcher itself: only teammates that can, with full access', async () => {
    const view = asDispatcher({ teammates: WITH_MODES });
    await waitFor(() => expect(view.says('robot')).toMatch(/^router, /));
    expect(view.queryByTestId('lcd-bot-tm-forge')).toBeNull();
    fireEvent.click(view.getByTestId('lcd-g-access'));
    expect(view.queryByTestId('nsx-perm')).toBeNull();
    expect(view.getByTestId('lcd-panel-robot').textContent).toMatch(/forces it for dispatchers/);
    expect((await view.spawn()).mode).toBe('dispatcher');
  });

  it('refuses when the node doesn’t say which teammates can dispatch, in sight of the closed panel', () => {
    const view = asDispatcher({});
    expect(view.getByTestId('lcd-alert-refusal').textContent).toMatch(/doesn’t say which teammates can run as a dispatcher/);
  });
});

describe('Launch commits on the first press', () => {
  it('one press sends the notes and the strip; nothing opens in between', async () => {
    const view = renderPopup();
    await view.ready();
    fireEvent.change(view.getByTestId('lcd3-notes'), { target: { value: 'be brief' } });
    fireEvent.click(view.getByTestId('nsx-send'));
    await waitFor(() => expect(view.onSpawn).toHaveBeenCalledTimes(1));
    expect(view.onSpawn.mock.calls[0]![0].promptExtra).toBe('be brief');
  });

  it('⌘↵ commits', async () => {
    const view = renderPopup();
    await view.ready();
    await waitFor(() => expect(view.getByTestId('nsx-send').getAttribute('aria-disabled')).toBe('false'));
    fireEvent.keyDown(document, { key: 'Enter', metaKey: true });
    await waitFor(() => expect(view.onSpawn).toHaveBeenCalledTimes(1));
  });

  it('while the node answers, the card is ONE launching line naming what was pressed', async () => {
    const view = renderPopup({ onSpawn: vi.fn(() => new Promise<void>(() => {})) });
    await view.ready();
    fireEvent.click(view.getByTestId('nsx-send'));
    const line = await view.findByTestId('lcd3-launching');
    expect(line.textContent).toContain('Launching Wire the launch flow');
    expect(line.textContent).toContain('forge');
    expect(line.getAttribute('role')).toBe('status');
  });

  it('a refusal returns to the card with the reason, and does not dismiss', async () => {
    const view = renderPopup({ onSpawn: vi.fn(() => Promise.reject(new Error('teammate is paused'))) });
    fireEvent.click(view.getByTestId('nsx-send'));
    await waitFor(() => expect(view.getByRole('alert').textContent).toContain('teammate is paused'));
    expect(view.queryByTestId('lcd3-launching')).toBeNull();
    expect(view.onDismiss).not.toHaveBeenCalled();
  });

  it('a retry of the SAME launch reuses its mutation id; a changed launch mints a new one', async () => {
    let n = 0;
    const onSpawn = vi.fn()
      .mockImplementationOnce(() => Promise.reject(new Error('refused')))
      .mockImplementationOnce(() => Promise.reject(new Error('refused')))
      .mockImplementation(() => Promise.resolve());
    const view = renderPopup({ onSpawn, clientMutationId: undefined, newClientMutationId: () => `m:${String(++n)}` });
    fireEvent.click(view.getByTestId('nsx-send'));
    await waitFor(() => expect(onSpawn).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(view.getByRole('alert')).toBeTruthy());
    fireEvent.click(view.getByTestId('nsx-send'));
    await waitFor(() => expect(onSpawn).toHaveBeenCalledTimes(2));
    expect(onSpawn.mock.calls[1]![0].clientMutationId).toBe(onSpawn.mock.calls[0]![0].clientMutationId);
    await waitFor(() => expect(view.getByRole('alert')).toBeTruthy());
    fireEvent.change(view.getByTestId('lcd3-notes'), { target: { value: 'changed' } });
    fireEvent.click(view.getByTestId('nsx-send'));
    await waitFor(() => expect(onSpawn).toHaveBeenCalledTimes(3));
    expect(onSpawn.mock.calls[2]![0].clientMutationId).not.toBe(onSpawn.mock.calls[0]![0].clientMutationId);
  });
});

describe('the onLaunchStarted handoff', () => {
  it('true: the host takes the launch — the seam sees the exact input, onSpawn still fires, the card dismisses at once', async () => {
    let settle: (() => void) | null = null;
    const onSpawn = vi.fn(() => new Promise<void>((resolve) => { settle = resolve; }));
    const onLaunchStarted = vi.fn(() => true);
    const view = renderPopup({ onSpawn, onLaunchStarted });
    await view.ready();
    fireEvent.change(view.getByTestId('lcd3-notes'), { target: { value: 'be brief' } });
    fireEvent.click(view.getByTestId('nsx-send'));
    expect(onLaunchStarted).toHaveBeenCalledTimes(1);
    expect(view.onDismiss).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(onSpawn).toHaveBeenCalledTimes(1));
    const input = onSpawn.mock.calls[0]![0] as { clientMutationId: string; title?: string };
    expect(onLaunchStarted.mock.calls[0]![0]).toMatchObject({
      clientMutationId: input.clientMutationId,
      subjectId: 'task-9',
      title: input.title,
      verb: 'worker',
      teammate: { id: 'tm-forge', name: 'forge' },
      notes: 'be brief',
      workdir: { kind: 'project', projectId: 'pj-a', mode: 'worktree', baseRef: null },
    });
    settle!();
  });

  it('true: a failure afterwards is the host’s to show — the card draws nothing and throws nothing', async () => {
    const view = renderPopup({ onSpawn: vi.fn(() => Promise.reject(new Error('no'))), onLaunchStarted: () => true });
    await view.ready();
    fireEvent.click(view.getByTestId('nsx-send'));
    expect(view.onDismiss).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(view.props.onSpawn).toHaveBeenCalled());
    expect(view.queryByRole('alert')).toBeNull();
  });

  it('false (or absent): the card keeps its launching line until onSpawn settles', async () => {
    let settle: (() => void) | null = null;
    const onSpawn = vi.fn(() => new Promise<void>((resolve) => { settle = resolve; }));
    const onLaunchStarted = vi.fn(() => false);
    const view = renderPopup({ onSpawn, onLaunchStarted });
    await view.ready();
    fireEvent.click(view.getByTestId('nsx-send'));
    expect(onLaunchStarted).toHaveBeenCalledTimes(1);
    expect(view.onDismiss).not.toHaveBeenCalled();
    expect(await view.findByTestId('lcd3-launching')).toBeTruthy();
    settle!();
    await waitFor(() => expect(view.onDismiss).toHaveBeenCalledTimes(1));
  });

  it('true clears the draft on that dismiss', async () => {
    const view = renderPopup({ onLaunchStarted: () => true });
    await view.ready();
    fireEvent.change(view.getByTestId('lcd3-notes'), { target: { value: 'draft words' } });
    fireEvent.click(view.getByTestId('nsx-send'));
    view.unmount();
    const again = renderPopup();
    expect((again.getByTestId('lcd3-notes') as HTMLTextAreaElement).value).toBe('');
  });
});

describe('a spawn that timed out', () => {
  const timeout = () => Promise.reject(Object.assign(new Error('the tm8 node did not answer within 180000ms'), { code: 'upstream_unavailable' }));

  it('is checked before any retry: a session found means nothing more to launch', async () => {
    const sessionsSince = vi.fn(async () => [{ id: 'ws-1', title: 'Wire the launch flow' }]);
    const onSpawn = vi.fn(timeout);
    const view = renderPopup({ onSpawn, sessionsSince });
    fireEvent.click(view.getByTestId('nsx-send'));
    await waitFor(() => expect(view.getByRole('alert').textContent).toContain('already working on the task'));
    expect(sessionsSince).toHaveBeenCalledWith('task-9', expect.any(String));
    fireEvent.click(view.getByTestId('nsx-send'));
    expect(onSpawn).toHaveBeenCalledTimes(1);
  });

  it('no session found: retry is offered', async () => {
    const onSpawn = vi.fn(timeout);
    const view = renderPopup({ onSpawn, sessionsSince: async () => [] });
    fireEvent.click(view.getByTestId('nsx-send'));
    await waitFor(() => expect(view.getByRole('alert').textContent).toContain('Launch again to retry'));
    fireEvent.click(view.getByTestId('nsx-send'));
    await waitFor(() => expect(onSpawn).toHaveBeenCalledTimes(2));
  });

  it('with no way to check, it says so rather than calling a retry safe', async () => {
    const view = renderPopup({ onSpawn: vi.fn(timeout) });
    fireEvent.click(view.getByTestId('nsx-send'));
    await waitFor(() => expect(view.getByRole('alert').textContent).toContain('may have started'));
  });
});

describe('Dispatch', () => {
  const dispatching = (onDispatch: NonNullable<Parameters<typeof renderPopup>[0]>['onDispatch']) => {
    const view = renderPopup({ onDispatch });
    view.panel('robot');
    fireEvent.click(view.getByTestId('lcd-verb-dispatcher'));
    return view;
  };

  it('hands the task over with the notes and nothing else, and closes on success', async () => {
    const onDispatch = vi.fn(async () => ({ delivery: 'delivered', dispatcherSpawned: false }));
    const view = dispatching(onDispatch);
    expect(view.queryByTestId('nsx-team-menu')).toBeNull();
    expect(view.queryByTestId('lcd-i-place')).toBeNull();
    expect(view.getByTestId('nsx-send').textContent).toContain('Dispatch');
    fireEvent.change(view.getByTestId('lcd3-notes'), { target: { value: 'route to a UI person' } });
    fireEvent.click(view.getByTestId('nsx-send'));
    await waitFor(() => expect(view.onDismiss).toHaveBeenCalled());
    expect(onDispatch).toHaveBeenCalledWith('route to a UI person', expect.any(String));
    expect(view.onSpawn).not.toHaveBeenCalled();
  });

  it('an undelivered request is a warning, not a success', async () => {
    const view = dispatching(vi.fn(async () => ({ delivery: 'undelivered', dispatcherSpawned: true })));
    fireEvent.click(view.getByTestId('nsx-send'));
    await waitFor(() => expect(view.getByRole('alert').textContent).toContain('couldn’t deliver it to the dispatcher it just started'));
    expect(view.onDismiss).not.toHaveBeenCalled();
  });

  it('refuses notes over 4000 characters, with the reason', () => {
    const onDispatch = vi.fn();
    const view = dispatching(onDispatch);
    fireEvent.change(view.getByTestId('lcd3-notes'), { target: { value: 'x'.repeat(4001) } });
    expect(view.getByRole('alert').textContent).toMatch(/at most 4000 characters/);
    fireEvent.click(view.getByTestId('nsx-send'));
    expect(onDispatch).not.toHaveBeenCalled();
  });

  it('a retried dispatch reuses its key', async () => {
    const onDispatch = vi.fn()
      .mockImplementationOnce(() => Promise.reject(new Error('flaky')))
      .mockImplementation(async () => ({ delivery: 'delivered' }));
    const view = dispatching(onDispatch);
    fireEvent.click(view.getByTestId('nsx-send'));
    await waitFor(() => expect(view.getByRole('alert')).toBeTruthy());
    fireEvent.click(view.getByTestId('nsx-send'));
    await waitFor(() => expect(onDispatch).toHaveBeenCalledTimes(2));
    expect(onDispatch.mock.calls[1]![1]).toBe(onDispatch.mock.calls[0]![1]);
  });
});

describe('the keyboard', () => {
  it('⌘. opens the last panel, Escape closes a panel first, then the dialog', () => {
    const view = renderPopup();
    fireEvent.keyDown(document, { key: '.', metaKey: true });
    expect(view.getByTestId('lcd-panel-more')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(view.queryByTestId('lcd-panel-more')).toBeNull();
    expect(view.onDismiss).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(view.onDismiss).toHaveBeenCalled();
  });
});

describe('behind the robot', () => {
  it('permissions start on the teammate’s own and are sent only when changed', async () => {
    const view = renderPopup();
    expect((await view.spawn()).accessMode).toBeUndefined();
    view.openRow('robot', 'access');
    fireEvent.click(view.getByTestId('nsx-perm-plan'));
    expect(view.says('robot')).toContain('Plan');
    expect((await view.spawn()).accessMode).toBe('plan');
    fireEvent.click(view.getByTestId('lcd-i-robot'));
  });

  it('effort offers exactly the stops the model takes', () => {
    const view = renderPopup();
    view.panel('robot');
    expect(within(view.getByTestId('nsx-effort')).getAllByRole('radio').map((b) => b.textContent)).toEqual(['Low', 'Medium', 'High', 'Extra high', 'Max']);
  });

  it('a teammate saved with a retired model says so over the row, with the way to change it; Ultra says what it costs', () => {
    const view = renderPopup({ teammates: [{ id: 'tm-codex', label: 'Codex Teammate', agentTool: 'codex', model: 'gpt-6.2-sol', modelNote: 'GPT 5.6 was retired.' }] });
    expect(view.says('robot')).toContain('OpenAI GPT 6.2 Sol');
    const line = view.getByTestId('lcd-alert-model');
    expect(line.textContent).toContain('GPT 5.6 was retired.');
    fireEvent.click(within(line).getByRole('button', { name: 'Change' }));
    expect(view.getByTestId('nsx-effort-ultra').getAttribute('title')).toContain('starts helper agents · most costly');
  });
});

describe('remembered picks, per teammate', () => {
  it('a successful launch remembers them, and the next popup for that teammate restores them', async () => {
    const first = renderPopup();
    first.panel('robot');
    fireEvent.click(first.getByTestId('nsx-effort-low'));
    await first.spawn();
    first.unmount();
    const second = renderPopup();
    await waitFor(() => expect(second.says('robot')).toContain('effort low'));
    expect((await second.spawn()).reasoningEffort).toBe('low');
  });
});

describe('a remembered model that takes no effort', () => {
  it('does not leave the next model without one', async () => {
    const first = renderPopup();
    first.pickModel('Claude Haiku 4.5');
    expect((await first.spawn()).reasoningEffort).toBeUndefined();
    first.unmount();
    const second = renderPopup();
    await waitFor(() => expect(second.says('robot')).toContain('Haiku 4.5'));
    second.pickModel('Claude Opus 5.5');
    expect((await second.spawn()).reasoningEffort).toBe('high');
  });
});

describe('nothing to say is not said', () => {
  const EMPTY = { items: [], total: 0, budget: null, floor: 1.5, minEntries: 1 };

  it('nothing attached: no number, and no line', async () => {
    const view = renderPopup({ selection: { load: async () => ({ ...LAUNCH_DEFAULTS, memories: EMPTY, skills: EMPTY, references: EMPTY }) } });
    await waitFor(() => expect(view.getByTestId('nsx-send').getAttribute('aria-disabled')).toBe('false'));
    expect(view.says('attached')).toBe('Attach files, memories or tasks');
    expect(view.getByTestId('lcd-i-attached').textContent).toBe('');
    expect(view.queryByRole('alert')).toBeNull();
  });

  it('the connector list stays mounted while it is closed', () => {
    expect(renderPopup().getByTestId('lcd-panel-connectors').hidden).toBe(true);
  });
});

describe('a press in flight', () => {
  it('Escape and the scrim do nothing while launching; the answer still closes the card, once', async () => {
    let settle: (() => void) | null = null;
    const view = renderPopup({ onSpawn: vi.fn(() => new Promise<void>((resolve) => { settle = resolve; })) });
    await view.ready();
    fireEvent.click(view.getByTestId('nsx-send'));
    await view.findByTestId('lcd3-launching');
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(document.querySelector('.nsx-popup__scrim')!);
    expect(view.onDismiss).not.toHaveBeenCalled();
    settle!();
    await waitFor(() => expect(view.onDismiss).toHaveBeenCalledTimes(1));
  });

  it('a refusal after Escape was pressed mid-flight is still drawn on the card', async () => {
    let reject: ((e: Error) => void) | null = null;
    const view = renderPopup({ onSpawn: vi.fn(() => new Promise<void>((_, no) => { reject = no; })) });
    await view.ready();
    fireEvent.click(view.getByTestId('nsx-send'));
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(reject).not.toBeNull());
    reject!(new Error('teammate is paused'));
    await waitFor(() => expect(view.getByRole('alert').textContent).toContain('teammate is paused'));
    expect(view.onDismiss).not.toHaveBeenCalled();
  });

  it('a double press in one frame calls onSpawn once', async () => {
    const onSpawn = vi.fn(() => new Promise<void>(() => {}));
    const view = renderPopup({ onSpawn, onDismiss: () => {} });
    await view.ready();
    await waitFor(() => expect(view.getByTestId('nsx-send').getAttribute('aria-disabled')).toBe('false'));
    fireEvent.click(view.getByTestId('nsx-send'));
    fireEvent.keyDown(document, { key: 'Enter', metaKey: true });
    await waitFor(() => expect(onSpawn).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(onSpawn).toHaveBeenCalledTimes(1);
  });

  it('handed off to a host that keeps the card mounted: the card is idle again, and a second press replays the same key', async () => {
    const onSpawn = vi.fn(() => new Promise<void>(() => {}));
    const view = renderPopup({ onSpawn, onDismiss: () => {}, onLaunchStarted: () => true });
    await view.ready();
    await waitFor(() => expect(view.getByTestId('nsx-send').getAttribute('aria-disabled')).toBe('false'));
    fireEvent.click(view.getByTestId('nsx-send'));
    await waitFor(() => expect(onSpawn).toHaveBeenCalledTimes(1));
    expect(view.queryByTestId('lcd3-launching')).toBeNull();
    fireEvent.click(view.getByTestId('nsx-send'));
    await waitFor(() => expect(onSpawn).toHaveBeenCalledTimes(2));
    const ids = onSpawn.mock.calls.map((c) => (c as unknown as [{ clientMutationId: string }])[0].clientMutationId);
    expect(ids[1]).toBe(ids[0]);
  });

  it('a handoff that throws is a refused launch: nothing is sent and the card says why', async () => {
    const onSpawn = vi.fn();
    const view = renderPopup({ onSpawn, onLaunchStarted: () => { throw new Error('host exploded'); } });
    await view.ready();
    await waitFor(() => expect(view.getByTestId('nsx-send').getAttribute('aria-disabled')).toBe('false'));
    fireEvent.click(view.getByTestId('nsx-send'));
    await waitFor(() => expect(view.getByRole('alert').textContent).toContain('host exploded'));
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(onSpawn).not.toHaveBeenCalled();
    expect(view.queryByTestId('lcd3-launching')).toBeNull();
  });

  it('focus is parked on the launching line, never on the page behind', async () => {
    const view = renderPopup({ onSpawn: vi.fn(() => new Promise<void>(() => {})) });
    await view.ready();
    fireEvent.click(view.getByTestId('nsx-send'));
    const line = await view.findByTestId('lcd3-launching');
    expect(document.activeElement).toBe(line);
  });
});

describe('the ··· panel', () => {
  it('reads the plugin facts when it first opens — not at open, and not again on every render', async () => {
    const loadInstalledPlugins = vi.fn(async () => ({ installed: ['sales@synced'] }));
    const view = renderPopup({ loadInstalledPlugins });
    await view.ready();
    expect(loadInstalledPlugins).not.toHaveBeenCalled();
    fireEvent.click(view.getByTestId('lcd-i-more'));
    await waitFor(() => expect(loadInstalledPlugins).toHaveBeenCalledTimes(1));
    fireEvent.change(view.getByTestId('lcd3-notes'), { target: { value: 'a re-render' } });
    fireEvent.change(view.getByTestId('lcd3-notes'), { target: { value: 'another' } });
    expect(loadInstalledPlugins).toHaveBeenCalledTimes(1);
  });
});

describe('detaching a long press', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('before DETACH_AFTER_MS Escape does nothing and there is no ✕; after it, ✕ and Escape close the card and the press goes on', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let settle: (() => void) | null = null;
    const onSpawn = vi.fn(() => new Promise<void>((resolve) => { settle = resolve; }));
    const view = renderPopup({ onSpawn });
    await view.ready();
    await waitFor(() => expect(view.getByTestId('nsx-send').getAttribute('aria-disabled')).toBe('false'));
    fireEvent.click(view.getByTestId('nsx-send'));
    await view.findByTestId('lcd3-launching');
    act(() => { vi.advanceTimersByTime(DETACH_AFTER_MS - 100); });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(view.queryByTestId('lcd3-detach')).toBeNull();
    expect(view.onDismiss).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(200); });
    expect(view.getByTestId('lcd3-detach')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(view.onDismiss).toHaveBeenCalledTimes(1);
    settle!();
    await waitFor(() => expect(onSpawn).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); });
    expect(view.onDismiss).toHaveBeenCalledTimes(1); // the success does not dismiss twice
  });

  it('a refusal after detaching goes to the host’s onDetachedRefusal', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let reject: ((e: Error) => void) | null = null;
    const onDetachedRefusal = vi.fn();
    const view = renderPopup({ onSpawn: vi.fn(() => new Promise<void>((_, no) => { reject = no; })), onDetachedRefusal });
    await view.ready();
    await waitFor(() => expect(view.getByTestId('nsx-send').getAttribute('aria-disabled')).toBe('false'));
    fireEvent.click(view.getByTestId('nsx-send'));
    await waitFor(() => expect(reject).not.toBeNull());
    act(() => { vi.advanceTimersByTime(DETACH_AFTER_MS); });
    fireEvent.click(view.getByTestId('lcd3-detach'));
    expect(view.onDismiss).toHaveBeenCalledTimes(1);
    reject!(new Error('teammate is paused'));
    await waitFor(() => expect(onDetachedRefusal).toHaveBeenCalledWith('teammate is paused'));
  });
});

describe('round 3: a press and what is still on the card', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('a menu open at the press is closed by the collapse: after 8 s Escape detaches instead of closing a hidden menu', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = renderPopup({ onSpawn: vi.fn(() => new Promise<void>(() => {})) });
    await view.ready();
    await waitFor(() => expect(view.getByTestId('nsx-send').getAttribute('aria-disabled')).toBe('false'));
    view.panel('robot');
    fireEvent.keyDown(document, { key: 'Enter', metaKey: true });
    await view.findByTestId('lcd3-launching');
    act(() => { vi.advanceTimersByTime(DETACH_AFTER_MS); });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(view.onDismiss).toHaveBeenCalledTimes(1);
  });

  it('files dropped while a press is in flight are not taken', async () => {
    const { upload } = controlledUpload();
    const view = renderPopup({ upload, onSpawn: vi.fn(() => new Promise<void>(() => {})) });
    await view.ready();
    await waitFor(() => expect(view.getByTestId('nsx-send').getAttribute('aria-disabled')).toBe('false'));
    fireEvent.click(view.getByTestId('nsx-send'));
    await view.findByTestId('lcd3-launching');
    fireEvent.drop(view.getByTestId('launch-card'), { dataTransfer: { files: [file('late.log')], types: ['Files'] } });
    expect(upload).not.toHaveBeenCalled();
  });

  it('a press belongs to its subject: after the subject changes, the old answer is ignored and the new card launches', async () => {
    let settle: (() => void) | null = null;
    const onSpawn = vi.fn()
      .mockImplementationOnce(() => new Promise<void>((resolve) => { settle = resolve; }))
      .mockImplementation(() => new Promise<void>(() => {}));
    const view = renderPopup({ onSpawn });
    await view.ready();
    await waitFor(() => expect(view.getByTestId('nsx-send').getAttribute('aria-disabled')).toBe('false'));
    fireEvent.click(view.getByTestId('nsx-send'));
    await waitFor(() => expect(onSpawn).toHaveBeenCalledTimes(1));
    view.rerender(<div className="cv2-root"><LaunchComposerPopup {...view.props} subject={{ id: 'task-10', title: 'Another task' }} /></div>);
    await waitFor(() => expect(view.queryByTestId('lcd3-launching')).toBeNull());
    settle!();
    await act(async () => { await Promise.resolve(); });
    expect(view.onDismiss).not.toHaveBeenCalled();
    await waitFor(() => expect(view.getByTestId('nsx-send').getAttribute('aria-disabled')).toBe('false'));
    fireEvent.click(view.getByTestId('nsx-send'));
    await waitFor(() => expect(onSpawn).toHaveBeenCalledTimes(2));
    expect((onSpawn.mock.calls[1]![0] as { taskIds?: string[] }).taskIds).toEqual(['task-10']);
  });
});

describe('round 3: connectors', () => {
  const portWith = (catalog: () => Promise<never>) => ({ catalog }) as unknown as McpPort;

  it('a connector read that FAILED says so in the list, with Retry', async () => {
    const port = portWith(() => Promise.reject(new Error('down')));
    const view = renderPopup({}, (card) => <McpProvider port={port}>{card}</McpProvider>);
    fireEvent.click(view.getByTestId('lcd-i-connectors'));
    const list = view.getByTestId('lcd-panel-connectors');
    expect(list.hidden).toBe(false);
    await waitFor(() => expect(within(list).getByRole('alert').textContent).toContain('Retry connectors'));
    expect(view.queryByTestId('lcd3-connectors-empty')).toBeNull();
  });

  it('while connectors are still read, an untouched pick never holds Launch, and the block stays hidden', async () => {
    // The server resolves the Space's defaults at launch, so nothing waits on
    // this read; only an explicit pick waits ("Checking connectors…", McpPicker).
    const port = portWith(() => new Promise<never>(() => {}));
    const view = renderPopup({}, (card) => <McpProvider port={port}>{card}</McpProvider>);
    await view.ready();
    expect(view.getByTestId('nsx-send').getAttribute('aria-disabled')).toBe('false');
    expect(view.getByTestId('lcd-panel-connectors').hidden).toBe(true);
  });
});

describe('round 4', () => {
  afterEach(() => { vi.useRealTimers(); });
  const timeout = () => Promise.reject(Object.assign(new Error('the tm8 node did not answer within 180000ms'), { code: 'upstream_unavailable' }));

  it('a subject change during the timeout check clears it: the new subject can launch', async () => {
    const onSpawn = vi.fn().mockImplementationOnce(timeout).mockImplementation(() => new Promise<void>(() => {}));
    const view = renderPopup({ onSpawn, sessionsSince: () => new Promise(() => {}) });
    await view.ready();
    await waitFor(() => expect(view.getByTestId('nsx-send').getAttribute('aria-disabled')).toBe('false'));
    fireEvent.click(view.getByTestId('nsx-send'));
    await waitFor(() => expect(view.getByTestId('nsx-send').getAttribute('title')).toMatch(/Checking whether the launch that timed out started/));
    view.rerender(<div className="cv2-root"><LaunchComposerPopup {...view.props} subject={{ id: 'task-10', title: 'Another task' }} /></div>);
    await waitFor(() => expect(view.getByTestId('nsx-send').getAttribute('aria-disabled')).toBe('false'));
    expect(view.queryByRole('alert')).toBeNull();
    fireEvent.click(view.getByTestId('nsx-send'));
    await waitFor(() => expect(onSpawn).toHaveBeenCalledTimes(2));
  });

  it('a refusal brings back the SAME card: the picker is not remounted, so connectors are not read again', async () => {
    /* A failed read leaves the picker ready (the server resolves defaults), so Launch can be pressed. */
    const catalog = vi.fn(() => Promise.reject(new Error('down')));
    const port = { catalog } as unknown as McpPort;
    const view = renderPopup({ onSpawn: vi.fn(() => Promise.reject(new Error('teammate is paused'))) }, (card) => <McpProvider port={port}>{card}</McpProvider>);
    await view.ready();
    await waitFor(() => expect(view.getByTestId('nsx-send').getAttribute('aria-disabled')).toBe('false'));
    const reads = catalog.mock.calls.length;
    fireEvent.click(view.getByTestId('nsx-send'));
    await waitFor(() => expect(view.getByTestId('launch-card').textContent).toContain('teammate is paused'));
    expect(catalog.mock.calls.length).toBe(reads);
  });

  it('⌘. does nothing while the card is collapsed', async () => {
    const loadInstalledPlugins = vi.fn(async () => ({ installed: ['sales@synced'] }));
    const view = renderPopup({ loadInstalledPlugins, onSpawn: vi.fn(() => new Promise<void>(() => {})) });
    await view.ready();
    await waitFor(() => expect(view.getByTestId('nsx-send').getAttribute('aria-disabled')).toBe('false'));
    fireEvent.click(view.getByTestId('nsx-send'));
    await view.findByTestId('lcd3-launching');
    fireEvent.keyDown(document, { key: '.', metaKey: true });
    await act(async () => { await Promise.resolve(); });
    expect(loadInstalledPlugins).not.toHaveBeenCalled();
    expect(view.queryByTestId('lcd-panel-more')).toBeNull();
  });

  it('after a handoff to a host that keeps the card mounted, what is typed next is kept as a draft', async () => {
    const view = renderPopup({ onLaunchStarted: () => true, onDismiss: () => {}, onSpawn: vi.fn(() => new Promise<void>(() => {})) });
    await view.ready();
    await waitFor(() => expect(view.getByTestId('nsx-send').getAttribute('aria-disabled')).toBe('false'));
    fireEvent.click(view.getByTestId('nsx-send'));
    fireEvent.change(view.getByTestId('lcd3-notes'), { target: { value: 'typed after the handoff' } });
    view.unmount();
    const again = renderPopup();
    expect((again.getByTestId('lcd3-notes') as HTMLTextAreaElement).value).toBe('typed after the handoff');
  });

  it('detached under a host that keeps it mounted: the line stays (no ✕) until the press settles, then the card is idle', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let reject: ((e: Error) => void) | null = null;
    const view = renderPopup({ onDismiss: () => {}, onSpawn: vi.fn(() => new Promise<void>((_, no) => { reject = no; })) });
    await view.ready();
    await waitFor(() => expect(view.getByTestId('nsx-send').getAttribute('aria-disabled')).toBe('false'));
    fireEvent.click(view.getByTestId('nsx-send'));
    await waitFor(() => expect(reject).not.toBeNull());
    act(() => { vi.advanceTimersByTime(DETACH_AFTER_MS); });
    fireEvent.click(view.getByTestId('lcd3-detach'));
    expect(view.getByTestId('lcd3-launching')).toBeTruthy();
    expect(view.queryByTestId('lcd3-detach')).toBeNull();
    reject!(new Error('no'));
    await waitFor(() => expect(view.queryByTestId('lcd3-launching')).toBeNull());
    expect(view.getByTestId('nsx-send')).toBeTruthy();
  });
});
