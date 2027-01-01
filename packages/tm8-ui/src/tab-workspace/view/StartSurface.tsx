/**
 * HOME ON THE DESKTOP: the content while no tab is in front (`home/Home.tsx`). It
 * comes by itself when none is open, and by the tm8 mark with the tabs kept
 * (`runtime/home.ts`). The strip's + is still the way to search, to what was open
 * lately and to every other kind of thing (`Chooser`).
 *
 * `restoreSlot` holds "Restore N tabs from your last session" (W2-I's
 * `RestoreOffer`, the default); it stands above everything else.
 */
import { useMemo, type ReactNode } from 'react';
import { giveFirstWords } from '../../chat-home/first-words';
import { HomeScreen, type HomeLands } from '../../views/HomeScreen';
import { visibleTabIds } from '../runtime/selectors';
import type { KindId } from '../runtime/types';
import { useWorkspace, useWorkspaceState } from './context';
import { RestoreOffer } from './RestoreOffer';
import { HomeChat } from './HomeChat';
import './creation.css';

/** Opens the tab-strip scope control (workstream D owns the popover). */
function openScopePicker(): void {
  document.querySelector<HTMLElement>('[data-testid="tws-scope"]')?.click();
}

export function StartSurface({ restoreSlot = <RestoreOffer /> }: { restoreSlot?: ReactNode } = {}) {
  const { gate, runtime, spaceId } = useWorkspace();
  /* A type filter can hide every tab there is. Then nobody sees why the strip is empty. */
  const hidden = useWorkspaceState((s) => s.scope.mode === 'byType' && visibleTabIds(s).length === 0);
  const { doors } = gate.home;

  const lands = useMemo<HomeLands>(() => {
    /** A new tab with the words in it. False: the Workspace asks something first (a type filter), and the words stay on Home. */
    const draft = (kind: KindId, fill: (tabId: string, draftId: string) => void): boolean => {
      const { status, tabId } = runtime.dispatch({ command: 'workspace.drafts.open', args: { kind }, source: 'click' });
      const tab = tabId ? runtime.store.getState().tabs[tabId] : undefined;
      if (status !== 'applied' || tab?.type !== 'draft') return false;
      fill(tab.id, tab.draftId);
      return true;
    };
    return {
      openEntity: (id, kind) => doors.openEntity(id, kind),
      talk: (words) => draft('chat', (tabId) => giveFirstWords(tabId, words)),
      compose: (words) => draft('work_session', (tabId, draftId) => {
        if (!words) return;
        runtime.drafts.set(draftId, { draft: words, title: '' });
        runtime.dispatch({ command: 'workspace.drafts.markDirty', args: { tabId, dirty: true }, source: 'keyboard' });
      }),
    };
  }, [runtime, doors]);

  return (
    <div className="tws-startsurface" data-testid="tws-start">
      <HomeScreen shape="desk" data={gate.data} spaceId={spaceId} gate={gate.home} lands={lands} chat={<HomeChat />} before={(
        <>
          {restoreSlot}
          {hidden ? (
            <p className="tws-start-hidden">
              No open tabs for the selected types.
              <button type="button" className="tws-pick-link" onClick={openScopePicker} data-testid="tws-start-change-scope">Change tab scope</button>
            </p>
          ) : null}
        </>
      )} />
    </div>
  );
}
