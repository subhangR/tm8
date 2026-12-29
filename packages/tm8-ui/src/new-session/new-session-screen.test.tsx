// @vitest-environment jsdom
import { fireEvent, render, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { launchModel, type EntityId, type SpaceId } from '@tm8/contract';
import { createFixtureSeam } from '../data/fixtures/seam-fixture';
import { FIXTURE_SPACE_ID } from '../fixtures';
import { LAUNCH_TEAMMATES } from '../views/launch-fixtures';
import { NewSessionScreen } from './NewSessionScreen';

it.each([
  ['grok-4.7', 'codex'], ['grok-4.6', 'codex'],
  ['gemini-4-hydrogen-medium', 'antigravity'], ['gemini-4-neon-medium', 'antigravity'],
  ['gemini-4-carbon-medium', 'antigravity'], ['kimi-k3', 'claude-code'], ['kimi-k2.6', 'claude-code'],
])('starts a new session on %s and sends its tool with the newly created task', async (model, agentTool) => {
  const { commands } = createFixtureSeam();
  const createEntity = vi.fn(commands.createEntity);
  const sessionId = 'session-new' as EntityId;
  const spawn = vi.fn().mockResolvedValue(sessionId);
  const onSpawned = vi.fn();
  const view = render(<NewSessionScreen
    spaceId={FIXTURE_SPACE_ID as SpaceId}
    commands={{ createEntity }}
    spawn={spawn}
    launch={{ teammates: [LAUNCH_TEAMMATES[0]!], projects: [] }}
    initialDraft="Write a plan for the model rollout."
    onSessionReady={() => {}}
    onSpawned={onSpawned}
  />);

  fireEvent.click(view.getByTestId('nsx-model'));
  fireEvent.click(within(view.getByTestId('nsx-model-menu')).getByText(launchModel(model)!.label));
  fireEvent.click(view.getByTestId('nsx-send'));
  await waitFor(() => expect(onSpawned).toHaveBeenCalledWith(sessionId, expect.any(String)));

  expect(createEntity).toHaveBeenCalledOnce();
  const task = await createEntity.mock.results[0]?.value;
  expect(task?.entity?.kind).toBe('task');
  expect(spawn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    model, agentTool, taskIds: [task?.entity?.id],
  }));
});
