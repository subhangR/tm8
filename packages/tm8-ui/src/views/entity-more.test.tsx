// @vitest-environment jsdom
/**
 * MORE, on an open entry of the phone, through the real `EntityView` inside the real surface provider, driven the way a
 * thumb would. `panel-phone-chrome.test.tsx` holds which rows there are; it would pass with no host mounting them, and
 * then a phone would have no way to an entry's links, its messages and its verbs at all.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, waitFor, within } from '@testing-library/react';
import { EntityView } from './EntityView';
import { useGateData, type GateData } from './useGateData';
import { sampleConnectors } from '../data/fixtures/sample-connectors';
import { createFixtureSeam } from '../data/fixtures/seam-fixture';
import { McpProvider } from '../mcp/context';
import { EntityMore, MobileSurfaceProvider } from '../mobile';
import { getKind, resolveAction, type ActionRef } from '../domain';
import { screenStackStore } from '../stores/screenStackStore';
import type { DetailReasons } from '../panels';

const REASONS: DetailReasons = {
  presenceHollow: 'Presence isn’t measured yet.',
  versionHistory: 'Version history isn’t available yet.',
  provenanceHollow: 'Authorship provenance isn’t available yet.',
  shareUnavailable: 'Sharing into a session isn’t available yet.',
  withdrawUnavailable: 'Withdrawing a handoff isn’t available yet.',
};

function TasksHost() {
  const data = useGateData({ leftKind: 'task', rightKind: 'work_session', seam: createFixtureSeam() });
  return (
    <EntityView
      data={data as GateData & { pull?: (id: string) => void }}
      kind="task"
      reasons={REASONS}
      onNotice={() => {}}
      onLaunchOpen={() => {}}
      launchSubjectId={null}
    />
  );
}

/**
 * The phone shell, stood up the way `MobileShell` does: the surface provider
 * around the screen, with the frame's sheet host as a real node. There is no
 * provider on any desktop path, so this wrapper IS the fork — `desktop()` below
 * is the identical mount with it removed and nothing else changed.
 */
function phone(header: HTMLElement | null = null, connectors: ReturnType<typeof sampleConnectors> | null = null) {
  const host = document.createElement('div');
  host.className = 'msheet-host';
  document.body.append(host);
  return render(
    <div className="cv2-root" data-shell="mobile">
      <MobileSurfaceProvider sheetHost={host} headerHost={header}>
        <McpProvider port={connectors}>
          <TasksHost />
        </McpProvider>
      </MobileSurfaceProvider>
    </div>,
  );
}

function desktop() {
  return render(<TasksHost />);
}

/**
 * Open the first task in the list — the phone's list-to-entity navigation.
 *
 * The tile's TITLE is the select control, not the tile root: `.pn-tt` is a
 * card holding several independent controls (the state dot, the assignee
 * picker, the row cluster) and a click handler on the whole card would make
 * every one of them a navigation. Clicking the root does nothing, which is
 * correct and is how the first draft of this file failed.
 */
async function openFirstTask(view: ReturnType<typeof phone>) {
  /* The phone draws its own list (t-lists): one row button per entity, and
     the whole row is the navigation — it carries no other control. */
  const row = await waitFor(() => view.getAllByTestId('phone-list-row')[0] as HTMLElement);
  fireEvent.click(row);
  return waitFor(() => view.getByTestId('entity-detail-panel'));
}

/*
 * THE SCREEN STACK IS MODULE-LEVEL, so a selection made by one case is still
 * open at the start of the next: the list has already been replaced by the
 * entity and there is no tile left to click. That is correct product behaviour
 * — the phone restores where you were — and a test isolation problem. Cleared
 * per case, so each one starts on the list the way a first visit does. Found by
 * the second and third cases failing to find a tile the first had navigated
 * away from.
 */
beforeEach(() => screenStackStore.getState().clearAll());

