// @vitest-environment jsdom
/**
 * WHAT HAPPENS IN THE SPACE DOES NOT REDRAW A PAGE OF OBSERVE. The shell draws itself again on every live event, and a
 * page here can hold five hundred sessions. It has its own reads and its own rhythm, so an event is nothing to it.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { createFixtureSeam } from '../data/fixtures/seam-fixture';
import { FIXTURE_SPACE_ID } from '../fixtures';
// The shell loads these two when Observe is opened. They are here already, so the test does not wait for them.
import '../observability/ObserveScreen';
import '../observability/PagesList';
import { telemetryPort } from '../observability/telemetry.testkit';
import { createMemoryTarget } from '../routes';
import { resetNav } from '../stores/navStore';
import { GateApp } from './GateApp';

const drawn = vi.hoisted(() => ({ page: 0, list: 0 }));
vi.mock('../observability/pages/overview', async (original) => {
  const real = await original<typeof import('../observability/pages/overview')>();
  return { ...real, OverviewPage: (p: Parameters<typeof real.OverviewPage>[0]) => { drawn.page += 1; return real.OverviewPage(p); } };
});
vi.mock('../shell/FrameNav', async (original) => {
  const real = await original<typeof import('../shell/FrameNav')>();
  return { ...real, FrameNav: (p: Parameters<typeof real.FrameNav>[0]) => { drawn.list += 1; return real.FrameNav(p); } };
});

beforeEach(() => { window.localStorage.clear(); resetNav(); });
afterEach(cleanup);
const settle = (ms: number) => act(async () => { await new Promise((done) => setTimeout(done, ms)); });

it('live events leave the page and its list alone', async () => {
  const seam = createFixtureSeam();
  seam.telemetry = telemetryPort();
  render(<GateApp seam={seam} routerTarget={createMemoryTarget(`#/s/${FIXTURE_SPACE_ID}/observe/overview`)} />);
  await screen.findByText('lost in restarts');
  await settle(600);
  const before = { ...drawn };
  expect(before.page).toBeGreaterThan(0);
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await (seam.commands as unknown as { createEntity(input: unknown): Promise<unknown> })
        .createEntity({ spaceId: FIXTURE_SPACE_ID, kind: 'task', content: { title: `T${i}` }, title: `T${i}`, clientMutationId: `m${i}` });
    });
    await settle(50);
  }
  expect(drawn).toEqual(before);
});
