// @vitest-environment jsdom
/**
 * ✦ Jev on the launch card v3 (mock 01a0df08; owner answers 01a0df30 and
 * 01a0df3e; the v3 coordinator's Decision 7).
 *
 * What must hold: ✦ is behind the robot, not drawn without Jev, and says why
 * when it can't ask (no key, before any click); one press asks, and the strip's picks land
 * TICKED, marked ✦ in their groups; Jev's top teammate is applied while the
 * teammate is untouched, else it waits in the teammate menu; the model waits
 * in the model menu until clicked; "Undo Jev's changes" reverts Jev's picks
 * and its teammate but keeps the person's later edits; a hand-picked teammate
 * clears Jev's picks and turns ✦ stale WITHOUT re-asking; Jev's other
 * teammates are drawn in the Teammates group but not sent.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, waitFor } from '@testing-library/react';
import type { CredentialsServiceKeysStatusView, LaunchSuggestResult } from '@tm8/contract';

import { answeringPort, failedGroup, item, MEMORIES, okGroup } from '../jev/test-support';
import { renderPopup } from './launch-test-kit';

beforeEach(() => { localStorage.clear(); });

/* Jev's memories as NON-defaults of LAUNCH_DEFAULTS (whose one memory default
   is ent-mem-tokens): its two suggested ones are ADDED. */
const JEV_MEMORIES = okGroup({
  ...MEMORIES,
  items: [item('mem-a', 'memory', 2.8, true), item('mem-b', 'memory', 1.9, true), item('mem-c', 'memory', 0.3, false)],
});

const RANKS = okGroup({
  items: [
    item('tm-scout', 'team_member', 2.7, true, ['space'], 'scout'),
    item('tm-forge', 'team_member', 1.8, true, ['space'], 'forge'),
    item('tm-other', 'team_member', 1.6, true, ['space'], 'reviewer'),
  ],
  noFit: false,
  floor: 1.5,
});

function setup(groups: Partial<LaunchSuggestResult['groups']> = {}, over: Parameters<typeof renderPopup>[0] = {}) {
  const port = answeringPort({ teammates: RANKS, memories: JEV_MEMORIES, ...groups });
  const view = renderPopup({ jev: port, ...over });
  const ask = async () => {
    await view.ready();
    view.panel('robot');
    await act(async () => { fireEvent.click(view.getByTestId('lcd3-jev')); });
    await waitFor(() => expect(view.getByTestId('lcd3-jev').getAttribute('data-status')).toBe('done'));
  };
  return { ...view, port, ask };
}

/** `credentials.serviceKeys.status` as the host reads it; no key of the member's, and no node fallback, unless said. */
const keyStatus = (status: Partial<CredentialsServiceKeysStatusView> = {}) => async (): Promise<CredentialsServiceKeysStatusView> => ({
  store: 'present',
  keys: [{ provider: 'typesafe', connected: false, keyHint: null, updatedAt: null, nodeFallback: false }],
  ...status,
});

describe('the ✦ button', () => {
  it('is not drawn when the host wires no Jev', () => {
    const view = renderPopup();
    view.panel('robot');
    expect(view.queryByTestId('lcd3-jev')).toBeNull();
  });

  it('is greyed BEFORE any click when no key resolves — neither yours nor the node’s', async () => {
    const view = setup({}, { jevKeyStatus: keyStatus() });
    view.panel('robot');
    await waitFor(() => expect(view.getByTestId('lcd3-jev').getAttribute('data-status')).toBe('off'));
    expect(view.getByTestId('lcd3-jev').textContent).toMatch(/Add your TypeSafe key/);
    expect(view.port.inputs).toHaveLength(0);
  });

  it('is in colour when the node’s key is the fallback', async () => {
    const status = { keys: [{ provider: 'typesafe' as const, connected: false, keyHint: null, updatedAt: null, nodeFallback: true }] };
    const view = setup({}, { jevKeyStatus: keyStatus(status) });
    await view.ready();
    view.panel('robot');
    expect(view.getByTestId('lcd3-jev').getAttribute('data-status')).toBe('ready');
  });
});

