/**
 * THE OVERVIEW TAB'S BODY — the craft's own tab, always first and pinned.
 * Its view is the craft detail panel (`CraftDetailPanel`, L4.2): every page
 * live, stacked; or a product craft's path (`ProductOverview`). Its strip is
 * the craft's (Run, rename, delete, links), mounted by `CraftScreen`.
 *
 * The craft's own entity body stays MOUNTED under a Workspace host: it is
 * what portals the craft's Run and ⋯ into the strip, and what the strip's
 * Links and Messages show. It is hidden while the overview's section is the
 * entity view, where the detail panel stands in its place.
 */
import { CRAFT_ROLE_KINDS, type EntityId } from '@tm8/contract';
import { EntityTabBody, getKindAdapter, type EntityTabRecord } from '../tab-workspace/embed';
import { CraftDetailPanel, type CraftDetailPanelProps } from './CraftDetailPanel';
import { ProductOverview } from './ProductOverview';
import type { CraftHandle } from './useCraft';

export interface CraftOverviewProps {
  /** The craft's record in the screen's private runtime; null without a Workspace host. */
  tab: EntityTabRecord | null;
  /** The craft, live. */
  handle: CraftHandle;
  viewerId?: string | undefined;
  /** What the detail panel needs besides the pages. */
  panel: Omit<CraftDetailPanelProps, 'pages'>;
  onOpenEntity(id: EntityId): void;
  onClose(): void;
}

export function CraftOverview({ tab, handle, viewerId, panel, onOpenEntity, onClose }: CraftOverviewProps) {
  const section = tab?.ui.subview ?? 'entity';
  const { craft, pages } = handle;
  const view =
    craft?.product ? (
      <ProductOverview
        craftId={craft.id}
        product={craft.product}
        pages={pages}
        viewerId={viewerId}
        drafts={handle.drafts}
        onAnswer={handle.answer}
        onGiveRole={handle.giveRole}
        candidates={(text) => panel.source.candidates(text, CRAFT_ROLE_KINDS)}
        onOpenPage={panel.onOpenPage}
        onAsk={panel.onAsk}
      />
    ) : pages.length === 0 ? (
      <p className="crf-empty" data-testid="dsn-no-pages">
        No pages yet. Ask the chat to start one, or add one from Pages ▾.
      </p>
    ) : (
      <CraftDetailPanel {...panel} pages={pages} />
    );
  if (!tab) return <div className="dsn-entity" data-testid="dsn-overview">{view}</div>;
  return (
    <div className="dsn-entity" data-testid="dsn-overview">
      {section === 'entity' ? view : null}
      <div className="dsn-entity tws-entity-main tws-entity-host" hidden={section === 'entity'} data-testid="dsn-overview-entity">
        <EntityTabBody
          tab={tab}
          adapter={getKindAdapter(tab.kind)}
          onOpenEntity={(id) => onOpenEntity(id as EntityId)}
          onClose={onClose}
        />
      </div>
    </div>
  );
}
