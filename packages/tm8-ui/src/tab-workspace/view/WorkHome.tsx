/**
 * What stands on the laptop's screen while no tab does: Home, beside an open list one line that says so, or what became of
 * the entry a link names.
 */
import { useMemo } from 'react';
import type { EntityId } from '@tm8/contract';
import { AGENT_TYPE, getKind, typeWords } from '../../domain';
import { Home, SetupNotice, type HomeDoors } from '../../home';
import { EmptyState } from '../../kit';
import { homeDoor, NoScreen, noScreenWords, Opening } from '../../shell/NoScreen';
import type { NamedEntry } from '../runtime/placeStore';
import { useShellFrame } from './context';
import { useOpenKind } from './railParts';
import { RestoreOffer } from './RestoreOffer';

export function WorkHome() {
  const { gate, openEntity } = useShellFrame();
  const { navigateView, agentsBoard, data, setup } = gate;
  const openType = useOpenKind();
  const doors = useMemo<HomeDoors>(() => ({
    openEntity,
    openList: openType,
    openNeedsYou: (item) => navigateView({ view: 'needsYou', ...(item ? { rootId: item as EntityId } : {}) }),
    openAgents: () => (agentsBoard ? agentsBoard.open() : openType(AGENT_TYPE)),
  }), [openEntity, navigateView, agentsBoard, openType]);
  return <Home data={data} doors={doors} notices={<><SetupNotice offer={setup} /><RestoreOffer /></>} />;
}

/** A link names an entry that is not open here yet: it is being read, or the server gave nothing for it. */
export function NamedEntryPage({ entry }: { entry: NamedEntry }) {
  const { goHome } = useShellFrame();
  return entry === 'opening' ? <Opening /> : <NoScreen {...noScreenWords('gone', '')} door={homeDoor(goHome)} testId="entry-gone" />;
}

/** A list stands open, and nothing from it does. The button that makes a new one is the list's own. */
export function NothingOpen() {
  const { currentKind } = useShellFrame();
  return (
    <div className="fr-nothing" data-testid="nothing-open">
      <EmptyState>{currentKind ? `No ${typeWords(getKind(currentKind)).one.toLowerCase()} is open.` : 'Nothing is open.'}</EmptyState>
    </div>
  );
}
