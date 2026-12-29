import { lazy, Suspense, useMemo, useSyncExternalStore } from 'react';
import type { EntityId, SpaceId } from '@tm8/contract';
import type { Seam } from '../data/seam';
import {
  modelCatalog,
  modelCatalogVersion,
  subscribeModelCatalog,
} from '../domain/model-catalog';
import { attachmentsPortFromSeam } from '../files/port';
import type { TriggerOption } from '../rich-input';
import type { ConnectionsReader } from '../session-graph/load';
import { SAMPLE_THREADS, createChatHomePortFromSeam, type ChatHomeL2Bridge } from './real-port';
import { sampleCreatedHere } from './sample-chats';
import { useLivenessOf } from './use-liveness-of';
import {
  chatEntityRefFrom,
  readFleetEntity,
  type FleetEntityReader,
} from './fleet/use-fleet-entities';
import type { ChatEntityResolver } from './EntityChip';
import type { ChatHomeScreenProps } from './ChatHomeScreen';
import { createdHereReaderFromSeam } from './created-here/reader';
import type { ChatJevPort } from './new-chat-jev';
import { useChatDefaults } from '../chat-defaults';
import { useMobileSurface } from '../mobile';
import { CHAT_WORDS } from './words';

/**
 * Ask Jev's reads for the new-chat composer, over the seam: `launch.suggest`,
 * the space's home anchor (its default channel) and whether the viewer can run
 * Codex — their own OpenAI login or a space OpenAI credential ready for them.
 * Null when the seam has no Jev port: the composer then does not offer it.
 */
export function chatJevPortFromSeam(seam: Seam): ChatJevPort | undefined {
  const jev = seam.commands.jev;
  if (!jev) return undefined;
  return {
    jev,
    async homeAnchor(spaceId) {
      return (await seam.spaceSettings(spaceId as SpaceId)).defaultChannelId;
    },
    async codexAvailable(spaceId) {
      const [mine, space] = await Promise.allSettled([
        seam.credentials.status(),
        seam.credentials.space.readiness(spaceId as SpaceId),
      ]);
      const own = mine.status === 'fulfilled'
        && mine.value.providers.some((row) => row.provider === 'openai' && row.connected);
      const shared = space.status === 'fulfilled' && space.value.canLaunch.providers.openai?.ready === true;
      return own || shared;
    },
  };
}

const SplitChatHomeScreen = lazy(async () => {
  const module = await import('./ChatHomeScreen');
  return { default: module.ChatHomeScreen };
});

export interface ChatHomeSurfaceProps {
  seam: Seam;
  spaceId: SpaceId | string;
  nodeKey: string;
  /** 176: the entity a new chat here is about, written as an `about` edge. */
  aboutId?: EntityId;
  /** Pass-through to the screen (Craft P1): pins new threads to one mode. */
  pinnedMode?: ChatHomeScreenProps['pinnedMode'];
  /** Pass-through: a host seeding the composer draft (Craft's "Ask about this"). */
  composerSeed?: ChatHomeScreenProps['composerSeed'];
  /** Pass-through: the entity chat's new-chat settings (§3.4). */
  newChatSeed?: ChatHomeScreenProps['newChatSeed'];
  /** Pass-through: a host keeping the composer drafts (Workspace's per-tab chat). */
  composerDrafts?: ChatHomeScreenProps['composerDrafts'];
  /** Pass-through: the host's own new-conversation intro. */
  newThreadIntro?: ChatHomeScreenProps['newThreadIntro'];
  /** Pass-through: a host's note under a tool call. */
  toolNote?: ChatHomeScreenProps['toolNote'];
  bridge?: ChatHomeL2Bridge;
  /** The shell's entity-open verb: opens the right-side detail panel. */
  onOpenEntity?: (id: EntityId) => void;
  /**
   * Skills the composer's `/` can reference (R1). Passed down from the gate,
   * which reads them once per space rather than once per surface. Absent ⇒
   * `/` types plain text.
   */
  skillOptions?: readonly TriggerOption[];
  /** Root column + region-B extras (tasks 01a006f8/01a00932) — all pass
   *  through to the screen verbatim. */
  root?: ChatHomeScreenProps['root'];
  onRoot?: ChatHomeScreenProps['onRoot'];
  kindCell?: ChatHomeScreenProps['kindCell'];
  rootKindOptions?: ChatHomeScreenProps['rootKindOptions'];
  selectedEntityId?: ChatHomeScreenProps['selectedEntityId'];
  onSelectEntity?: ChatHomeScreenProps['onSelectEntity'];
  onShowChat?: ChatHomeScreenProps['onShowChat'];
  onNewEntity?: ChatHomeScreenProps['onNewEntity'];
  newEntityUnavailable?: ChatHomeScreenProps['newEntityUnavailable'];
  onCreateKind?: ChatHomeScreenProps['onCreateKind'];
  createKindUnavailable?: ChatHomeScreenProps['createKindUnavailable'];
  routeThreadId?: ChatHomeScreenProps['routeThreadId'];
  onThreadSelected?: ChatHomeScreenProps['onThreadSelected'];
  onNewChat?: ChatHomeScreenProps['onNewChat'];
  /** Craft's solo conversation + the two publishes a hosted picker needs. */
  soloConversation?: ChatHomeScreenProps['soloConversation'];
  composerLayout?: ChatHomeScreenProps['composerLayout'];
  coldStart?: ChatHomeScreenProps['coldStart'];
  onThreadsChange?: ChatHomeScreenProps['onThreadsChange'];
  onSelectionChange?: ChatHomeScreenProps['onSelectionChange'];
  stage?: ChatHomeScreenProps['stage'];
  onStageChange?: ChatHomeScreenProps['onStageChange'];
  onOpenTranscript?: ChatHomeScreenProps['onOpenTranscript'];
  renderRootList?: ChatHomeScreenProps['renderRootList'];
  newChatRequest?: ChatHomeScreenProps['newChatRequest'];
  centerOverride?: ChatHomeScreenProps['centerOverride'];
  slots?: ChatHomeScreenProps['slots'];
  viewerName?: ChatHomeScreenProps['viewerName'];
  viewerAvatar?: ChatHomeScreenProps['viewerAvatar'];
  viewerId?: ChatHomeScreenProps['viewerId'];
  /** Pass-through: only the box of a new chat (`NewChatBox`). */
  onlyBox?: ChatHomeScreenProps['onlyBox'];
}

