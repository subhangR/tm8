/**
 * The AUX PANEL — one entity, opened BESIDE the thing that referenced it.
 *
 * This is the mount `EntityView`'s third column has always used, lifted out of
 * that screen so a second host can render the same panel without re-deriving
 * eleven props from memory. It is a MOUNT, not a layout: the aside, its header
 * and its close affordance stay with the host, because the chrome differs per
 * screen while the panel inside it must not.
 *
 * WHY A HOST BUNDLE RATHER THAN HOOKS IN HERE. Every port below
 * (`primaries`, `membership`, `launchPort`, `rowLifecycle`, `attachments`,
 * `controls`) is already built ONCE per screen and shared with that screen's
 * other panel mounts. Calling the hooks inside this component would give the
 * aux column a SECOND executor — a second in-flight set, a second attachment
 * port, a second launch source read — and two executors that disagree about
 * what a write means is the exact failure `controlHost`'s docblock in
 * `EntityView` exists to prevent. So the host hands its own ports down.
 *
 * `onOpenEntity` REPLACES the subject; it never opens a fourth column. That is
 * EntityView's ruling and it travels with the mount: drilling from an aux panel
 * is reading sideways, not growing the screen. The same callback drives the
 * task-git and graph surfaces, so every route out of this panel lands in the
 * same place.
 */
import { projectRecordPort } from '../projects/project-record';
import { useMemo, useState } from 'react';
import type { EntityId } from '@tm8/contract';
import { EntityDetailPanel, type ControlHost, type DetailReasons, type EntityDetailPanelProps as DetailPanelProps } from '../panels';
import type { PanelHost } from '../panels/detail/chrome';
import type { ContentSurface } from '../routes';
import { channelFeedPortFromGateData } from './channel-feed-port';
import { conversationSurfaceFor } from './conversationSurface';
import type { ActionContext, ActionRef } from '../domain/types';
import type { AttachmentsPort } from '../files/port';
import type { GateData } from './useGateData';
import type { LaunchPort } from './useLaunchPort';
import type { MembershipSurface } from './membershipSurface';
import { composePanelActions, panelSessionControlsFor, type PanelPrimaries } from './usePanelPrimaries';
import type { ChatAbout } from './useChatAbout';
import { useChatCounts } from '../entity-chat';
import type { RowLifecycle } from './useRowLifecycle';
import { mergePrPortFor } from './mergePrPort';
import { debugSurfaceFor } from './debugSurface';
import { watchLiveFor } from './watchLive';
import { sessionStatsSurfaceFor } from './sessionStatsSurface';
import { sessionContextSurfaceFor } from './sessionContextSurface';
import { gitSurfaceFor } from './gitSurface';
import { changesSurfaceFor } from './changesSurface';
import { taskGitSectionFor } from './taskGitSection';
import { taskAccessSectionFor } from './taskAccessSection';
import { graphSurfaceFor } from './graphSurface';
import { storySurfaceFor } from './storySurface';
import { launchContextSurfaceFor } from './launchContextSurface';
import { crossSpaceRefsSurfaceFor } from './crossSpaceRefsSurface';

/**
 * The ports a host must already own to mount this panel. Every member is
 * something the screen built for its OTHER panels too — nothing here exists
 * only for the aux column.
 */
export interface AuxPanelHost {
  data: GateData & { pull?: (id: string) => void };
  reasons: DetailReasons;
  ctx: ActionContext;
  controls: ControlHost;
  primaries: PanelPrimaries;
  membership: MembershipSurface;
  launchPort: LaunchPort;
  rowLifecycle: RowLifecycle;
  attachments: AttachmentsPort | undefined;
  serverBaseUrl?: string | undefined;
  viewerMemberId?: string | null | undefined;
  /**
   * The header's Chat verb (entity chat design 01a0da4e §3.2) — the SAME
   * dispatcher the host's rows use. Optional: a host without one keeps the
   * button's honest not-wired refusal.
   */
  chatAbout?: Pick<ChatAbout, 'forEntity' | 'wiredActions'> | undefined;
  /** Opens a new chat, where this host can (`ConversationSurfaceHost.onNewChat`). */
  onNewChat?: (() => void) | undefined;
}