describe('asking', () => {
  it('one press asks, and what it picks lands ticked, marked as its own', async () => {
    const view = setup();
    await view.ask();
    expect(view.port.inputs).toHaveLength(1);
    view.panel('attached');
    expect(view.getByTestId('lcd3-row-mem-a').textContent).toContain('suggested by Jev');
    expect(view.says('attached')).toContain('3 memories');
    const input = await view.spawn();
    expect(input.selection?.memoryIds).toEqual(['ent-mem-tokens', 'mem-a', 'mem-b']);
    expect(input.jevRunId).toBeTruthy();
  });

  it('its top teammate is applied while the teammate is untouched; the others ride as teammates to ask', async () => {
    const view = setup();
    await view.ask();
    expect(view.says('robot')).toMatch(/^scout, /);
    expect(view.says('attached')).toMatch(/teammate/);
    const input = await view.spawn();
    expect(input.teamMemberId).toBe('tm-scout');
    expect(input.selection?.teammateIds?.length).toBeGreaterThan(0);
    expect(input.selection?.teammateIds).not.toContain('tm-scout');
  });

  it('after a hand-picked teammate, Jev’s pick waits in the teammate menu instead', async () => {
    const view = setup();
    await view.ready();
    view.panel('robot');
    fireEvent.click(view.getByTestId('lcd-bot-tm-forge'));
    await act(async () => { fireEvent.click(view.getByTestId('lcd3-jev')); });
    await waitFor(() => expect(view.getByTestId('lcd3-jev').getAttribute('data-status')).toBe('done'));
    expect(view.says('robot')).toMatch(/^forge, /);
    fireEvent.click(view.getByTestId('lcd3-jev-teammate'));
    expect(view.says('robot')).toMatch(/^scout, /);
  });

  it('the model waits until clicked', async () => {
    const view = setup({ model: okGroup({ tier: 'deep', model: 'claude-opus-5', agentTool: 'claude-code', effort: 'max', need: 2.4, workKind: 'design', reasons: ['Cross-package change.'] }) });
    await view.ask();
    const row = view.getByTestId('lcd3-jev-model');
    expect(row.textContent).toContain('Cross-package change.');
    fireEvent.click(row);
    const input = await view.spawn();
    expect(input.model).toBe('claude-opus-5');
    expect(input.reasoningEffort).toBe('max');
  });

  it('a failed group can be tried again', async () => {
    const view = setup({ skills: failedGroup('timeout') });
    await view.ask();
    const retry = view.getByTestId('lcd3-jev-retry-skills');
    expect(view.getByTestId('lcd3-jev').textContent).toContain('timeout');
    await act(async () => { fireEvent.click(retry); });
    expect(view.port.inputs).toHaveLength(2);
  });

  it('its cost shows', async () => {
    const view = setup();
    await view.ask();
    expect(view.getByTestId('lcd3-jev').textContent).toMatch(/\$/);
  });
});

describe('an unticked Jev pick', () => {
  it('stays in the list with its reason, one tick away', async () => {
    const view = setup();
    await view.ask();
    view.panel('attached');
    view.tick('mem-a');
    expect(view.says('attached')).toContain('2 memories');
    expect(view.getByTestId('lcd3-row-mem-a').getAttribute('title')).toMatch(/^Jev: /);
    view.tick('mem-a');
    const input = await view.spawn();
    expect([...(input.selection?.memoryIds ?? [])].sort()).toEqual(['ent-mem-tokens', 'mem-a', 'mem-b']);
  });
});

describe('a default Jev left out', () => {
  it('stays in the list, unticked, with Jev’s reason, and one tick brings it back', async () => {
    /* ent-mem-tokens is LAUNCH_DEFAULTS' one memory default; Jev ranks it below the floor. */
    const view = setup({ memories: okGroup({ ...MEMORIES, items: [item('ent-mem-tokens', 'memory', 0.3, false, ['teammate'])] }) });
    await view.ask();
    await waitFor(() => expect(view.says('attached')).not.toMatch(/memor/));
    view.panel('attached');
    const row = view.getByTestId('lcd3-row-ent-mem-tokens');
    expect(row.textContent).toContain('left out by Jev');
    expect(row.getAttribute('title')).toMatch(/^Jev: /);
    view.tick('ent-mem-tokens');
    await waitFor(() => expect(view.says('attached')).toContain('1 memory'));
  });
});

describe('undo and staleness', () => {
  it('Undo Jev’s changes reverts its picks and its teammate, and keeps a later edit of yours', async () => {
    const view = setup();
    await view.ask();
    view.openRow('more', 'skills');
    fireEvent.focus(view.getByTestId('lcd-context-skills-find'));
    fireEvent.click(view.getByTestId('lcd-context-skills-add-sk-extra'));
    view.panel('robot');
    fireEvent.click(view.getByTestId('lcd3-jev-undo'));
    expect(view.says('robot')).toMatch(/^forge, /);
    const input = await view.spawn();
    expect(input.selection?.memoryIds ?? ['ent-mem-tokens']).toEqual(['ent-mem-tokens']);
    expect(input.selection?.skillIds).toContain('sk-extra');
  });

  it('a hand-picked teammate clears Jev’s picks and turns ✦ stale — without asking again', async () => {
    const view = setup();
    await view.ask();
    fireEvent.click(view.getByTestId('lcd-bot-tm-forge'));
    await waitFor(() => expect(view.getByTestId('lcd3-jev').getAttribute('data-status')).toBe('stale'));
    expect(view.port.inputs).toHaveLength(1);
    view.panel('attached');
    expect(view.getByTestId('lcd-panel-attached').textContent).not.toMatch(/Jev/);
  });
});

describe('the spawn payload', () => {
  it('without pressing ✦, the payload carries no Jev run', async () => {
    const view = setup();
    await view.ready();
    const input = await view.spawn();
    expect(input.jevRunId).toBeUndefined();
    expect(view.port.inputs).toHaveLength(0);
  });
});
