// @vitest-environment jsdom
/** A Work tab shows what an entity says and does. The connectors that equip it are not asked for, nor drawn, there. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { EntityId, SpaceId } from '@tm8/contract';
import { createFixtureSeam } from '../../data/fixtures/seam-fixture';
import { FIXTURE_SPACE_ID } from '../../fixtures';
import { createMemoryTarget } from '../../routes';
import { resetNav } from '../../stores/navStore';
import { screenStackStore } from '../../stores/screenStackStore';
import { GateApp } from '../../views/GateApp';

const SPACE = FIXTURE_SPACE_ID as SpaceId;
beforeEach(() => {
  window.localStorage.clear();
  resetNav();
  screenStackStore.getState().clearAll();
});
afterEach(cleanup);

it('a doc in a Work tab has no connectors', async () => {
  const seam = createFixtureSeam();
  await seam.openSpace(SPACE);
  const id = (await seam.commands.createEntity({
    clientMutationId: 't-notes', spaceId: SPACE, kind: 'doc', title: 'Interview notes', content: { body: 'See what every agent does.' },
  })).entity!.id as EntityId;
  const catalog = vi.fn(async (_target?: string) => ({ servers: [], defaults: [], canRegister: false, canAttach: true }));
  Object.assign(seam, { mcp: () => ({ catalog }) });
  render(<GateApp seam={seam} routerTarget={createMemoryTarget(`#/s/${SPACE}/e/${id}`)} />);
  expect(await screen.findByTestId('tab-workspace')).toBeTruthy();
  expect(await screen.findByText('See what every agent does.')).toBeTruthy();
  expect(catalog.mock.calls.flat()).not.toContain(id);
  expect(screen.queryByRole('region', { name: 'Entity connectors' })).toBeNull();
});