export interface AuxEntityPanelProps {
  host: AuxPanelHost;
  /** The entity this column is showing. */
  entityId: EntityId;
  /** Drilling sideways: REPLACE this column's subject. */
  onOpenEntity(id: EntityId): void;
  /** Dismiss the column entirely. The host owns whatever state that clears. */
  onClose(): void;
  /** Placement (chrome and width only). Default `stack`; the full view passes `z4`. */
  panelHost?: PanelHost;
  /** ⤢ — the full view passes its exit, so the same control leaves it. */
  onPromote?: () => void;
  /**
   * The story page's beside port (PR 1004): a press on any entity in the story
   * opens it in the host's beside slot rather than replacing this column's
   * subject, and `selectedId` is what is open there. Absent ⇒ drilling
   * replaces the subject, as before.
   */
  story?: { open: (id: EntityId) => void; selectedId: string | null; layout?: 'panel' | 'full' };
  /**
   * A further header dispatcher composed after the host's primaries and chat —
   * the full view passes the edit/add-child verbs (`useEntityVerbs`) here, so
   * its Edit is live exactly as the kind screen's centre panel's is. Absent ⇒
   * the aux column's reading-surface header, as before.
   */
  extraActions?: { onAction: ((ref: ActionRef) => void) | undefined; wiredActions: readonly ActionRef[] };
  /**
   * A host's opt-ins (controlled section, embedded chrome, no Connectors).
   * Absent ⇒ every existing mount, unchanged.
   */
  panelProps?: Pick<DetailPanelProps, 'activeTab' | 'onTabChange' | 'embeddedChrome' | 'omitConnectors'>;
}

