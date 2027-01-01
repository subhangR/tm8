/**
 * THE HOSTED ENTITY COLUMN — `AuxEntityPanel` plus the six hooks that feed it,
 * behind one component a screen can mount with a single prop bundle.
 *
 * WHAT THIS IS AND IS NOT. It is NOT a panel: `views/auxPanel.tsx` is still the
 * app's one detail mount, and its docblock's ruling holds here unchanged — this
 * is a MOUNT, not a layout. The aside, its header and its close affordance stay
 * with the host, and `onOpenEntity` REPLACES the column's subject rather than
 * opening a second one.
 *
 * WHY IT IS ITS OWN COMPONENT rather than a branch inside each host. The bundle
 * is built from six hooks (`useLaunchPort`, `usePanelPrimaries`,
 * `useRowLifecycle`, `useMembershipSurface`, `attachmentsFor`, plus the control
 * host) and every one of them needs `GateData`. Screens mount without
 * `GateData` in the vitest suite and in the pixel harnesses, and hooks cannot
 * be called conditionally — so the bundle lives behind a component that only
 * mounts when the shell has actually supplied the data. Absent the bundle a
 * host renders no column at all, which is the honest state rather than an
 * empty aside.
 *
 * IT ARRIVED AS `craft/CraftEntityColumn` (Craft P1) and moved here when Help
 * needed the identical mount. Two copies of this file would have been the
 * second dialect of a surface whose whole point is that there is one.
 */
import { useCallback, useMemo } from 'react';
import type { EntityId, ExecutionSpawnInput } from '@tm8/contract';
import type { ControlHost, DetailReasons, PanelTab } from '../panels';
import type { EmbeddedChrome } from '../panels/EntityDetailPanel';
import { attachmentsFor } from '../files/port';
import { AuxEntityPanel, type AuxPanelHost } from './auxPanel';
import { EntityPageAge } from './PageAge';
import { useDetailAvailability, type Availability } from './useDetailAvailability';
import { useLaunchPort } from './useLaunchPort';
import { useMembershipSurface } from './membershipSurface';
import { usePanelPrimaries } from './usePanelPrimaries';
import { useRowLifecycle } from './useRowLifecycle';
import type { GateData } from './useGateData';

/**
 * The shell bundle a hosted column needs — the same four values every
 * three-region screen takes (`HomeViewProps`, `ChannelViewProps`).
 *
 * OPTIONAL AS A GROUP wherever a host declares it, and that is the point: a
 * screen that demanded `GateData` to render its other regions could not be
 * mounted by the fixture suites at all.
 */
export interface HostedColumnBundle {
  data: GateData & { pull?: (id: string) => void };
  reasons: DetailReasons;
  serverBaseUrl?: string | undefined;
  viewerMemberId?: string | null | undefined;
  onNotice?: ((text: string) => void) | undefined;
}

export interface HostedEntityColumnProps extends HostedColumnBundle {
  entityId: EntityId;
  /** Drilling from inside the panel REPLACES the subject (the auxPanel law). */
  onOpenEntity(id: EntityId): void;
  onClose(): void;
  /** The host shows the page only to be read (`EntityDetailPanel`). */
  omitConnectors?: boolean | undefined;
  /** The host draws the panel's title and controls in a row of its own (`EntityDetailPanel`). */
  embeddedChrome?: EmbeddedChrome | null | undefined;
  /** Run starts a session from here. Absent ⇒ its form says that this surface does not launch, as before. */
  launches?: boolean | undefined;
  /** The host chooses the section (the page, its links or its messages). Absent ⇒ the panel does, with its tabs. */
  section?: { active: PanelTab; onChange(next: PanelTab): void } | undefined;
}

/** What stands in the place of a page that is not there to be read; null while it is, or while it may still come. */
function whyUnread(availability: Availability): { why: string; again: boolean } | null {
  switch (availability.state) {
    case 'failed': return { why: 'This page could not be read.', again: true };
    case 'not_found': return { why: 'This page was deleted.', again: false };
    case 'forbidden': return { why: 'You do not have access to this page.', again: false };
    case 'loading': return availability.slow ? { why: 'Still loading this page…', again: true } : null;
    case 'ready': return null;
  }
}

