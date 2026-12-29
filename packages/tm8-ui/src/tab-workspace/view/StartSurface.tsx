/**
 * HOME IN THE CLASSIC LAYOUTS: the content while no tab is in front (`WorkHome.tsx`, the page the frame shows). It comes by
 * itself when none is open, and by the tm8 mark with the tabs kept (`runtime/home.ts`). The strip's + is still the way to
 * search, to what was open lately and to every other kind of thing (`Chooser`).
 */
import { visibleTabIds } from '../runtime/selectors';
import { useWorkspaceState } from './context';
import { WorkHome } from './WorkHome';
import './creation.css';

/** Opens the tab-strip scope control (workstream D owns the popover). */
function openScopePicker(): void {
  document.querySelector<HTMLElement>('[data-testid="tws-scope"]')?.click();
}

export function StartSurface() {
  /* A type filter can hide every tab there is. Then nobody sees why the strip is empty. */
  const hidden = useWorkspaceState((s) => s.scope.mode === 'byType' && visibleTabIds(s).length === 0);
  return (
    <div className="tws-startsurface" data-testid="tws-start">
      {hidden ? (
        <p className="tws-start-hidden">
          No open tabs for the selected types.
          <button type="button" className="tws-pick-link" onClick={openScopePicker} data-testid="tws-start-change-scope">Change tab scope</button>
        </p>
      ) : null}
      <WorkHome />
    </div>
  );
}