export function AuxEntityPanel({ host, entityId, onOpenEntity, onClose, panelHost = 'stack', onPromote, story, extraActions, panelProps }: AuxEntityPanelProps) {
  const { data, attachments } = host;
  const detail = data.detailOf(entityId) ?? null;
  /* The feed port is a STATELESS adapter over the same GateData the host
     already handed down — not a second executor; the stateful feed lives in
     the surface, keyed on this identity, exactly as at the other mounts. */
  const channelFeedPort = useMemo(
    () => channelFeedPortFromGateData(data, host.viewerMemberId),
    [data, host.viewerMemberId],
  );
  /* Terminal⇄chat request per subject, so the chat surface's "switch to
     terminal" is a real handler at this mount too. */
  const [contentSurfaces, setContentSurfaces] = useState<Record<string, ContentSurface | null>>({});
  const panelActions = composePanelActions([
    { onAction: host.primaries.forEntity(entityId), wiredActions: host.primaries.wiredActions },
    ...(host.chatAbout
      ? [{ onAction: host.chatAbout.forEntity(entityId), wiredActions: host.chatAbout.wiredActions }]
      : []),
    ...(extraActions ? [extraActions] : []),
  ]);
  const chatCounts = useChatCounts(host.chatAbout ? data.seam : null, entityId);
  return (
    <EntityDetailPanel
      detail={detail}
      serverBaseUrl={host.serverBaseUrl}
      loading={!detail}
      host={panelHost}
      {...(onPromote ? { onPromote } : {})}
      reasons={host.reasons}
      ctx={{ ...host.ctx, entityId }}
      controls={host.controls}
      onAction={panelActions.onAction}
      wiredActions={panelActions.wiredActions}
      /* Resume, its guard, Mark lost and the outcome verbs on the session canvas. */
      {...panelSessionControlsFor(host.primaries, entityId)}
      primaryCounts={chatCounts}
      membershipAuthoring={host.membership.authoringFor(detail)}
      launch={host.launchPort}
      mergePr={mergePrPortFor(data.seam)}
      onRestore={() => host.rowLifecycle.archive('restore', entityId)}
      pinned={false}
      pinRefusal="Pinning lives in the Workspace"
      liveness={data.livenessOf(entityId)}
      debugSurface={debugSurfaceFor(data.seam, entityId, data.livenessOf)}
      onWatchLive={watchLiveFor(data.seam, data.reconcileCommand, onOpenEntity)}
      sessionStatsSurface={sessionStatsSurfaceFor(data.seam, entityId)}
      sessionContextSurface={sessionContextSurfaceFor(data.seam, entityId, data.livenessOf)}
      gitSurface={gitSurfaceFor(data.seam, entityId, data.livenessOf)}
      changesSurface={changesSurfaceFor(data.seam, entityId, data.livenessOf)}
      taskGitSection={taskGitSectionFor(data.seam, detail, (id) => onOpenEntity(id as EntityId))}
      taskAccessSection={taskAccessSectionFor(data.seam, detail, (id) => onOpenEntity(id as EntityId))}
      graphSurface={graphSurfaceFor(data.seam, entityId, data.livenessOf, (id) =>
        onOpenEntity(id as EntityId),
      )}
      crossSpaceRefsSurface={crossSpaceRefsSurfaceFor(data.seam, entityId)}
      launchContextSurface={launchContextSurfaceFor(data.seam, entityId, (id) => onOpenEntity(id as EntityId))}
      storySurface={storySurfaceFor(
        data.seam,
        entityId,
        (id) => (story ? story.open(id as EntityId) : onOpenEntity(id as EntityId)),
        data.launch.teammates,
        story ? { selectedId: story.selectedId, ...(story.layout ? { layout: story.layout } : {}) } : {},
      )}
      livenessOf={data.livenessOf}
      attachments={attachments}
      onAttachmentUploaded={() => data.refetchDetail(entityId)}
      viewerMemberId={host.viewerMemberId}
      contentSurface={contentSurfaces[entityId] ?? null}
      onContentSurfaceChange={(surface) => {
        setContentSurfaces((current) => ({ ...current, [entityId]: surface }));
      }}
      conversationSurface={conversationSurfaceFor(detail, entityId, {
        seam: data.seam,
        spaceId: data.spaceId,
        connection: data.connection,
        livenessOf: data.livenessOf,
        channelFeedPort,
        viewerMemberId: host.viewerMemberId,
        nodeKey: data.nodeKey,
        skillOptions: data.skillOptions,
        viewerName: data.viewerActor?.displayName,
        onOpenEntity: (id) => onOpenEntity(id),
        onNewChat: host.onNewChat,
        onSwitchToTerminal: () => {
          setContentSurfaces((current) => ({ ...current, [entityId]: 'terminal' }));
        },
      })}
      discussionSurface={conversationSurfaceFor(detail, entityId, {
        seam: data.seam,
        spaceId: data.spaceId,
        connection: data.connection,
        livenessOf: data.livenessOf,
        channelFeedPort,
        viewerMemberId: host.viewerMemberId,
        nodeKey: data.nodeKey,
        skillOptions: data.skillOptions,
        onOpenEntity: (id) => onOpenEntity(id),
        onSwitchToTerminal: () => {
          setContentSurfaces((current) => ({ ...current, [entityId]: 'terminal' }));
        },
      }, 'discussion')}
      messages={data.messagesOf(entityId)}
      connections={data.connectionsOf(entityId)}
      linkedPullRequests={data.linkedPullRequestsOf?.(entityId) ?? []}
      linkedPullRequestsOf={data.linkedPullRequestsOf}
      projectRecords={projectRecordPort(data.seam, data.spaceId)}
      commands={data.seam.commands}
      onSaved={data.reconcileCommand}
      onOpenEntity={(id) => onOpenEntity(id as EntityId)}
      onClose={onClose}
      {...panelProps}
    />
  );
}
