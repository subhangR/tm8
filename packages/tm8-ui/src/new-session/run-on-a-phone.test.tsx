// @vitest-environment jsdom
/**
 * RUN ON A PHONE opens the card of every other page, and the start opens the agent's own page. Through the real page of an
 * entry (`views/EntityView`), as `MobileShell` mounts it: until 28 December 2026 the phone had a sheet of its own there.
 */
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { EntityId } from '@tm8/contract';
import { createFixtureSeam } from '../data/fixtures/seam-fixture';
import { AGENT_TYPE } from '../domain';
import { MobileSurfaceProvider } from '../mobile';
import type { DetailReasons } from '../panels';
import { screenStackStore } from '../stores/screenStackStore';
import { EntityView } from '../views/EntityView';
import { useGateData, type GateData } from '../views/useGateData';

const REASONS = { presenceHollow: '', versionHistory: '', provenanceHollow: '', shareUnavailable: '', withdrawUnavailable: '' } satisfies DetailReasons;
beforeEach(() => { screenStackStore.getState().clearAll(); localStorage.clear(); });
afterEach(() => { cleanup(); document.body.replaceChildren(); });

it('opens the one card for the task that is open, and after the start the page of its agent', async () => {
  const seam = createFixtureSeam();
  const spawn = vi.spyOn(seam.commands, 'spawn');
  const opened = vi.fn();
  function Phone() {
    const data = useGateData({ leftKind: 'task', rightKind: 'work_session', seam });
    const [on, setOn] = useState<EntityId | null>(null);
    return (
      <EntityView data={data as GateData & { pull?: (id: string) => void }} kind="task" reasons={REASONS} onNotice={() => undefined}
        onLaunchOpen={setOn} launchSubjectId={on} onLaunchCancel={() => setOn(null)} onOpenEntityPage={opened} />
    );
  }
  const host = document.createElement('div');
  document.body.append(host);
  render(<div className="cv2-root" data-shell="mobile"><MobileSurfaceProvider sheetHost={host}><Phone /></MobileSurfaceProvider></div>);
  const row = await waitFor(() => screen.getAllByTestId('phone-list-row')[0]!);
  fireEvent.click(row);
  await screen.findByTestId('entity-detail-panel');
  fireEvent.click(screen.getByTestId('entity-fab'));
  fireEvent.click((await screen.findByRole('menu')).querySelector<HTMLElement>('[data-fab-item="run"]')!);

  const card = await screen.findByTestId('run-card');
  expect(screen.queryByTestId('launch-sheet')).toBeNull();
  // The first task of the made-up Space is called by an id, and no id stands on a screen.
  expect(within(card).getByRole('heading').textContent).toBe('Start an agent on a task without a name');
  // The model, one button for the other choices, and Start: what fits a phone.
  expect(within(card).getByTestId('nsx-choices')).toBeTruthy();

  const start = within(card).getByTestId('nsx-send');
  await waitFor(() => expect(start.getAttribute('aria-disabled')).not.toBe('true'));
  fireEvent.click(start);
  await waitFor(() => expect(opened).toHaveBeenCalledTimes(1));
  expect(spawn).toHaveBeenCalledTimes(1);
  expect(opened.mock.calls[0]).toEqual([expect.any(String), AGENT_TYPE]);
  await waitFor(() => expect(screen.queryByTestId('run-card')).toBeNull());
});