describe('More, on an open entry of the phone', () => {
  it('is on the entry and not on its list, one word and nothing over the page', async () => {
    const view = phone();
    await waitFor(() => expect(view.getByTestId('phone-list-new')).toBeTruthy());
    expect(view.queryByTestId('entity-more')).toBeNull();

    await openFirstTask(view);
    expect(view.getByTestId('entity-more').textContent).toBe('More');
    expect(view.queryByTestId('phone-list-new')).toBeNull();
  });

  it('stands in the header the frame keeps for it', async () => {
    const header = document.createElement('span');
    document.body.append(header);
    const view = phone(header);
    await openFirstTask(view);
    await waitFor(() => expect(within(header).getByTestId('entity-more')).toBeTruthy());
  });

  it('is not there on a laptop, which has the strip and the tabs of the panel', async () => {
    const view = desktop();
    const tile = await waitFor(() => view.getAllByTestId('list-tile')[0] as HTMLElement);
    fireEvent.click(tile.querySelector('.pn-tt__title') as HTMLElement);
    await waitFor(() => expect(view.getByTestId('panel-tabs')).toBeTruthy());
    expect(view.queryByTestId('entity-more')).toBeNull();
  });

  it('has the messages, the links and every verb of the type, each in words', async () => {
    const view = phone();
    await openFirstTask(view);
    fireEvent.click(view.getByTestId('entity-more'));
    const sheet = within(await view.findByTestId('entity-more-sheet'));

    for (const ref of getKind('task').panel.primaries ?? []) {
      const action = resolveAction(ref as ActionRef);
      expect(sheet.getByTestId(`entity-more-${ref}`).textContent, `task declares ${ref}`).toContain(action.says ?? action.label);
    }
    expect(sheet.getByTestId('entity-more-discussion').textContent).toMatch(/^Messages/);
    expect(sheet.getByTestId('entity-more-connections').textContent).toMatch(/^Links/);
    expect(sheet.getByTestId('entity-more-run').textContent).toContain('Start an agent');
    /* None is not a number to read. */
    expect(sheet.queryAllByText('0')).toEqual([]);
    /* The page itself is not one of its rows. */
    expect(sheet.queryByTestId('entity-more-content')).toBeNull();
  });

  it('leads to the messages in the sheet there already is, and is gone behind them', async () => {
    const view = phone();
    await openFirstTask(view);
    fireEvent.click(view.getByTestId('entity-more'));
    fireEvent.click(within(await view.findByTestId('entity-more-discussion')).getByRole('button'));
    await waitFor(() => expect(view.getByTestId('entity-view-aux-sheet')).toBeTruthy());
    expect(view.queryByTestId('entity-more-sheet')).toBeNull();
  });
});

describe('the connectors of an entry', () => {
  it('are a row of More and a sheet of their own, and not a list over its text', async () => {
    const view = phone(null, sampleConnectors());
    const panel = await openFirstTask(view);
    fireEvent.click(view.getByTestId('entity-more'));
    fireEvent.click(within(await view.findByTestId('entity-more-connectors')).getByRole('button'));
    expect(await within(await view.findByTestId('entity-connectors-sheet')).findByText('Gmail')).toBeTruthy();
    expect(within(panel).queryByText('Gmail')).toBeNull();
  });

  it('are no row where this server has none', async () => {
    const view = phone();
    await openFirstTask(view);
    fireEvent.click(view.getByTestId('entity-more'));
    await view.findByTestId('entity-more-discussion');
    expect(view.queryByTestId('entity-more-connectors')).toBeNull();
  });
});

describe('a row of More', () => {
  it('that cannot be pressed now stands under the others and says why', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const stop = vi.fn();
    const view = render(
      <MobileSurfaceProvider sheetHost={host}>
        <EntityMore label="Agent" items={[{ id: 'again', label: 'Start again', reason: 'This agent has not ended.' }, { id: 'stop', label: 'Stop', count: 1200, onSelect: stop }]} />
      </MobileSurfaceProvider>,
    );
    fireEvent.click(view.getByTestId('entity-more'));
    const rows = within(within(host).getByTestId('entity-more-sheet')).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual(['Stop1,200', 'Start againThis agent has not ended.']);
    expect(rows.map((row) => within(row).queryByRole('button') !== null)).toEqual([true, false]);
    fireEvent.click(within(rows[0]!).getByRole('button'));
    /* What it does waits until the sheet has gone. */
    await waitFor(() => expect(stop).toHaveBeenCalledOnce());
  });
});