export function HostedEntityColumn({
  data,
  reasons,
  serverBaseUrl,
  viewerMemberId,
  onNotice,
  entityId,
  onOpenEntity,
  onClose,
  omitConnectors,
  embeddedChrome,
  section,
  launches,
}: HostedEntityColumnProps) {
  const notify = (text: string) => onNotice?.(text);

  const { spawn } = data;
  const onSpawn = useCallback(async (input: ExecutionSpawnInput) => { await spawn(input); }, [spawn]);
  const launchPort = useLaunchPort(data, launches ? { onSpawn } : {});
  const primaries = usePanelPrimaries({
    seam: data.seam,
    reconcileCommand: data.reconcileCommand,
    onError: (error: unknown) => notify(error instanceof Error ? error.message : 'That action failed.'),
     /* The version the viewer is LOOKING AT — see `versionOf` on the hook. */
    versionOf: (id) => data.detailOf(id)?.version,
    /* Spec D1 §5.4/§5.5: opts in to the outcome dialogs, rendered below. */
    stateOf: (id) => data.detailOf(id)?.state,
  });
  const rowLifecycle = useRowLifecycle({
    data,
    viewerMemberId,
    onNotice: (notice) => notify(notice.body),
  });
  const membership = useMembershipSurface({
    spaceId: data.spaceId,
    seam: data.seam,
    refetchDetail: (id) => data.refetchDetail(id),
    onNotice: (notice) => notify(notice.body),
  });
  const attachments = useMemo(
    () => attachmentsFor(data.seam, data.spaceId),
    [data.seam, data.spaceId],
  );

  const ctx = useMemo(() => ({ spaceId: data.spaceId }), [data.spaceId]);
  const focusDetail = data.detailOf(entityId);
  const controls = useMemo<ControlHost>(
    () => ({
      kind: focusDetail?.kind ?? '',
      ctx,
      livenessOf: data.livenessOf,
      capabilitiesOf: (id) => data.detailOf(id)?.capabilities,
      onNeedDetail: (id: string) => data.pull?.(id),
      onAction: (ref, id) => primaries.forEntity(id)?.(ref),
      onSetState: rowLifecycle.setState,
      onArchive: rowLifecycle.archive,
      onSetValue: rowLifecycle.setValue,
      onAssign: rowLifecycle.assign,
      assignableActors: rowLifecycle.assignable,
      onMembership: rowLifecycle.membership,
      membershipSets: rowLifecycle.membershipSets,
      connectionsOf: data.connectionsOf,
    }),
    [focusDetail?.kind, ctx, data, primaries, rowLifecycle],
  );

  /* The panel reads `detailOf`; asking for it, and saying when it does not come, is the host's job. */
  const { availability, retry } = useDetailAvailability(data, entityId);
  const unread = whyUnread(availability);
  if (unread) {
    return (
      <div className="pn-state" role="alert" data-testid="hosted-unread">
        <span className="pn-state__title">{unread.why}</span>
        {unread.again ? <button type="button" className="pn-btn" onClick={retry}>Retry</button> : null}
      </div>
    );
  }

  const host: AuxPanelHost = {
    data,
    reasons,
    ctx,
    controls,
    primaries,
    membership,
    launchPort,
    rowLifecycle,
    attachments,
    serverBaseUrl,
    viewerMemberId,
  };

  return (
    <>
      {/* Spec D1 §5.4/§5.5 — the session outcome dialogs (fixed-position). */}
      {primaries.dialog}
      <EntityPageAge key={entityId} data={data} id={entityId} />
      <AuxEntityPanel host={host} entityId={entityId} onOpenEntity={onOpenEntity} onClose={onClose} panelProps={{ omitConnectors, ...(embeddedChrome ? { embeddedChrome } : {}), ...(section ? { activeTab: section.active, onTabChange: section.onChange } : {}) }} />
    </>
  );
}
