/** THE TABS ABOVE THE PANEL. A press shows one, the cross or the middle button closes it, and the plus opens an empty one. */
import type { SpaceSummary } from '@tm8/contract';
import { KindIcon } from '../domain/KindIcon';
import { Icon, IconButton } from './parts';
import type { Place, Tab } from './tabs';

const EMPTY: Readonly<Record<string, string>> = { tasks: 'New task', new: 'New task', teammates: 'Teammates', town: 'Town' };

export function TabStrip({ tabs, active, spaces, here, onShow, onClose, onNew, onBar }: {
  tabs: readonly Tab[]; active: string; spaces: readonly SpaceSummary[]; here: string; onShow(place: Place): void; onClose(key: string): void; onNew(): void; /** Brings the bar back. Absent: it is there. */ onBar?: (() => void) | undefined;
}) {
  return (
    <nav className="dk-tabs" aria-label="Open tabs" data-testid="symphony-tabs">
      {onBar ? <IconButton art="bar" label="Show the bar (⌘\\)" onPress={onBar} tag="symphony-show-bar" /> : null}
      <ul>
        {tabs.map(({ key, place, title, kind }) => {
          const name = title ?? (place.id ? 'Reading' : EMPTY[place.page] ?? 'New task');
          const space = place.spaceId === here ? null : spaces.find((s) => s.id === place.spaceId)?.name ?? null;
          return (
            <li key={key} data-active={key === active || undefined} data-testid="symphony-tab"
              onMouseDown={(event) => { if (event.button === 1) event.preventDefault(); }} onAuxClick={(event) => { if (event.button === 1) onClose(key); }}>
              <button type="button" className="dk-tab" aria-current={key === active ? 'page' : undefined} title={space ? `${name} (${space})` : name} onClick={() => onShow(place)}>
                {kind ? <KindIcon kind={kind} size={14} /> : null}<span>{name}</span>{space ? <span className="dk-quiet">{space}</span> : null}
              </button>
              <button type="button" className="dk-tab__close" aria-label={`Close ${name}`} onClick={() => onClose(key)}><Icon art="close" size={12} /></button>
            </li>
          );
        })}
      </ul>
      <button type="button" className="dk-icon" aria-label="New tab" title="New tab" onClick={onNew}><Icon art="plus" /></button>
    </nav>
  );
}