/** Production route boundary: Chat and its markdown renderer stay out of non-Home chunks. */
export function ChatHomeSurface({ seam, nodeKey, bridge, onOpenEntity, ...screen }: ChatHomeSurfaceProps) {
  useSyncExternalStore(subscribeModelCatalog, modelCatalogVersion, modelCatalogVersion);
  const port = useMemo(() => createChatHomePortFromSeam(seam, bridge), [bridge, seam]);
  /**
   * The SAME upload lifecycle every attachment strip in the app uses, bound
   * to this space. The anchor is supplied per call by the screen, which is
   * the only place that knows whether this is bare Home (the seeded default
   * channel) or a contextual chat on some other entity.
   */
  // The anchor is OPTIONAL now (176): a new chat has no entity to hang staged
  // files off, and an anchor-less upload lands in the space library until
  // `chat.start` attaches it to the opening message.
  const attach = useMemo(
    () => attachmentsPortFromSeam(seam, screen.spaceId).startUpload,
    [seam, screen.spaceId],
  );
  /**
   * ONE READ PER ENTITY, SHARED BY EVERY CONSUMER IN THE COCKPIT.
   *
   * The chips want `{id, kind, title}`; the fleet's rows and the graph's late
   * titles want the whole detail. Rather than two caches over the same seam
   * op, both are built from `readFleetEntity` — the chip resolver is now a
   * PROJECTION of the fleet's cached read. A thread that names an entity reads
   * it once whether the viewer opens the chips, the fleet or the graph.
   */
  const readEntity = useMemo<FleetEntityReader>(() => (id) => seam.entity(id), [seam]);
  const resolveEntity = useMemo<ChatEntityResolver>(
    () => async (id) => chatEntityRefFrom(await readFleetEntity(id, readEntity)),
    [readEntity],
  );
  /** The seam's verdict, the ONLY authority on live (R-UI-5) — re-minted when
   *  a liveness snapshot can change it for this space, so the ledger's
   *  `N live` follows it without re-running on every scheduled read. */
  const livenessOf = useLivenessOf(seam.liveness, screen.spaceId);
  /** The entity graph's induced-relations read — `entities.connections`, the
   *  same seam op the Connections tab and the session graph use. */
  const connections = useMemo<ConnectionsReader>(
    () => (id, opts) => seam.connections(id, opts),
    [seam],
  );
  /** The created-here strip's reads and session verbs, over the same seam. */
  const createdHere = useMemo(() => {
    const reader = createdHereReaderFromSeam(seam);
    return 'fixtureControls' in seam ? sampleCreatedHere(reader, SAMPLE_THREADS) : reader;
  }, [seam]);
  const jev = useMemo(() => chatJevPortFromSeam(seam), [seam]);
  /** The model a space set for the chats about one type: a row of the short list. */
  const { defaults } = useChatDefaults(seam, screen.spaceId);
  const models = modelCatalog(nodeKey).map((model) => ({
    model: model.model,
    label: model.label,
    provider: model.provider,
    agentTool: model.agentTool,
    ...(model.note ? { note: model.note } : {}),
    ...(model.efforts ? { efforts: model.efforts } : {}),
  }));

  const props: ChatHomeScreenProps = {
    ...screen,
    port,
    models,
    resolveEntity,
    readEntity,
    livenessOf,
    connections,
    createdHere,
    onOpenEntity,
    attach,
    assetHref: seam.files.downloadHref,
    ...(defaults ? { chatDefaults: defaults } : {}),
    ...(jev ? { jev } : {}),
  };
  return (
    <Suspense fallback={screen.onlyBox ? <BoxToCome /> : <div className="tch-load" role="status">{CHAT_WORDS.openingChat}</div>}>
      <SplitChatHomeScreen {...props} />
    </Suspense>
  );
}

/** Holds the box's place while its code arrives, so that nothing under it jumps. */
function BoxToCome() {
  const { oneSurface: phone } = useMobileSurface();
  return <div role="status" aria-label={CHAT_WORDS.opening} style={{ height: phone ? 120 : 110 }} />;
}
