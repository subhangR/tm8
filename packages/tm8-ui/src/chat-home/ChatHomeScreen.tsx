import { McpPicker, usePickerGate } from '../mcp/McpPicker';
import {
  ChatConnectorsSheet,
  ConnectorsChip,
  useChatConnectors,
  useConnectorsOn,
} from './composer/ChatConnectors';
import { EntityAttentionChip } from '../attention';
import { subscribeAtPaint } from './frame-delivery';
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type UIEvent } from 'react';
import { chatCredentialProviderForModel, shortIntentTitle } from '@tm8/contract';
import type { ChatCredentialSelection, ChatMode, EntityId, LaunchModelEffort, SessionTranscriptContext, SpaceId } from '@tm8/contract';
import { useMobileSurface } from '../mobile';
import { CHATS_ROOT, KindIcon, getKind, homeQuickBirthKinds, type HomeRoot } from '../domain';
import { typeWords } from '../domain/words';
import { composerPicksScope, lastComposerPicks, rememberChatStart, rememberComposerPick, type ComposerPick } from '../chat-defaults/lastUsed';
import { modelName, shortModelList, usedLast } from '../domain/model-catalog';
import { accountNameOf } from '../domain/session-outcome';
import { Notice, RibbonMark, Timestamp, useNow } from '../kit';
import { ListRootHeader, quickBirthLabel, rootBirthAction, type ListRootOption } from '../panels/ListRootHeader';
import { EntityHelpOverlay } from '../entity-help/EntityHelpOverlay';
import type { FileUploadTask } from '../files/upload';
import {
  AttachmentChips,
  ComposerCard,
  TriggerPopover,
  useRichInput,
  type TriggerOption,
} from '../rich-input';
import type { ConnectionsReader } from '../session-graph/load';
import type { CockpitStage } from '../routes/types';
import {
  CLAIMED_TURN_BODY,
  appendOptimisticTurn,
  dropTurn,
  maxPartSeq,
  mergeChatTurnFrame,
  replayChatTurnFrames,
  optimisticTurnId,
  projectTurnParts,
  prependOlderTurns,
  reconcileDetails,
  settleOptimisticTurn,
} from './turn-model';
import { clockFromRead, inFlightAgentTurn, startTurnClock, useTurnInProgress, type TurnClock } from './turn-in-progress';
import { defaultChatTeammateId } from './default-teammate';
import { CockpitGraphStage } from './fleet/CockpitGraphStage';
import { FleetPane } from './fleet/FleetPane';
import type { FleetEntityReader } from './fleet/use-fleet-entities';
import type { FleetRowInput } from './fleet/fleet-rows';
import { BridgedFromChip } from '../bridges/bridge-marks';
import { EntityChip, type ChatEntityResolver } from './EntityChip';
import { ChatCredentialPicker } from './ChatCredentialPicker';
import { ChatContextNumber, staleReason } from './ChatContextNumber';
import { publishChatContext } from './chatContextFeed';
import { NEW_CHAT_KEY, readModeOverrides, readTeam, writeModeOverrides, writeTeam } from '../chat-defaults/composerPicks';
import {
  AddToTurnMenu,
  type AttachedItem,
  ComposerIcon,
  ComposerSettings,
  CrewPanel,
  HelperPicker,
  helperWords,
  ModelEffortPicker,
  ProjectChip,
  ThreadSettingsFields,
  coordinatorModelChoices,
  roleOfMode,
  roleSpec,
  teamPayload,
  workerModelChoices,
  type ComposerRole,
  type ComposerTeam,
  crewBrief,
  knownMaker,
  modeFromSlash,
  modeSpec,
  nearestEffort,
  projectBindingFromChoice,
  rungFromPermissionMode,
  SCRATCH_PROJECT_ID,
  teammateRoster,
  type CrewPolicy,
  type CrewSpec,
  type ModelChoice,
  type PermissionRung,
} from './composer';
import { EntityTray } from './EntityTray';
import { useNewChatJev, type ChatJevPort } from './new-chat-jev';
import { LedgerHostProvider } from './ledger-host';
import { StageExit } from './StageExit';
import { CreatedHereStrip } from './created-here/CreatedHereStrip';
import type { CreatedHereReader } from './created-here/reader';
import { TranscriptDock } from './LiveTurnStatus';
import { useTranscriptFollow } from './live-turn-status-follow';
import { foldChatLedger } from './ledger';
import { type TurnPartsProps } from './TurnParts';
import { ChatTurn } from './ChatTurn';
import { composeThreadColumn } from './thread-column';
import type {
  ChatHomePort,
  ChatModelOption,
  ChatProjectOption,
  ChatTeammateOption,
  ChatThreadDetail,
  ChatThreadSummary,
  ChatTurnFrame,
  NewChatSeed,
} from './types';
import { accountAnswer, detailsOf, doorWord, lockWords, sendAnswer, stopAnswer, whoseLogin, type ChatAnswer } from './answers';
import { ChatNotice, Details, type Doors } from './ChatNotice';
import { settingsHash } from './doors';
import {
  accountStop, answersByMessage, didSomething, endedBadly, leftUnanswered, readStopHandling, unansweredMessages,
  writeStopHandling, type StopHandling,
} from './stops';
import type { MakerLogins } from './maker-logins';
import { useChatChanges } from './useChatChanges';
import { References, withReferences, type MessageReference } from './references';
import { CHAT_WORDS, LOGIN_WORDS } from './words';
/* THE REFUSAL VOCABULARY'S STYLESHEET, IMPORTED WHERE ITS COMPONENTS ARE USED.
   This screen renders `DisabledIconControl` (the refused attach) but reached it
   by DEEP PATH — `../panels/honesty/DisabledWithReason` — which pulls the
   component and not `panels/index.ts`, the only module that imports
   `honesty.css`. So the markup arrived without its vocabulary.

   It matters most on the phone, and that is what makes it a defect rather than
   an untidiness: `honesty.css` is where the TAP-ONLY disclosure lives
   (`.mobile-frame .hon-disabled[data-reason-open='true'] > .hon-tip`, plus the
   rules that suppress `:hover` there because it STICKS after a tap on iOS).
   Without the file, `useReasonDisclosure`'s tap toggle sets a `data-` attribute
   nothing styles, and `.hon-tip` has no `visibility: hidden` to be revealed
   FROM — so the reason is either permanently on screen or permanently
   unreachable, and which one is not a question the component can answer.

   Following the idiom `files/index.ts`, `auth/index.ts` and
   `settings-space/index.ts` already state in their own words: import another
   lane's stylesheet, never edit it. CSS imports are idempotent, so this is safe
   wherever the file is already present. */
import '../panels/honesty/honesty.css';
import './chat-home.css';

/** The send refusal for a new chat in a space with no agent teammate. */
export const NO_TEAMMATE_REFUSAL = CHAT_WORDS.noTeammateYet;
/** How close to the top of the transcript a scroll reads the next older page. */
const OLDER_TURNS_TRIGGER_PX = 240;
/** Two taps as quick as this are one press. */
const DOUBLE_TAP_MS = 500;

/** Per-thread composer drafts kept by the host (`composerDrafts`). */
export interface ComposerDraftStore {
  /** The host holds the words itself and gives them back on the next render: this screen keeps no copy of them. */
  live?: boolean;
  read(threadKey: string): string | undefined;
  write(threadKey: string, value: string): void;
}

export interface ChatHomeScreenProps {
  port: ChatHomePort;
  spaceId: SpaceId | string;
  /**
   * The entity a NEW chat here is about (176). Craft passes the blueprint; bare
   * Home passes none.
   *
   * IT IS NOT AN ANCHOR ANY MORE, which is why it is not called one. A chat
   * used to have to be posted onto somebody else's row — the seeded default
   * channel for bare Home (GateApp substituted it because the space id is not
   * an entity and messages.post 404s on it), the blueprint for Craft. A chat
   * anchors its own transcript now, so the context entity is a RELATION the
   * server writes as an `about` edge, and a chat with no subject simply has
   * no edge instead of borrowing a channel's identity.
   */
  aboutId?: EntityId;
  /**
   * A host that IS a mode (Craft P1: the Craft studio pins 'craft') — new
   * threads start in it and the mode select is held, exactly as a configured
   * thread's pin holds it. Absent ⇒ the composer's own choice, default 'ask'.
   */
  pinnedMode?: ChatMode;
  /**
   * COMPOSER SEED — a host putting text into the draft (Craft's "Ask about
   * this" and its example prompts). Applied once per `nonce`: appended to the
   * CURRENT draft with one separating space, never replacing what the viewer
   * already typed, then the caret lands at the end. Absent ⇒ nothing happens;
   * no other host passes it.
   */
  composerSeed?: { text: string; nonce: number } | undefined;
  /**
   * NEW-CHAT SETTINGS SEED — the entity chat's settings card or its
   * skip-when-default rule (design 01a0da4e §3.4) choosing teammate, model,
   * mode and project before the first message. Read ONCE, as the new-thread
   * composer's starting chips; every chip stays editable. A teammate or model
   * this node does not list falls back to the composer's own default. Absent ⇒
   * the composer's own defaults, unchanged.
   */
  newChatSeed?: NewChatSeed | undefined;
  /**
   * COMPOSER DRAFT STORE — a host that unmounts this screen while the viewer
   * is mid-message (Workspace's per-tab chat, Spec A §10) keeps the per-thread
   * drafts outside it. `threadKey` is the screen's own draft key: the thread's
   * root id, or `'new-thread'`. Absent ⇒ session-local drafts, unchanged.
   */
  composerDrafts?: ComposerDraftStore | undefined;
  /**
   * What the NEW-CONVERSATION state says above the composer, when the host
   * knows better than the generic greeting (Craft explains what the craft
   * agent will do with the blueprint). Absent ⇒ the greeting, unchanged.
   */
  newThreadIntro?: ReactNode;
  /** A host's note under a tool call (see `TurnPartsProps.toolNote`). */
  toolNote?: TurnPartsProps['toolNote'];
  models: readonly ChatModelOption[];
  newMutationId?: (prefix: string) => string;
  /** Opens the entity detail panel for an entity a tool call referenced. */
  onOpenEntity?: ((id: EntityId) => void) | undefined;
  /** Lazily resolves title/kind for bare entity ids in tool payloads. */
  resolveEntity?: ChatEntityResolver | undefined;
  /**
   * The host's `entities.connections` reader, for the entity graph's induced
   * relations (never `graph.query` — see `session-graph/model.ts`). Absent ⇒
   * the graph draws every card labelled "edges not read" (R11), never a
   * fabricated line.
   */
  connections?: ConnectionsReader | undefined;
  /**
   * The created-here strip's reads (roots this chat made, their subtrees,
   * session verbs). Absent ⇒ no strip — the host has no seam to read with.
   */
  createdHere?: CreatedHereReader | undefined;
  /** Same authenticated file-byte seam used by the Files screen. */
  assetHref?: ((fileEntityId: EntityId) => string | null) | undefined;
  /**
   * Starts one upload for a staged chip.
   *
   * THE ANCHOR IS OPTIONAL, AND FOR A NEW CHAT THERE IS NONE (176). Uploads
   * start immediately — a writer who pastes an image must not watch nothing
   * happen until Send — and a new conversation has no entity to hang them off
   * yet. `FileUploadTaskOptions.anchorId` has been optional since the
   * files-explorer lane: an anchor-less upload lands in the space library
   * attached to nothing, and `chat.start` then carries its id in
   * `attachmentIds`, which is what writes the `attached_to` edge to the
   * opening message. That is strictly more honest than the old behaviour,
   * which attached every staged file to the seeded default channel because
   * the chat had no id of its own to offer.
   *
   * Absent ⇒ paste and drop stay inert and the attach control says why.
   */
  attach?: (file: File, anchorId?: EntityId) => FileUploadTask;
  /**
   * Skills `/` can REFERENCE (R1 — the agent reads the link and decides;
   * nothing is invoked). `undefined` ⇒ `/` types plain text.
   */
  skillOptions?: readonly TriggerOption[];
  /**
   * The active ROOT — which population the left column lists — when the HOST
   * owns it (D15: persisted per space; D11 flips it to the session kind from
   * outside this screen on spawn). `CHATS_ROOT` or a collection kind name
   * (task 01a00932 R3: the three-tab column generalized to every kind).
   * Absent ⇒ uncontrolled, defaulting to Chats — the standalone mounts.
   */
  root?: HomeRoot;
  onRoot?: ((root: HomeRoot) => void) | undefined;
  /**
   * What the KIND CELL of the root header names — the current kind root, or
   * (while Chats is the root) the kind the viewer would return to. The host
   * owns the memory; this screen only renders the cell.
   */
  kindCell?: ListRootOption;
  /**
   * The switcher's kind list, the icon rail FLATTENED (R4: rail ≡ switcher
   * by construction — both come from `homeRootKinds()`). Picking one
   * SWITCHES the root; it never creates (R5).
   */
  rootKindOptions?: readonly ListRootOption[];
  /**
   * The entity currently occupying region B, for the HONEST active-row
   * highlight (D9): a task/session row draws active only when it IS the
   * selection; while an entity is selected, no chat row is active.
   */
  selectedEntityId?: string | null;
  /** SELECTING (D7): puts a task/session row's entity in region B. Absent ⇒
   *  those rows render disabled-with-reason, never dead. */
  onSelectEntity?: ((id: string) => void) | undefined;
  /** The host clears region B back to the chat — a chat row click or ＋ New
   *  chat calls it, so the conversation pane (D8: mounted, hidden) returns. */
  onShowChat?: (() => void) | undefined;
  /** R5: the kind cell's `＋` — the host's `useNewTask` create-immediately
   *  flow for the CELL's kind (D2/D3 generalized). Absent ⇒ disabled with
   *  `newEntityUnavailable`'s reason, never hidden. */
  onNewEntity?: (() => void) | undefined;
  newEntityUnavailable?: { cause: string; remedy: string } | null;
  /** The kind menu's PER-ROW ＋ — the cell's verb, for any kind in the list.
   *  See `ListRootHeader.onCreateKind` for why an absent one hides the row
   *  controls rather than refusing fourteen times. */
  onCreateKind?: ((kind: string) => void) | undefined;
  createKindUnavailable?: ((kind: string) => { cause: string; remedy: string } | null) | undefined;
  /**
   * The host's own CONTENT for a KIND root — the workspace's
   * `EntityListPanel` with its full tree, tiles, lifecycle tabs and in-panel
   * search (user ruling 2026-08-16: exact same components). Non-null
   * replaces this screen's list AND its search box for that root (the panel
   * brings its own). A kind root with no hosted list states so honestly —
   * the tab-era built-in task/session rows are retired with the tabs.
   */
  renderRootList?: ((root: HomeRoot) => ReactNode) | undefined;
  /**
   * The host's "start a new chat" request counter — the icon rail's New-chat
   * button (task 01a0fb09). Each increment past the mount value runs the same
   * reset-and-focus the header's chat icon does.
   */
  newChatRequest?: number | undefined;
  /**
   * The conversation the ADDRESS names (`/home/chat/{id}`, task 01a00932
   * D1). Adopted when it differs from the current selection — back/forward
   * and shared links land on the right thread. `null` means the address is
   * bare; the screen keeps its own selection (the cold-start auto-open stays
   * viewer-local and writes no history).
   */
  routeThreadId?: EntityId | null;
  /**
   * USER thread selection, reported so the address can carry it: a row
   * click, ＋ New chat (null — back to the composer), and the send that
   * creates a root. The auto-open deliberately does NOT report — a default
   * is not a navigation.
   */
  onThreadSelected?: ((id: EntityId | null) => void) | undefined;
  /**
   * Opens a new chat in a place of its own, on a page that holds one chat and
   * nothing else: a tab. The way on from a chat whose model cannot be changed.
   */
  onNewChat?: (() => void) | undefined;
  /**
   * SOLO MODE (Craft): this screen renders the CONVERSATION ALONE, and the
   * host draws the thread column itself — Craft puts it in a picker on the
   * chat pane's own header, because a studio that is two panes cannot afford
   * a third for a list.
   *
   * Opt-in for one reason: Home's shape is asserted as "EXACTLY TWO PANES"
   * (`GateChatHome.test.tsx`), and the way to give Craft one column without
   * quietly giving Home one too is a prop no Home mount passes.
   *
   * Solo hands selection to the host outright. `routeThreadId` becomes
   * AUTHORITATIVE rather than advisory — including `null`, which means the
   * new-conversation composer (the host's ＋ New chat) rather than the
   * merely-bare address it means everywhere else. There is no second
   * selector left to disagree with it.
   */
  soloConversation?: boolean;
  /**
   * `'compact'` (Craft's 2nd panel on the pinned rail): the composer is at
   * most two rows — the field with Send, then ＋, the role and the model. The
   * Coordinator's team moves behind ＋. Absent ⇒ the one full toolbar row.
   */
  composerLayout?: 'compact' | undefined;
  /**
   * WHAT A COLD START OPENS. `'latest'` (the default, ruled 2026-08-15) opens
   * the space's most recent conversation so the pane is never empty.
   * `'composer'` opens the new-conversation composer instead, and is what the
   * entity chat slot asks for when its thread is `new`: that host has ALREADY
   * decided no existing chat is wanted, and auto-opening the space's latest
   * chat — about some other entity entirely — would contradict the address.
   */
  coldStart?: 'latest' | 'composer';
  /**
   * The loaded thread list, published up for a host that draws its own
   * selector. ONE read stays behind it: a host that re-listed for its picker
   * would have a second list free to disagree with this one about what
   * exists, and they would disagree exactly when it matters — right after a
   * send creates a root.
   */
  onThreadsChange?: ((threads: readonly ChatThreadSummary[]) => void) | undefined;
  /**
   * The RESOLVED selection, every time it changes — including the cold-start
   * auto-open that `onThreadSelected` deliberately withholds.
   *
   * The two callbacks answer different questions and a host in solo mode
   * needs both: "did the viewer navigate" (which the address records) is not
   * "which conversation is on screen right now" (which the pane header must
   * name). Withholding the auto-open from a header would leave the picker
   * captioned with nothing while a conversation is plainly open behind it.
   */
  onSelectionChange?: ((id: EntityId | null) => void) | undefined;
  /**
   * WHICH NON-ENTITY COCKPIT STAGE IS UP — `?stage=`, route-owned (replacing
   * `?graph=full`/`?gf=`). The host maps the address here and `onStageChange`
   * navigates it, so Back leaves the stage and a reload restores it. A host
   * without routing omits the pair and simply has no stage tabs.
   *
   * The PANE is rendered here rather than handed in as `centerOverride`
   * because both stages are folds of the THREAD, and the turns live in this
   * component. The host owns the address; this owns the drawing.
   */
  stage?: CockpitStage | null | undefined;
  onStageChange?: ((next: CockpitStage | null) => void) | undefined;
  /**
   * The host's `entities.get`, for the fleet's rows and the graph's late
   * titles. Absent ⇒ both render ids honestly instead of names.
   */
  readEntity?: FleetEntityReader | undefined;
  /** The seam's liveness verdict — the only thing that may call a session
   *  live. Absent ⇒ neutral, never live. */
  livenessOf?: FleetRowInput['livenessOf'];
  /**
   * Open a worker session's TRANSCRIPT view — the session panel's own surface,
   * which this screen links to and never re-renders (there is exactly one
   * transcript renderer and it is not here). ABSENT IS A REAL STATE: a host
   * with nowhere to send the viewer gets no link rather than a dead one.
   */
  onOpenTranscript?: ((id: EntityId) => void) | undefined;
  /**
   * Region B when it is NOT the chat (D7/D8): the host's entity panel,
   * rendered in the conversation pane's place while the conversation stays
   * MOUNTED but hidden — unmounting it would tear down a streaming thread.
   */
  centerOverride?: ReactNode;
  /**
   * Node slot usage for the column foot — `execution.liveness.capacity`,
   * passed through. `undefined` renders NOTHING (absent ≠ zero: no snapshot
   * means nobody measured, not that the node has no slots).
   */
  slots?: { used: number; total: number } | undefined;
  /** The signed-in person's name and picture. Their message carries both from the press on, not only once it is stored. */
  viewerName?: string | undefined;
  viewerAvatar?: string | null | undefined;
  /**
   * The signed-in actor id, for byline sidedness — the viewer's identity
   * header sits left, everyone else's right. Same source as `viewerName`,
   * never a separate fetch. Role is NOT a substitute: in a shared thread
   * another human's turn is also `role: 'user'`, so sidedness must compare
   * author identity.
   */
  viewerId?: string | undefined;
  /**
   * Ask Jev in the NEW-chat composer (doc 01a154f2, Phase 1). Absent ⇒ no
   * button. Jev only recommends; an Apply sets the composer's own picks.
   */
  jev?: ChatJevPort | undefined;
  /**
   * ONLY THE BOX of a new chat, for a page that is not a chat (`NewChatBox`): no
   * conversation, no question over it, no heading. A sent message is handed over with
   * the chat it began, and the host opens it.
   */
  onlyBox?: { onStarted: (chatId: EntityId) => void; autoFocus?: boolean } | undefined;
  /**
   * The space's default model for a chat about an entry of a type, by type
   * (`spaces.chatDefaults.get`). Read by the short list of the model control.
   */
  chatDefaults?: Readonly<Record<string, { model?: string | null } | undefined>> | undefined;
}

/*
 * `ListRootOption` WAS RE-EXPORTED HERE AS A PURE ALIAS OF `ListRootOption`.
 *
 * The shape moved to `panels/ListRootHeader` when the Work tab adopted the
 * same header (task 01a0102f), and the alias was kept so existing importers
 * would not have to change. The cost of that kindness was that `views/HomeView`
 * imported a Work-tab type FROM CHAT HOME — a dependency describing nothing
 * real, and one that would have broken HomeView for no reason the day this
 * file moved or shrank. Importers now name the canonical type directly.
 */

type ComposerPhase =
  | 'idle'
  | 'posting-root'
  | 'configuring'
  | 'posting-turn'
  | 'streaming'
  | 'stopped-continuable';

export function ChatHomeScreen({
  port,
  spaceId,
  aboutId,
  pinnedMode,
  composerSeed,
  newChatSeed,
  composerDrafts,
  newThreadIntro,
  toolNote,
  models,
  newMutationId = defaultMutationId,
  onOpenEntity,
  resolveEntity,
  connections,
  createdHere,
  assetHref,
  attach,
  skillOptions,
  root: rootProp,
  onRoot,
  kindCell,
  rootKindOptions,
  selectedEntityId = null,
  onSelectEntity,
  onShowChat,
  onNewEntity,
  newEntityUnavailable,
  onCreateKind,
  createKindUnavailable,
  routeThreadId,
  onThreadSelected,
  onNewChat,
  soloConversation = false,
  composerLayout,
  coldStart = 'latest',
  onThreadsChange,
  onSelectionChange,
  stage = null,
  onStageChange,
  readEntity,
  livenessOf,
  onOpenTranscript,
  renderRootList,
  newChatRequest,
  centerOverride,
  slots,
  viewerId,
  viewerName,
  viewerAvatar,
  jev: jevPort,
  chatDefaults,
  onlyBox,
}: ChatHomeScreenProps) {
  const [threads, setThreads] = useState<readonly ChatThreadSummary[]>([]);
  const [teammates, setTeammates] = useState<readonly ChatTeammateOption[]>([]);
  const [selectedRootId, setSelectedRootId] = useState<EntityId | null>(null);
  /* "NOTHING HAS BEEN CHOSEN YET" IS A THIRD STATE, and it used to collide with
     the second one. `selectedRootId === null` is exactly what New conversation
     MEANS — the adopt effect below expresses it that way, and so does
     MobileShell's `onNewThread` (`setThreadId(null)`) — so a `??` chain could
     not tell a deliberately empty composer from a screen that had not chosen
     anything yet, and every background `refreshThreads()` read the viewer's
     composer as "unset" and filled it with whoever had spoken most recently.
     On a phone the composer IS the screen, and the subscribe handler fires a
     refresh for every frame from a root the list has not seen, so in a busy
     space that was constant.

     This ref carries the bit that was missing: the space the current selection
     was RESOLVED for. Not equal to `spaceId` (`null` to begin with) means
     nothing has been chosen here and the cold-start auto-open may run; equal
     means the selection is an answer — `null` included — and only a caller
     asking by name may move it. Space-keyed rather than a bare boolean so
     entering a different space re-arms the cold start on its own, with no
     reset write that would have to be ordered against the adopt effect.

     NOT `spaceRef` BELOW, though both hold a space id. That one is where the
     screen IS as of the last commit, and gates whether a read may write at
     all; this one is what the selection is an answer TO. They differ for
     exactly one commit — the space switch, where `spaceRef` has already
     advanced and this has not — and that is the commit where the difference
     is the whole point: the new space has been chosen in by nobody, so its
     cold start runs. */
  const selectionSpaceRef = useRef<SpaceId | string | null>(null);
  const [detail, setDetail] = useState<ChatThreadDetail | null>(null);
  const [loading, setLoading] = useState(true);
  /** What could not be opened: the list of chats, or the one that was chosen. */
  const [loadError, setLoadError] = useState<{ title: string; error: unknown } | null>(null);
  const [attempt, setAttempt] = useState(0);
  /* PER-THREAD DRAFTS (Cockpit ruling 2026-08-18): one box per conversation,
     not one box for the screen — switching threads no longer carries half a
     message into the wrong conversation, and a send in flight clears only the
     ORIGIN thread's draft (the setter is keyed at closure time). Session-local
     by design: reload survival belongs to the store-keyed pattern the channel
     composer uses and is a later step. */
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const draftKey = selectedRootId ?? 'new-thread';
  const draft = (composerDrafts?.live ? undefined : drafts[draftKey]) ?? composerDrafts?.read(draftKey) ?? '';
  const setDraft = useCallback(
    (next: string | ((current: string) => string)) => {
      if (composerDrafts?.live) {
        const existing = composerDrafts.read(draftKey) ?? '';
        const value = typeof next === 'function' ? next(existing) : next;
        if (value !== existing) composerDrafts.write(draftKey, value);
        return;
      }
      setDrafts((current) => {
        const existing = current[draftKey] ?? composerDrafts?.read(draftKey) ?? '';
        const value = typeof next === 'function' ? next(existing) : next;
        if (value === existing) return current;
        composerDrafts?.write(draftKey, value);
        return { ...current, [draftKey]: value };
      });
    },
    [draftKey, composerDrafts],
  );
  const [phase, setPhase] = useState<ComposerPhase>('idle');
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  /** The model, effort or login was changed while an answer runs; that answer keeps what it started with. */
  const [changedDuringTurn, setChangedDuringTurn] = useState(false);
  /** The chat whose last re-read failed: an answer that stopped cannot say why until it works. */
  const [rereadFailed, setRereadFailed] = useState<EntityId | null>(null);
  /** The turn pipeline's clock — when the turn in progress began, when its
   *  last frame merged, which agent message it is. Nothing on the wire carries
   *  these; `useTurnInProgress` folds them with `phase` and `detail` into the
   *  one value the live status row reads. */
  const [turnClock, setTurnClock] = useState<TurnClock | null>(null);
  /* A FAILED SEND BELONGS TO ITS THREAD, like the draft it failed to post.
     One screen-wide string followed the viewer into every conversation they
     opened next, under a composer holding nobody's failed message. Keyed like
     the drafts, it shows beside the draft that survived and nowhere else, and
     — D26 — survives navigation and sends in other threads: nothing the
     viewer typed, or was told, vanishes because they moved. */
  // The connectors' send gate and its sentence, from the headless picker below.
  const [mcpGate, onMcpGate] = usePickerGate();
  const [submitFailures, setSubmitFailures] = useState<Readonly<Record<string, ChatAnswer>>>({});
  const submitError = submitFailures[draftKey] ?? null;
  const fileSubmitFailure = useCallback((key: string, answer: ChatAnswer | null) => {
    setSubmitFailures((current) => {
      if (answer !== null) return { ...current, [key]: answer };
      if (!(key in current)) return current;
      const { [key]: _cleared, ...rest } = current;
      return rest;
    });
  }, []);
  /* THE PER-TURN MODE PICK, per chat. Unlike the model (`useChatChanges`) this is
     never reconciled against a served value, because there is nothing on the server
     to reconcile with: a turn's mode is a property of THAT TURN
     (chat_turns.mode, 154), not of the chat, and `chats.chat_mode` keeps
     naming the thread's default for as long as the thread lives. Clearing this
     when the served config disagreed would therefore snap the chip back on
     every read. It is browser state on purpose — remembered per browser
     (`composerPicks`), so a reload keeps the mode the viewer chose and the
     next turn is sent with it. */
  const [modeOverrides, setModeOverrides] = useState<Readonly<Record<string, ChatMode>>>(readModeOverrides);
  useEffect(() => { writeModeOverrides(modeOverrides); }, [modeOverrides]);
  /* THE COORDINATOR'S TEAM, per chat (a chat not yet started is `NEW_CHAT_KEY`
     and is re-keyed when `chat.start` answers). Read through from storage so
     a reload and a thread switch both land on what was picked there. */
  const [teams, setTeams] = useState<Readonly<Record<string, ComposerTeam>>>({});
  const [teammateId, setTeammateId] = useState<EntityId | ''>('');
  const [credentialDrafts, setCredentialDrafts] = useState<Record<string, ChatCredentialSelection>>({});
  /* THE LAST EXPLICIT PICKS, per Space and viewer: a new chat starts on the
     mode, model and effort the viewer last chose in any chat, after a host's
     seed and before the built-in defaults. A host that pins its mode (Craft)
     neither reads nor writes them — that is not the viewer choosing. */
  const picksScope = composerPicksScope(spaceId, viewerId);
  const [remembered] = useState(() => (pinnedMode ? null : lastComposerPicks(picksScope)));
  /** The models picked in this browser, for the short list of the model control. */
  const [recentPicks, setRecentPicks] = useState(() => (pinnedMode ? [] : lastComposerPicks(picksScope).recentModels));
  const rememberPick = useCallback((pick: ComposerPick) => {
    if (pinnedMode) return;
    rememberComposerPick(picksScope, pick);
    if ('model' in pick) setRecentPicks(lastComposerPicks(picksScope).recentModels);
  }, [pinnedMode, picksScope]);
  const [modelId, setModelId] = useState(() =>
    newChatSeed?.model && models.some((model) => model.model === newChatSeed.model)
      ? newChatSeed.model
      : remembered?.model && models.some((model) => model.model === remembered.model)
        ? remembered.model
        : (models[0]?.model ?? ''));
  const draftProvider = chatCredentialProviderForModel(modelId) ?? modelId;
  const newCredential: ChatCredentialSelection = credentialDrafts[draftProvider] ?? { source: 'auto' };
  const [chatMode, setChatMode] = useState<ChatMode>(pinnedMode ?? newChatSeed?.mode ?? remembered?.mode ?? 'ask');
  /* The seed is a STARTING value: the roster read below lands after mount, so
     the seeded teammate is kept in a ref and applied when it does. */
  const newChatSeedRef = useRef(newChatSeed);
  /* THE REST OF THE COMPOSER'S SHAPE. Per-turn: effort (remembered PER MODE),
     the ⚙ options, the ＋ menu's enabled skills. Thread-scope: the project
     binding (write-once on the server) and the permission ceiling. `null`
     permission means "not chosen" — the rail derives the default from the
     teammate's own `permission_mode` and says so. */
  const [effortByMode, setEffortByMode] = useState<Partial<Record<ChatMode, LaunchModelEffort>>>(() => remembered?.effortByMode ?? {});
  /* A viewer or Space can change without remounting the composer. */
  const picksScopeRef = useRef(picksScope);
  useEffect(() => {
    if (picksScopeRef.current === picksScope) return;
    picksScopeRef.current = picksScope;
    setCredentialDrafts({});
    if (pinnedMode) return;
    const next = lastComposerPicks(picksScope);
    setRecentPicks(next.recentModels);
    setChatMode(next.mode ?? 'ask');
    setModelId(models.find(model => model.model === next.model)?.model ?? models[0]?.model ?? '');
    setEffortByMode(next.effortByMode);
  }, [picksScope, pinnedMode, models]);
  /** How a new "Split the work" chat's agents are started. */
  const [policy, setPolicy] = useState<CrewPolicy>({});
  /** What goes with the message being written, by name, per chat like its text. */
  const [referencesByDraft, setReferencesByDraft] = useState<Readonly<Record<string, readonly MessageReference[]>>>({});
  /* THE PHONE CARD HOLDS ONLY THE FIELD AND THE FOOT (chat v2 mockup): staged
     files, skill pills and a Coordinator's team move into the ＋ sheet. */
  const { oneSurface: phoneCard } = useMobileSurface();
  const [projectChoice, setProjectChoice] = useState(newChatSeed?.projectId ?? '');
  /* The last project picked in this Space is the next chat's (chat 6c47ed84:
     "the last used project is the selected project"), applied once the
     Space's projects are read and only while it is still one of them. A host
     seed already chose. */
  const projectRememberedRef = useRef(newChatSeed?.projectId !== undefined || pinnedMode !== undefined);
  const chooseProject = useCallback((next: string) => {
    projectRememberedRef.current = true;
    setProjectChoice(next);
    rememberPick({ project: next && next !== SCRATCH_PROJECT_ID ? next : null });
  }, [rememberPick]);
  /** `undefined` until they are read; `null` when this surface or this server cannot say. */
  const [projects, setProjects] = useState<readonly ChatProjectOption[] | null | undefined>(undefined);
  const [permissionChoice, setPermissionChoice] = useState<PermissionRung | null>(null);
  const [crew, setCrew] = useState<CrewSpec>({ workers: [] });
  const activeRootRef = useRef<EntityId | null>(null);
  const stoppedRootRef = useRef<EntityId | null>(null);
  /* The agent message of the turn the viewer stopped, when known. A Stop ends
     ONE turn: the queue behind it — often another participant's message —
     still runs, and its frames must draw as live, not as stopped. */
  const stoppedMessageRef = useRef<EntityId | null>(null);
  const detailRef = useRef<ChatThreadDetail | null>(null);
  /** Rolling cache of the active thread's recent frames, replayed over every
   *  snapshot read so a frame published after the read began is never lost
   *  (parts are durable server-side before frames publish, so the snapshot is
   *  authoritative for everything older; the merge is idempotent via per-message
   *  seq dedupe). A message's frames are pruned once its `done` is merged —
   *  they are in the durable snapshot by then — so the cap is a backstop, not
   *  a content-loss cliff. Reset on thread switch. */
  const recentFramesRef = useRef<ChatTurnFrame[]>([]);
  /** Message ids of the active thread's turns that are streaming right now
   *  (delta seen, done not yet). The single source of truth for `streaming`. */
  const liveTurnsRef = useRef<Set<string>>(new Set());
  /** Monotonic frame counter + first-seen index per message, so a done can be
   *  attributed to a turn that STARTED before or after our own post — another
   *  participant's finishing turn must not settle our still-queued one. */
  const frameSeqRef = useRef(0);
  const firstSeenRef = useRef<Map<string, number>>(new Map());
  /** Thread we just posted into and expect to start streaming, plus the frame
   *  counter at post time. Cleared only by a done for a turn that started
   *  after the post (ours or a successor), or by leaving the thread. */
  const expectingRootRef = useRef<EntityId | null>(null);
  const expectingMarkRef = useRef(0);
  /** The turns already on screen when we posted, or null when we have not
   *  posted into this thread. Nothing in that snapshot can be the turn our
   *  pulse stands in for — the server writes the placeholder when it CLAIMS
   *  the turn, strictly after our post — and with no snapshot at all there is
   *  nothing to identify a placeholder by. */
  const preTurnIdsRef = useRef<Set<string> | null>(null);
  /** Per-root single-flight for participant-message refreshes — one thread's
   *  pending refresh must not swallow another thread's. The value records that
   *  another refresh was asked for while one was in flight: that one runs
   *  AFTER, because its caller may know something the running read predates
   *  (a done whose final body the running read cannot contain). */
  const refreshingRootsRef = useRef<Map<string, boolean>>(new Map());
  /** Highest delta seq this tab has SEEN per agent message, beside what the
   *  snapshot holds — a delta further ahead than one step means frames were
   *  lost on the way and the thread is re-read. Reset on thread switch. */
  const seenSeqRef = useRef<Map<string, number>>(new Map());
  /** What was typed for the last message of each chat, until its answer began or stopped. */
  const sentRef = useRef(new Map<EntityId, { messageId: EntityId; typed: string; references: readonly MessageReference[] }>());
  /** Roots currently known to the sidebar — a frame for an unknown root means
   *  another member started a thread and the list must re-read. */
  const knownRootsRef = useRef<Set<string>>(new Set());
  const refreshingThreadsRef = useRef(false);
  /** The space this screen is mounted for as of the last COMMIT. Every
   *  space-scoped read is checked against it before it writes — a read is
   *  issued for one project and can land after the viewer moved to another. */
  const spaceRef = useRef(spaceId);

  /**
   * ── SWITCHING PROJECT LEAVES NOTHING OF THE OLD ONE BEHIND ────────────────
   *
   * Reported by Subhang: "when project is switched chat list doesn't get
   * updated". Entity ids are SPACE-SCOPED, and `leaveSpaceContext`
   * (`views/GateApp.tsx`) states the invariant in full for the stores it
   * owns — "no state from the old Space survives". It cannot reach this
   * screen's refs, so the screen keeps the same invariant for itself here.
   *
   * `knownRootsRef` is the one that bit. It answers "is this root new?" for
   * the frame handler below, and carrying the previous project's roots across
   * the switch makes it answer for a project the viewer has LEFT — which is
   * precisely the mis-answer that fires the list re-read whose result then
   * lands on top of the new project's list.
   *
   * `useLayoutEffect`, NOT `useEffect`, and not as a preference: passive
   * effects are scheduled, and a frame arriving in that gap would consult refs
   * still describing a space this screen is no longer showing. A layout effect
   * runs in the same synchronous commit as the render that changed `spaceId`,
   * so there is no such gap.
   *
   * It runs BEFORE the adopt effect below (layout before passive), so a host
   * that addresses a conversation in the space being entered still wins — this
   * clears, adoption then re-applies, in that order, in the one commit.
   *
   * A SWITCH, NOT A MOUNT. The early return is not a micro-optimisation: on
   * first mount this state is already empty, and setting it again would be a
   * second render before the opening read has even been issued.
   */
  useLayoutEffect(() => {
    if (spaceRef.current === spaceId) return;
    spaceRef.current = spaceId;
    knownRootsRef.current = new Set();
    setThreads([]);
    setSelectedRootId(null);
    setDetail(null);
    /* doc 15 B2: the composer's project binding is a `projects.id` linked to
       the space being LEFT. Carried across, the next chat started here would
       name a project this space may not have — refused by `chat_start`
       ("project is not linked to this space"), or, where both spaces link
       the same folder, silently bound to it without the viewer choosing it
       in this space. Back to the default (scratch) on every switch. */
    setProjectChoice('');
    projectRememberedRef.current = false;
  }, [spaceId]);

  useEffect(() => {
    detailRef.current = detail;
  }, [detail]);
  /** The clock as of the last commit — what a failed send restores. */
  const turnClockRef = useRef<TurnClock | null>(null);
  useEffect(() => {
    turnClockRef.current = turnClock;
  }, [turnClock]);
  /* The list as of the last render, for the select effect's phase — read, not
     depended on: a row changing state must not re-read the open thread. */
  const threadsRef = useRef(threads);
  threadsRef.current = threads;

  /** ANSWER the question "which conversation?" — `null` is a real answer here
   *  (the new-conversation composer), not the absence of one. Every deliberate
   *  selection goes through this rather than `setSelectedRootId`, so that the
   *  selection and the record of having made one can never drift apart. */
  const chooseRoot = useCallback(
    (next: EntityId | null) => {
      selectionSpaceRef.current = spaceId;
      setSelectedRootId(next);
    },
    [spaceId],
  );

  /**
   * ADOPT the addressed conversation (D1): back/forward and shared links win
   * over the current selection; a bare address changes nothing. The select
   * effect below owns loading whatever this lands on.
   *
   * ── ADOPTING A NAMED THREAD IS A RENDER-PHASE ADJUSTMENT, NOT AN EFFECT ───
   *
   * The adoption used to live in the effect below, and an effect runs AFTER a
   * commit. So one tap in the phone's drawer painted twice: a first frame with
   * the incoming `routeThreadId` but the OUTGOING `selectedRootId` — the old
   * thread's turns, on screen, while the drawer's ✓ had already moved to the
   * new row — and then a second frame once the effect landed. Two full builds
   * of the screen tree, and on a phone, where this screen IS the page, the
   * first of them is a frame of the wrong conversation.
   *
   * This is React's documented "adjusting state when a prop changes": a
   * setState during render of the component's OWN state makes React throw the
   * in-progress output away and re-render immediately, WITHOUT committing. The
   * intermediate frame is never painted, the DOM is written once, and the
   * commit that lands already agrees with the drawer.
   *
   * `adopted` is an object rather than the bare id so that "nothing adopted
   * yet" is distinguishable from "adopted `null`" and from "adopted
   * `undefined`" — the prop is optional, and `undefined` (no host driving the
   * selection) is a THIRD state, not a spelling of `null`.
   *
   * THE FEEDBACK LOOP STILL CLOSES. The screen still publishes every selection
   * the host did not make — see the publish effect below, which has one
   * consequence of this change written on it: landing the adoption a flush
   * earlier is what turned the loop's echo from free into a second shell
   * render, and what the guard there now suppresses.
   *
   * ONLY THE ADOPT HALF MOVED. The solo RESET below is still an effect,
   * deliberately: it clears `detail` and `phase` and writes a
   * ref, and a render pass is not allowed to do any of that. It also does not
   * need to be early — it lands on the new-conversation composer, which is not
   * a thread whose turns could be shown under the wrong selection.
   *
   * AN ADDRESSED THREAD IS A CHOICE, so the adoption goes through `chooseRoot`
   * — it is what stops the cold-start auto-open below from opening the most
   * recent conversation over the top of a thread the host explicitly named.
   * The ref it writes is not rolled back when React throws this render away,
   * and does not need to be: `adopted` is discarded with the render too, so the
   * pair re-runs on the next one and settles on the same answer either way.
   */
  const [adopted, setAdopted] = useState<{ readonly value: EntityId | null | undefined } | null>(
    null,
  );
  if (adopted === null || adopted.value !== routeThreadId) {
    setAdopted({ value: routeThreadId });
    if (routeThreadId && routeThreadId !== selectedRootId) chooseRoot(routeThreadId);
  }

  /* SOLO (Craft, the phone) READS `null` AS AN INSTRUCTION, not as silence.
     With the thread column hosted outside, the host's picker is the ONLY
     selector — so "the host says no thread" can only mean the new-conversation
     composer. Everywhere else a bare address coexists with this screen's own
     column, and overriding the viewer's row click from it would be wrong. */
  useEffect(() => {
    if (!soloConversation || routeThreadId !== null) return;
    /* A `null` FROM THE HOST IS THE VERB ONLY ONCE THERE IS SOMETHING TO
       CLEAR. Before anything has been chosen it is merely the shell's initial
       state — the host mounts holding `null` — and treating that as a choice
       would settle the selection on the composer and starve the cold-start
       auto-open below, which is the phone's only way in. After a selection
       exists, the same `null` is the viewer pressing New conversation, and it
       is recorded as an answer so no background refresh may take it back. */
    if (selectionSpaceRef.current === spaceId) chooseRoot(null);
    else setSelectedRootId(null);
    setDetail(null);
    stoppedRootRef.current = null;
    setPhase('idle');
  }, [chooseRoot, routeThreadId, soloConversation, spaceId]);

  /* Publish the list and the RESOLVED selection to a solo host — see the
     props' docblocks for why these are two callbacks and not one.

     THIS EFFECT IS AS CHEAP AS `threads` IS STABLE, and on the phone that is a
     rendering budget rather than a nicety: the solo host wires
     `onThreadsChange` to its OWN `setThreads`, so a fire here re-renders the
     whole shell. Every `setThreads` updater on this screen must therefore
     return `current` unchanged when nothing a row RENDERS moved — see the
     frame updater in the subscribe effect for the case that made this bite. */
  useEffect(() => {
    onThreadsChange?.(threads);
  }, [threads, onThreadsChange]);

  /**
   * ── THE PUBLISH IS FOR SELECTIONS THE HOST DID NOT MAKE ───────────────────
   *
   * `onSelectionChange` exists because two of this screen's OWN behaviours land
   * on a thread the host never chose — cold start opens the most recent
   * conversation, and a first send adopts the root it just created — and after
   * either of them a write-only `routeThreadId` left the shell believing `null`
   * while a real conversation was on screen. That is the whole of the fact it
   * carries, and it is unchanged here.
   *
   * WHAT IS SUPPRESSED IS THE ECHO. When the resolved selection is the one the
   * host just pushed down, the host already knows: publishing it tells it
   * something it told us. `MobileShell`'s docblock reasons that this costs
   * nothing because `setThreadId(B)` from `B` sets no state — and that is true
   * of the STATE, but not of the render. React's eager bailout needs the host's
   * fiber to be idle, and in the flush immediately after the tap it is not, so
   * the echo scheduled a second render of the shell: `screenFor(...)` re-run and
   * the whole screen tree rebuilt, for an answer nobody was waiting for.
   * Measured on this task at 2 shell render passes per tap, 1 with this guard.
   *
   * `routeSeen` is mirrored in a LAYOUT effect rather than during render so
   * this stays a pure read: layout effects run before passive ones, so by the
   * time this publish runs the mirror already holds the route that was pushed
   * in the very same commit.
   *
   * A HOST THAT DRIVES NOTHING IS UNAFFECTED. `routeThreadId` is `undefined`
   * there, which no `EntityId | null` can equal, so the desktop and every test
   * that passes only `onSelectionChange` publish exactly as before.
   */
  const routeSeenRef = useRef(routeThreadId);
  useLayoutEffect(() => {
    routeSeenRef.current = routeThreadId;
  }, [routeThreadId]);

  useEffect(() => {
    if (selectedRootId === routeSeenRef.current) return;
    onSelectionChange?.(selectedRootId);
  }, [selectedRootId, onSelectionChange]);

  /**
   * Re-read the space's thread list.
   *
   * SPACE-SCOPED IN BOTH DIRECTIONS: the read is issued for the space this
   * closure was built for, and a result that lands after the viewer switched
   * projects is DROPPED rather than written. Without that second half a list
   * read started in the old project finishes into the new one and overwrites
   * it — the switch-doesn't-update report. Callers get a promise that resolves
   * either way; nothing depends on distinguishing "read the list" from "read a
   * list we then discarded".
   *
   * IT DOES NOT MOVE THE SELECTION, and `preferRoot` is the only way a caller
   * asks it to. Everything else here is a background re-read — the subscribe
   * handler runs one for every frame from a root the list has not seen, so
   * another member's turn, or any agent starting a thread anywhere in the
   * space, arrives as one — and a background re-read must leave the viewer
   * exactly where they are, mid-conversation or mid-draft on an empty composer.
   * The auto-open at the bottom is the cold start's, not this function's: it
   * can only fire while nothing has been chosen in this space, which is when a
   * refresh happens to beat the opening read.
   */
  const refreshThreads = useCallback(async (preferRoot?: EntityId) => {
    const next = await port.listThreads(spaceId);
    if (spaceRef.current !== spaceId) return;
    knownRootsRef.current = new Set(next.map((thread) => thread.rootId));
    setThreads(next);
    if (preferRoot !== undefined) {
      chooseRoot(preferRoot);
      return;
    }
    if (selectionSpaceRef.current === spaceId) return;
    chooseRoot(coldStart === 'composer' ? null : (next[0]?.rootId ?? null));
  }, [chooseRoot, coldStart, port, spaceId]);

  /** Read a thread snapshot and replay every cached frame over it, so frames
   *  published after the read began are never lost. Phase is NOT derived here —
   *  `liveTurnsRef`/`turnsDoneRef` are the phase authority, keyed by message
   *  id rather than frame position. */
  const loadDetail = useCallback(
    async (rootId: EntityId): Promise<ChatThreadDetail> => {
      const snapshot = await port.readThread(rootId);
      return replayChatTurnFrames(snapshot, recentFramesRef.current);
    },
    [port],
  );

  /** Single-flight re-read of the active thread — used when a frame references
   *  a message we do not have yet (another participant posted). */
  const refreshDetail = useCallback(
    function refresh(rootId: EntityId) {
      const running = refreshingRootsRef.current;
      if (running.has(rootId)) {
        running.set(rootId, true);
        return;
      }
      running.set(rootId, false);
      void loadDetail(rootId)
        .then((next) => {
          setRereadFailed((failed) => (failed === rootId ? null : failed));
          if (activeRootRef.current === rootId) {
            setDetail((current) => reconcileDetails(current, next));
          }
        })
        .catch(() => {
          // The next frame or thread switch retries; a missed refresh only
          // delays another participant's message, it never corrupts state. After an
          // answer that stopped it is said, because the cause is on that read.
          setRereadFailed(rootId);
        })
        .finally(() => {
          const again = running.get(rootId) === true;
          running.delete(rootId);
          if (again && activeRootRef.current === rootId) refresh(rootId);
        });
    },
    [loadDetail],
  );

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setLoadError(null);
    void Promise.all([port.listThreads(spaceId), port.listTeammates(spaceId)])
      .then(([nextThreads, nextTeammates]) => {
        if (!alive) return;
        /* SEED `knownRootsRef` FROM THE SAME READ that fills the list, so the
           two never disagree about what the sidebar knows. This is the read
           that repopulates the list after a project switch cleared it, and
           leaving the ref empty here would leave the frame handler answering
           "new root" for every root it has in fact just been given. */
        knownRootsRef.current = new Set(nextThreads.map((thread) => thread.rootId));
        setThreads(nextThreads);
        setTeammates(nextTeammates);
        /* COLD START (ruled 2026-08-15): the most recent conversation opens
           itself, so the right pane is never empty on launch. `listThreads`
           returns most-recent-first; no conversations at all lands on the new
           conversation composer, which is still a conversation.

           The ruling's follow-on — auto-open silently marks the most recent
           read — DOES NOT BITE YET, and the reason is worth writing down:
           there is no per-conversation unread anywhere to mark.
           `ChatThreadSummary` carries none, the only per-viewer unseen the
           server exposes is KIND-level (`spaces.counts`), and `read_marks` is
           not written per thread. When per-thread unread lands, the accepted
           default is that this auto-open marks read like any other open — see
           the panel's block comment.

           COLD, meaning nothing has been chosen in this space — the guard is
           what makes the word true. This effect re-runs on more than a first
           mount (a space change, a new port), and unconditionally opening the
           most recent conversation on each of those threw away whatever the
           viewer had picked, the new-conversation composer and its typed draft
           included. A space the viewer HAS chosen in fails the test on its own,
           so entering a different space is still a cold start. */
        if (selectionSpaceRef.current !== spaceId) {
          chooseRoot(coldStart === 'composer' ? null : (nextThreads[0]?.rootId ?? null));
        }
        setTeammateId(defaultChatTeammateId(nextTeammates, {
          seeded: newChatSeedRef.current?.teammateId,
          pinnedMode,
        }));
      })
      .catch((error: unknown) => {
        if (alive) setLoadError({ title: CHAT_WORDS.chatsUnread, error });
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [attempt, chooseRoot, coldStart, pinnedMode, port, spaceId]);

  useEffect(() => {
    activeRootRef.current = selectedRootId;
    recentFramesRef.current = [];
    liveTurnsRef.current.clear();
    firstSeenRef.current.clear();
    seenSeqRef.current.clear();
    // The clock describes one conversation; a chat just born keeps its own.
    setTurnClock((current) => (current && current.chatId !== selectedRootId ? null : current));
    if (expectingRootRef.current && expectingRootRef.current !== selectedRootId) {
      expectingRootRef.current = null;
      preTurnIdsRef.current = null;
    }
    if (!selectedRootId) {
      setDetail(null);
      return;
    }
    /* THE OUTGOING THREAD'S PHASE DOES NOT CARRY IN. It stood until the read
       below landed, so opening an idle thread out of a streaming one drew the
       working button over it — whose Stop names `selectedRootId`, the thread
       just opened. The row is what is known about the incoming one now. */
    const listedState = () =>
      threadsRef.current.find((thread) => thread.rootId === selectedRootId)?.state;
    setPhase(
      expectingRootRef.current === selectedRootId
        ? 'streaming'
        : phaseForThreadState(listedState() ?? 'idle'),
    );
    let alive = true;
    setLoadError(null);
    void loadDetail(selectedRootId)
      .then((next) => {
        if (!alive) return;
        setDetail((current) => reconcileDetails(current, next));
        stoppedRootRef.current =
          next.summary.state === 'stopped-continuable' ? selectedRootId : null;
        const opened =
          liveTurnsRef.current.size > 0 || expectingRootRef.current === selectedRootId
            ? 'streaming'
            : phaseForThreadState(next.summary.state);
        setPhase(opened);
        /* A TURN ALREADY RUNNING WHEN THE THREAD OPENED — a reload or a switch
           mid-turn. It started before this tab saw it, so its clock starts at
           the claim (the agent message's own createdAt), not at the read. */
        if (opened === 'streaming') {
          setTurnClock((current) =>
            current && current.chatId === selectedRootId
              ? current
              : clockFromRead(selectedRootId, next, Date.now()));
        }
      })
      .catch((error: unknown) => {
        if (alive) setLoadError({ title: CHAT_WORDS.chatUnread, error });
      });
    return () => {
      alive = false;
    };
  }, [attempt, loadDetail, selectedRootId]);

  useEffect(
    () =>
      subscribeAtPaint(port, (frame, rest) => {
        /* Read BEFORE the done prunes this message's deltas from the cache:
           the error part may not have reached `detail` yet if both frames
           landed in one tick. */
        const failure =
          frame.type === 'chat.turn.done' && frame.chatId === activeRootRef.current
            ? turnFailureOf(frame.messageId, recentFramesRef.current, detailRef.current)
            : null;
        if (frame.chatId === activeRootRef.current) {
          if (frame.type === 'chat.turn.done') {
            // The turn's parts are all durable in the snapshot by now — its
            // deltas are pure replay weight. Keep the small done frame so a
            // later replay can still restore the usage merge.
            recentFramesRef.current = [
              ...recentFramesRef.current.filter(
                (cached) => cached.messageId !== frame.messageId || cached.type === 'chat.turn.done',
              ),
              frame,
            ];
            liveTurnsRef.current.delete(frame.messageId);
          } else {
            recentFramesRef.current.push(frame, ...rest);
            liveTurnsRef.current.add(frame.messageId);
            frameSeqRef.current += 1 + rest.length;
            if (!firstSeenRef.current.has(frame.messageId)) {
              firstSeenRef.current.set(frame.messageId, frameSeqRef.current);
            }
          }
          if (recentFramesRef.current.length > 2000) {
            recentFramesRef.current = recentFramesRef.current.slice(-1000);
          }
        }
        // Any thread's activity keeps the sidebar honest, active or not — and
        // a frame for a root the list has never seen means another member
        // started a thread: re-read the list.
        if (!knownRootsRef.current.has(frame.chatId) && !refreshingThreadsRef.current) {
          refreshingThreadsRef.current = true;
          void refreshThreads().finally(() => {
            refreshingThreadsRef.current = false;
          });
        }
        /*
         * ── THE FRAME UPDATER IS A NO-OP UNLESS THE LIST ACTUALLY CHANGED ───
         *
         * This ran `current.map(...)` on EVERY frame, and `map` allocates a new
         * array unconditionally — so `threads` took a new identity at streaming
         * TOKEN RATE whether or not any row's rendered facts moved. That
         * identity fires the publish effect above, and on the phone
         * `onThreadsChange` is the SHELL's `setThreads` (`MobileShell`, the
         * `dashboard` arm): every token re-rendered the shell, which re-runs
         * `screenFor` and rebuilds the header, the frame, the drawer and the
         * chat screen. On desktop that repaints one sidebar column; on the
         * phone the chat screen IS the shell, so it repainted the page. That
         * was the flicker Subhang reported.
         *
         * Returning `current` unchanged is the whole fix: React bails out of
         * the state update, `threads` keeps its identity, and the publish
         * effect never fires. It is referential equality and not `memo()` on
         * purpose — a memo would only move the wasted render one level down,
         * and every consumer of the published list would still be woken.
         *
         * AND A DELTA NO LONGER REWRITES `updatedAt`. That field is the SORT
         * KEY `composeThreadColumn` buckets and orders by, so stamping it per
         * token made rows physically reorder underneath a reader while the
         * answer they were reading streamed. During a turn the list only needs
         * the state flip (streaming ⇄ idle) that draws the live pip; the real
         * timestamp is stamped once on `chat.turn.done` — one reorder when the
         * turn is genuinely over, which is what "most recent first" means —
         * and otherwise left to the next `listThreads` read.
         */
        setThreads((current) => {
          const index = current.findIndex((thread) => thread.rootId === frame.chatId);
          if (index === -1) return current;
          const thread = current[index];
          if (!thread) return current;
          const done = frame.type === 'chat.turn.done';
          // A delta only ever asserts "this thread is live". If the row already
          // says so, nothing rendered would differ — keep the identity.
          if (!done) {
            if (thread.state === 'streaming') return current;
            const next = current.slice();
            next[index] = { ...thread, state: 'streaming' };
            return next;
          }
          const next = current.slice();
          next[index] = { ...thread, state: 'idle', updatedAt: new Date().toISOString() };
          return next;
        });
        if (frame.chatId !== activeRootRef.current) return;
        if (frame.type === 'chat.turn.delta') {
          const inSnapshot =
            detailRef.current?.turns.some((turn) => turn.messageId === frame.messageId) ?? false;
          const seenBefore = seenSeqRef.current.get(frame.messageId);
          let highest = Math.max(seenBefore ?? -1, maxPartSeq(detailRef.current, frame.messageId));
          // A delta for a message we have never seen means another participant
          // started this turn — pull their message in alongside the stream.
          const unknown = !inSnapshot && seenBefore === undefined;
          /* A SEQ GAP IS A LOST FRAME. Parts are durable before their frame
             publishes, so a delta more than one step past everything seen
             means the ones between were dropped on the way (a socket blip, a
             frame that raced the snapshot) — and nothing else would ever
             bring them back before a reload. Re-read; the merge is
             idempotent by seq. */
          let gap = !unknown && frame.seq > highest + 1;
          highest = Math.max(highest, frame.seq);
          for (const delta of rest) {
            if (delta.seq > highest + 1) gap = true;
            highest = Math.max(highest, delta.seq);
          }
          seenSeqRef.current.set(frame.messageId, highest);
          if (detailRef.current && (unknown || gap)) refreshDetail(frame.chatId);
          const at = Date.now();
          setTurnClock((current) =>
            current && current.chatId === frame.chatId && current.error === null
              ? { ...current, lastFrameAt: at, messageId: frame.messageId }
              : { ...startTurnClock(frame.chatId, at, frame.messageId), lastFrameAt: at },
          );
        } else {
          /* The turn's durable end state — its final body, anything a lost
             frame kept from the stream — is one read away, and nothing else
             would fetch it until the thread is reopened. */
          refreshDetail(frame.chatId);
        }
        if (
          frame.type === 'chat.turn.delta'
          && frame.chatId === stoppedRootRef.current
          && stoppedMessageRef.current !== null
          && frame.messageId !== stoppedMessageRef.current
        ) {
          // A different turn started after the stopped one: the chat is live again.
          stoppedRootRef.current = null;
          stoppedMessageRef.current = null;
          setPhase((current) => (isBusyPhase(current) ? current : 'streaming'));
        }
        const stopped = frame.chatId === stoppedRootRef.current;
        setDetail((current) => {
          if (!current) return current;
          const merged = mergeChatTurnFrame(current, frame, rest);
          return stopped
            ? { ...merged, summary: { ...merged.summary, state: 'stopped-continuable' } }
            : merged;
        });
        if (stopped) setPhase('stopped-continuable');
        else if (frame.type === 'chat.turn.done') {
          if (liveTurnsRef.current.size > 0) return;
          // Only a done for a turn that STARTED after our post settles the
          // expectation — another participant's older turn finishing must not
          // hide the pulse for our still-queued one.
          const startedAt = firstSeenRef.current.get(frame.messageId) ?? 0;
          if (expectingRootRef.current === frame.chatId && startedAt < expectingMarkRef.current) {
            // An earlier turn finished; ours is still queued behind it.
            setTurnClock((current) =>
              current && current.chatId === frame.chatId
                ? { ...current, messageId: null, lastFrameAt: null }
                : current,
            );
            return;
          }
          expectingRootRef.current = null;
          preTurnIdsRef.current = null;
          setPhase('idle');
          /* A clean done clears the turn; a failed one is HELD (with the time
             it ended, so the row's clock freezes) until the next send. */
          const ended = Date.now();
          setTurnClock((current) =>
            failure === null
              ? null
              : {
                  ...(current && current.chatId === frame.chatId
                    ? current
                    : startTurnClock(frame.chatId, ended, frame.messageId)),
                  messageId: frame.messageId,
                  stopping: false,
                  error: failure,
                  endedAt: ended,
                },
          );
        } else setPhase('streaming');
      }),
    /* `refreshThreads` IS A DEPENDENCY, and omitting it was the switch bug
       rather than a lint nit. It closes over `spaceId`; nothing else in this
       array ever changes when the project does — `port` is memoized on
       [bridge, seam], the bridge on [seam], and the seam is a ref held for the
       app's lifetime. So the subscription was created once and kept calling
       `listThreads` for a project the viewer had left, writing that answer
       straight over the one they had switched TO. Listing it re-subscribes on
       the switch, which is what makes the handler's closure honest about which
       project it is reading; `refreshThreads`' own guard then drops any read
       that was already in flight when the switch happened. Both halves are
       needed — the first stops a stale read being STARTED, the second stops a
       started one LANDING. */
    [port, refreshDetail, refreshThreads],
  );

  /**
   * ── A SOCKET THAT DROPPED MID-TURN LOST ITS DELTAS ─────────────────────────
   *
   * Chat frames are not durable events: nothing replays the ones published
   * while the socket was down. Before this, a blip mid-turn left the
   * transcript missing every part from the gap, and a turn that FINISHED
   * during it never settled — its done had gone by, so the composer stayed
   * "working" until a reload. On reconnect the list and the open thread are
   * re-read (parts are durable before they publish, so the snapshot has
   * everything) and the phase is re-derived from what the server says now.
   * Our own post in flight keeps its phase — that is ours to settle.
   */
  useEffect(
    () =>
      port.subscribeReconnect?.(() => {
        const rootId = activeRootRef.current;
        void refreshThreads()
          .then(() => (rootId && activeRootRef.current === rootId ? loadDetail(rootId) : null))
          .then((next) => {
            if (!next || !rootId || activeRootRef.current !== rootId) return;
            setDetail((current) => reconcileDetails(current, next));
            if (stoppedRootRef.current === rootId) return;
            if (next.summary.state === 'streaming') {
              setPhase((current) => (isBusyPhase(current) ? current : 'streaming'));
              /* A turn that STARTED during the drop has no clock yet — without
                 one the turn in progress reads null (no shell, no live row)
                 until its next frame, which can be a minute away. */
              setTurnClock((current) =>
                current && current.chatId === rootId ? current : clockFromRead(rootId, next, Date.now()));
              return;
            }
            liveTurnsRef.current.clear();
            if (expectingRootRef.current === rootId) {
              expectingRootRef.current = null;
              preTurnIdsRef.current = null;
            }
            setPhase((current) => (isBusyPhase(current) ? current : phaseForThreadState(next.summary.state)));
            setTurnClock((current) => (current && current.chatId === rootId && current.error === null ? null : current));
          })
          .catch(() => {
            // The next frame, reconnect or thread switch tries again.
          });
      }),
    [loadDetail, port, refreshThreads],
  );

  // A single lost done need not cause a socket reconnect. Silence triggers a
  // check, never a timeout verdict. Refresh the list first because readThread
  // uses its cached turn state, including queued turns without a placeholder.
  useEffect(() => {
    if (phase !== 'streaming' || !selectedRootId || turnClock?.stopping) return;
    const rootId = selectedRootId;
    let disposed = false;
    let checking = false;
    const check = async () => {
      if (checking || document.hidden) return;
      checking = true;
      const seq = frameSeqRef.current;
      const stale = () => disposed || activeRootRef.current !== rootId ||
        seq !== frameSeqRef.current || stoppedRootRef.current === rootId;
      try {
        const list = await port.listThreads(spaceId);
        const row = list.find(item => item.rootId === rootId);
        if (stale() || !row || row.state === 'streaming') return;
        const next = await port.readThread(rootId);
        if (stale() || next.summary.state === 'streaming' || next.turns.some(t => t.turnInFlight)) return;
        liveTurnsRef.current.clear();
        expectingRootRef.current = null;
        preTurnIdsRef.current = null;
        recentFramesRef.current = [];
        setThreads(current => current.map(item => item.rootId === rootId ? row : item));
        setDetail(current => reconcileDetails(current, next));
        setPhase(phaseForThreadState(next.summary.state));
        const id = turnClock?.messageId;
        const error = id ? turnFailureOf(id, [], next) : null;
        setTurnClock(error && turnClock ? { ...turnClock, error, endedAt: Date.now() } : null);
      } catch {
        // Offline or transient read failure. Leave the live turn intact and retry.
      } finally {
        checking = false;
      }
    };
    const timer = window.setInterval(check, 15000);
    document.addEventListener('visibilitychange', check);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [phase, selectedRootId, turnClock, port, spaceId]);

  // Live context readings, per chat: a frame for one chat must never draw on
  // another's header, and a chat switched away from and back keeps the newest
  // reading this screen saw rather than the older one its list row carried.
  const [liveContext, setLiveContext] = useState<ReadonlyMap<EntityId, SessionTranscriptContext>>(
    () => new Map(),
  );
  useEffect(
    () =>
      port.subscribeContext?.((frame) =>
        setLiveContext((prev) => new Map(prev).set(frame.chatId, frame.context))),
    [port],
  );

  /** This thread's own message ids: never chip them — they are already the
   *  transcript. Messages from OTHER sessions/threads keep their chips. Keyed
   *  by the joined ids, not the detail object, so streamed part updates do not
   *  mint a new Set and defeat every tool card's extraction memo. */
  const ownMessageIdsKey = detail
    ? `${detail.summary.rootId}:${detail.turns.map((turn) => turn.messageId).join(',')}`
    : '';
  const ownMessageIds = useMemo(() => {
    if (!detail) return undefined;
    const ids = new Set<string>(detail.turns.map((turn) => turn.messageId));
    ids.add(detail.summary.rootId);
    return ids;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by id list
  }, [ownMessageIdsKey]);
  const ledger = useMemo(() => detail ? foldChatLedger(detail.turns) : undefined, [detail?.turns]);


  /* THE OPEN THREAD'S DETAIL, OR NONE. `detail` keeps the OUTGOING thread
     until the incoming read lands; the transcript already refuses to draw it
     under another selection (`ThreadOpening`), and so must the header, the
     composer's pins and the ledger — which drew the previous thread's title,
     teammate, model and entities over the one just opened. Until its read
     lands, the incoming thread's own list row speaks for it. A chat being
     BORN is open too: its stand-in thread (`optimistic-chat:…`, D22) is what
     the new-conversation selection is showing until the ack re-keys it. */
  const openDetail =
    detail !== null
    && (detail.summary.rootId === selectedRootId
      || (selectedRootId === null && detail.summary.rootId.startsWith(OPTIMISTIC_CHAT_PREFIX)))
      ? detail
      : null;
  const selectedRow = selectedRootId === null
    ? undefined
    : threads.find((thread) => thread.rootId === selectedRootId);
  const servedConfig = openDetail?.summary.config ?? selectedRow?.config ?? null;
  const startedBy = (openDetail?.summary.startedBy ?? selectedRow?.startedBy)?.displayName ?? null;
  const describeModel = useCallback((id: string) => {
    const known = models.find((model) => model.model === id);
    const label = known?.label ?? (servedConfig?.model === id ? servedConfig.modelLabel : undefined);
    // Whose account it runs on, by the name people know it by, as everywhere else: "Claude".
    return { name: modelName(id, label), account: accountNameOf(id, known?.provider) ?? knownMaker(known ?? { model: id, provider: '' }) };
  }, [models, servedConfig?.model, servedConfig?.modelLabel]);
  /* THE MODEL, THE EFFORT AND THE LOGIN OF AN OPEN CHAT, and what happens when a
     change of one is refused, lost or late: `useChatChanges`. */
  const changes = useChatChanges({
    port,
    chatId: selectedRootId,
    served: servedConfig,
    describe: describeModel,
    startedBy,
    onStored: (change) => {
      // A refused model is nobody's last pick, so it is remembered only now.
      if (change.what === 'model') { rememberPick({ model: change.model }); setModelId(change.model); }
      else if (change.what === 'login' && selectedRootId) refreshDetail(selectedRootId);
      // Another model or another login is what a used-up account asked for.
      if (change.what !== 'effort' && stopRef.current) handleStop(stopRef.current.messageId, 'done');
      if (phaseRef.current === 'streaming') setChangedDuringTurn(true);
    },
    onStale: (chatId) => { void refreshThreads().then(() => refreshDetail(chatId)).catch(() => undefined); },
  });
  const activeConfig = changes.config;

  /* THE CONTEXT NUMBER's reading (Chat Context). A live frame is the runtime
     measuring right now; otherwise the stored reading, which is "last known"
     unless the runtime is still running. The header draws it, and the
     Workspace action strip reads it from the feed (`chatContextFeed`). */
  const openChatId = openDetail?.summary.rootId ?? null;
  const openLiveContext = openChatId === null ? undefined : liveContext.get(openChatId);
  const openContext = openLiveContext ?? openDetail?.summary.context ?? null;
  const openContextStale = openLiveContext ? null : staleReason(openDetail?.summary.runtimeState);
  useEffect(() => {
    if (openChatId === null) return;
    publishChatContext(openChatId, openContext ? { context: openContext, stale: openContextStale } : null);
  }, [openChatId, openContext, openContextStale]);
  useEffect(() => {
    if (openChatId === null) return;
    return () => publishChatContext(openChatId, null);
  }, [openChatId]);
  const selectedModel = useMemo(
    () => models.find((model) => model.model === modelId) ?? null,
    [modelId, models],
  );
  /* The pick is read once, at mount; the catalog is live (Settings can hide a
     model, a node can retire one). A pick the catalog no longer lists snaps to
     its first entry rather than refusing every new chat with "no model is
     available" beside a picker full of them. Keyed on the ids: the surface
     rebuilds `models` on every render. */
  const modelIdsKey = models.map((model) => model.model).join('\n');
  useEffect(() => {
    if (models.some((model) => model.model === modelId)) return;
    const last = pinnedMode ? null : lastComposerPicks(picksScope).model;
    const next = last && models.some((model) => model.model === last) ? last : models[0]?.model;
    if (next !== undefined) setModelId(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by the id list
  }, [modelIdsKey, modelId]);
  const busy = isBusyPhase(phase);
  /** A thread being BORN — the two round trips between Send and a root that
   *  exists. There is no `detail` to hang a pulse off during either, which is
   *  why `thinking` below cannot speak for them. */
  const startingThread = phase === 'posting-root' || phase === 'configuring';
  const thinking = detail !== null && showThinking(phase, detail);
  /** THE TURN IN PROGRESS — the contract lane 2's live status row reads. */
  const turnInProgress = useTurnInProgress({ phase, detail, clock: turnClock });
  /** The agent's turn stands on screen from Send (D12): a shell — byline, empty
   *  body — until the real agent message is in the transcript to take over. */
  const shellTurn = detail && turnInProgress && SHELL_PHASES.has(turnInProgress.phase)
    && !detail.turns.some((turn) => turn.messageId === turnInProgress.messageId)
    ? agentShellTurn(detail, turnInProgress.startedAt)
    : null;
  const liveMessageId = turnInProgress && SHELL_PHASES.has(turnInProgress.phase)
    ? turnInProgress.messageId
    : null;
  /** The answer the reader stopped: it says so at once, before its stored end was read. */
  const stoppedTurnId = turnInProgress?.phase === 'stopped' ? turnInProgress.messageId : null;
  const pendingTurnId =
    detail !== null && thinking
      ? claimedSilentTurnId(phase, detail, preTurnIdsRef.current)
      : null;
  const newThread = selectedRootId === null;
  const startUnavailable = newThread ? port.startThread.unavailableReason : null;
  /*
   * §10.4 / G4 — THE THREAD'S CONNECTORS, new or long since started.
   *
   * One hook for both cases, keyed on the thread: a new chat's picks are local
   * until `chat.start` carries them, and an opened thread's are read from and
   * written to the server. The old code had only the first half, and the `+`
   * menu only offered connectors `newThread &&` — which is why a running
   * conversation could not be given a tool it turned out to need.
   */
  const connectors = useChatConnectors(selectedRootId);
  const mcpSelections = connectors.value;

  /* LANE 2: the in-flight message's parts, for the live row's words. The
     turn itself is lane 1's `turnInProgress` above; this only looks it up. */
  const liveParts =
    turnInProgress?.messageId && detail
      ? (detail.turns.find((turn) => turn.messageId === turnInProgress.messageId)?.parts ?? null)
      : null;

  /* THE NEW-CHAT PICKS REFUSE ONLY A NEW CHAT. A started thread's teammate and
     model are pinned facts on the server, and a turn names neither — yet an
     empty roster or a model the catalog no longer lists refused every
     existing conversation, under a composer that could not change either. */
  const selectionUnavailable =
    activeConfig !== null
      ? null
      : teammateId === ''
        /* NOT A CLAIM UNTIL THE ROSTER IS READ (prod, 2026-10-18): the empty
           pick before `listTeammates` lands said "no teammate" in a space with
           twenty, and the line was gone by the time a teammate answered. */
        ? (loading ? CHAT_WORDS.readingTeammates : NO_TEAMMATE_REFUSAL)
        : !selectedModel
          ? CHAT_WORDS.noModel
          : null;
  /*
   * The MCP gate now holds for EVERY thread, not just a new one.
   *
   * It used to be `newThread && !mcpReady` because an existing thread's
   * selection could not be changed, so there was nothing a viewer could be
   * holding wrong. Now they can change it mid-conversation, and an explicit
   * pick `bind` would refuse is exactly what it refuses out loud at the next
   * turn (B9) — so saying it here, in the gate's own words, is the earlier and
   * kinder place. S22 is what makes this safe to widen: `selectionGate` reads
   * only an EXPLICIT value, so a thread on Space defaults has nothing to
   * report and is never blocked by a default it did not choose.
   */
  const refusal = startUnavailable ?? selectionUnavailable ?? mcpGate.problem;

  /**
   * THE THREAD'S THREE WRITE-ONCE FACTS, as the composer's drop-ups read them.
   *
   * A configured thread shows what it was STARTED with and refuses edits; a new
   * thread shows the pending selection and takes them. The two lists carry the
   * config's own label when the catalog no longer offers it — a teammate can
   * leave the space and a model can be retired from the launch catalog after a
   * thread pinned it, and a trigger reading "—" would hide the very fact the
   * thread is pinned to.
   */
  const pinned = activeConfig !== null;
  const shownTeammateId = activeConfig?.teammateId ?? teammateId;
  const connectorsOn = useConnectorsOn(connectors, aboutId, shownTeammateId || undefined);
  const shownMode =
    (selectedRootId === null ? undefined : modeOverrides[selectedRootId])
    ?? activeConfig?.mode ?? chatMode;
  const shownRole = roleOfMode(shownMode);
  const teamKey = selectedRootId ?? NEW_CHAT_KEY;
  const shownTeam = useMemo(() => teams[teamKey] ?? readTeam(teamKey), [teams, teamKey]);
  const chooseTeam = useCallback((next: ComposerTeam) => {
    writeTeam(teamKey, next);
    setTeams((current) => ({ ...current, [teamKey]: next }));
  }, [teamKey]);
  /**
   * THE MODEL IS NO LONGER ONE OF THEM (276): a chat carries turns from several
   * models, so it can change at any time, also while a turn runs (that turn keeps
   * the model it started with). What can lock it is in `useChatChanges`.
   */
  const shownModelId = activeConfig?.model ?? modelId;
  /* The catalog entry for the model the CHIP is showing, which since 276 is not
     always the pending new-chat pick. `selectedModel` stays what it was — the
     start path's pick — because that is the model `chat.start` is about to be
     sent; this one is what the popover is describing. */
  const shownModel = useMemo(
    () => models.find((model) => model.model === shownModelId) ?? null,
    [shownModelId, models],
  );
  const shownProvider = chatCredentialProviderForModel(shownModelId)
    ?? shownModel?.provider.toLowerCase();
  const personalOnly = ['moonshot', 'kimi', 'grok', 'groq', 'antigravity', 'deepseek'].includes(shownProvider ?? '');
  const selectedCredential = activeConfig?.credentialSelection ?? newCredential;
  // While a model switch settles, never display the old server or space login
  // alongside a model that only accepts this member's provider account.
  const shownCredential: ChatCredentialSelection = personalOnly
    && (selectedCredential.source === 'node' || selectedCredential.source === 'space')
    ? { source: 'auto' } : selectedCredential;
  /** Why the login of this chat cannot be changed now. */
  const loginLocked = !pinned ? null
    : changes.lock ? lockWords(changes.lock, startedBy, 'login')
    : selectedRootId === null ? CHAT_WORDS.stillStarting
    : port.setCredentials ? null : LOGIN_WORDS.tooOld;
  const changeChat = changes.change;
  const chooseCredential = useCallback((next: ChatCredentialSelection) => {
    if (!pinned) setCredentialDrafts(current => ({ ...current, [draftProvider]: next }));
    else changeChat({ what: 'login', login: next });
  }, [pinned, changeChat, draftProvider]);
  /**
   * THE MODE IS NOT WRITE-ONCE EITHER, and it never needed a relaunch to change.
   *
   * The model above is sticky on the chat row and must be written through
   * `chat.setModel` before the next claim can read it. A mode is cheaper than
   * that in every way: it rides the next POST as `PostMessageInput.mode`, the
   * server stamps it onto the message, 154's enqueue trigger copies it to
   * `chat_turns.mode`, and the claim resolves `coalesce(turn.mode,
   * chat.chat_mode)`. That path has been live since 153/154 and this composer
   * simply never used it.
   *
   * And it costs the running child NOTHING, which is why there is no
   * `ensureRuntime` dance here: the system prompt is mode-independent and
   * carries the guide to all six modes, each turn's `[mode: x]` line picks one,
   * and no mode narrows the tool surface (`toolPermission` is 'allow' for every
   * mode, so `exposedToolNames` is the identity filter). A mode states intent,
   * not permission.
   *
   * ONE thing can lock the chip, and it is not a running turn: a chat still
   * being born has no id to attribute the pick to. The pick lands on the next
   * turn claimed, so making a viewer wait for the current answer would be
   * refusing a choice about a turn that has not been written yet.
   */
  const modeLocked = pinned && selectedRootId === null;
  const chooseMode = useCallback((next: string) => {
    /* An unstarted chat is still a PENDING PICK — `chat.start` carries this one
       as the thread's DEFAULT mode, which is a different write. */
    /* Either way it is the next new chat's starting mode too. */
    rememberPick({ mode: next as ChatMode });
    setChatMode(next as ChatMode);
    if (!pinned) return;
    const chatId = selectedRootId;
    if (chatId === null) return;
    /* No optimistic-then-corrected step, because there is no round trip to be
       wrong about: nothing is sent until the next turn is. */
    setModeOverrides((current) => ({ ...current, [chatId]: next as ChatMode }));
  }, [pinned, selectedRootId, rememberPick]);
  /* THE ⚙ OFFERS ROLES, NOT MODES. Re-picking the role already shown is a
     no-op, so a thread in `plan` is not silently rewritten to `ask`. */
  const chooseRole = useCallback((next: ComposerRole) => {
    if (next === roleOfMode(shownMode)) return;
    chooseMode(roleSpec(next).mode);
  }, [chooseMode, shownMode]);

  const chooseModel = useCallback((next: string) => {
    /* An unstarted chat is still a PENDING PICK — it has no row to write to, and
       `chat.start` carries the choice. */
    if (!pinned) {
      rememberPick({ model: next });
      setModelId(next);
      return;
    }
    const target = models.find(model => model.model === next);
    const saved = activeConfig?.reasoningEffort;
    changeChat({
      what: 'model',
      model: next,
      effort: saved === null ? null
        : nearestEffort(saved ?? effortByMode[shownMode] ?? modeSpec(shownMode).defaultEffort, target?.efforts ?? []),
    });
  }, [pinned, changeChat, models, activeConfig?.reasoningEffort, effortByMode, shownMode, rememberPick]);
  /* Under orchestrate the roster is COORDINATORS ONLY (ac_7); the model
     decides, the effect below applies its preselect. */
  const roster = useMemo(
    () => teammateRoster(teammates, shownMode, shownTeammateId),
    [teammates, shownMode, shownTeammateId],
  );
  useEffect(() => {
    if (!pinned && roster.preselect) setTeammateId(roster.preselect);
  }, [pinned, roster.preselect]);
  const teammateOptions = useMemo(() => {
    const base = roster.options.map((teammate) => ({
      id: teammate.id,
      label: teammate.label,
      actor: { id: teammate.id, avatar: teammate.avatar },
      ...(teammate.mode ? { hint: teammate.mode } : {}),
    }));
    return activeConfig && !base.some((option) => option.id === activeConfig.teammateId)
      ? [{
          id: activeConfig.teammateId,
          label: activeConfig.teammateLabel,
          actor: { id: activeConfig.teammateId, avatar: null },
        }, ...base]
      : base;
  }, [roster.options, activeConfig]);
  /** Which makers this person can run a model of. Empty until it is known, and then nothing is left out. */
  const [logins, setLogins] = useState<MakerLogins>({});
  useEffect(() => {
    if (!port.makerLogins) return undefined;
    let alive = true;
    const ask = () => { void port.makerLogins!(spaceId).then((next) => { if (alive) setLogins(next); }, () => undefined); };
    ask();
    // Somebody who came back from adding a login finds the maker open.
    window.addEventListener('focus', ask);
    return () => { alive = false; window.removeEventListener('focus', ask); };
  }, [port, spaceId]);
  const openSettings = useCallback((section: 'credentials' | 'models') => {
    window.location.hash = settingsHash(spaceId, section);
  }, [spaceId]);
  const modelChoices = useMemo<ModelChoice[]>(() => {
    const addLogin = { label: CHAT_WORDS.addLogin, run: () => openSettings('credentials') };
    const base = coordinatorModelChoices(models).map((choice): ModelChoice => {
      const maker = chatCredentialProviderForModel(choice.id);
      const login = maker ? logins[maker] : undefined;
      return choice.disabledReason || (login !== 'none' && login !== 'no tool') ? choice
        : login === 'none' ? { ...choice, disabledReason: CHAT_WORDS.noLogin, door: addLogin }
        : { ...choice, disabledReason: CHAT_WORDS.notInstalled };
    });
    return activeConfig && !base.some((option) => option.id === activeConfig.model)
      ? [{ id: activeConfig.model, label: describeModel(activeConfig.model).name }, ...base]
      : base;
  }, [models, activeConfig, logins, openSettings, describeModel]);
  /* THE SHORT LIST. The rule is `shortModelList`; here is only where its facts
     come from. "Used last" is mostly the server's: the chats this person started
     carry their model and their last activity, so the list follows them to another
     device. This browser adds the picks that have no chat yet. */
  const shownTeammateModel = teammates.find((teammate) => teammate.id === shownTeammateId)?.model ?? null;
  const shownTeammateName = teammates.find((teammate) => teammate.id === shownTeammateId)?.label ?? activeConfig?.teammateLabel ?? null;
  const subjectKind = openDetail?.summary.about?.kind ?? selectedRow?.about?.kind;
  const spaceDefault = (newThread ? newChatSeed?.model : undefined) ?? (subjectKind ? chatDefaults?.[subjectKind]?.model : undefined) ?? null;
  const shortModels = useMemo(() => {
    const mine = threads.filter((thread) => thread.config.canSetModel === true || (viewerId !== undefined && thread.startedBy?.id === viewerId));
    const uses = (rows: readonly ChatThreadSummary[]) => rows.map((row) => ({ model: row.config.model, at: row.updatedAt }));
    const barred = new Set(modelChoices.filter((choice) => choice.disabledReason).map((choice) => choice.id));
    return shortModelList({
      models,
      inUse: shownModelId || null,
      used: usedLast([...recentPicks, ...uses(mine)]),
      defaults: [
        ...(shownTeammateModel && shownTeammateName ? [{ model: shownTeammateModel, of: shownTeammateName }] : []),
        ...(spaceDefault ? [{ model: spaceDefault, of: 'This space' }] : []),
      ],
      usedHere: usedLast(uses(threads)),
      canRun: (model) => !barred.has(model),
    });
  }, [threads, viewerId, modelChoices, models, shownModelId, recentPicks, shownTeammateModel, shownTeammateName, spaceDefault]);
  const workerChoices = useMemo(() => workerModelChoices(models), [models]);
  /* Effort rides the model popover and is remembered per mode; a model that
     lacks the remembered stop snaps to its nearest one. */
  const effort = useMemo<LaunchModelEffort | null>(() => {
    // A saved level its model has lost reads as the one the server runs it on; a model this node does not offer keeps its own.
    const saved = activeConfig?.reasoningEffort;
    if (saved === null || (saved !== undefined && !shownModel?.efforts)) return saved;
    const wanted = saved ?? effortByMode[shownMode] ?? modeSpec(shownMode).defaultEffort;
    return nearestEffort(wanted, shownModel?.efforts ?? []);
  }, [activeConfig?.reasoningEffort, effortByMode, shownMode, shownModel]);
  const chooseEffort = useCallback((next: LaunchModelEffort) => {
    rememberPick({ mode: shownMode, effort: next });
    setEffortByMode(current => ({ ...current, [shownMode]: next }));
    if (pinned) changeChat({ what: 'effort', model: shownModelId, effort: next });
  }, [pinned, changeChat, shownModelId, shownMode, rememberPick]);
  /* WHAT THE AGENTS OF A "SPLIT THE WORK" CHAT MAY DO. It is told to the chat's
     agent in the opening message (`crewBrief`), who starts them with it. It says
     nothing about the chat itself: every chat works without asking, and the old
     "Permissions" row that said otherwise was never sent to the server. */
  const permission = permissionChoice
    ?? rungFromPermissionMode(teammates.find((teammate) => teammate.id === shownTeammateId)?.permissionMode);
  const projectBinding = projectBindingFromChoice(projectChoice);
  const lockedProjectLabel = activeConfig
    ? activeConfig.workdirMode === 'project' && activeConfig.projectId
      ? projects?.find((project) => project.id === activeConfig.projectId)?.name ?? 'Project'
      : null
    : null;
  useEffect(() => {
    let cancelled = false;
    if (!port.listProjects) { setProjects(null); return; }
    port.listProjects(spaceId).then(
      (next) => {
        if (cancelled) return;
        setProjects(next);
        if (projectRememberedRef.current) return;
        projectRememberedRef.current = true;
        const last = lastComposerPicks(picksScope).project;
        if (last && next.some((project) => project.id === last)) setProjectChoice(last);
      },
      () => { if (!cancelled) setProjects(null); },
    );
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- picksScope follows spaceId
  }, [port, spaceId]);

  /* ASK JEV, before the first message only. Apply writes the same pending
     picks the chips do, so `chat.start` carries them and they stick. */
  const [jevRound, setJevRound] = useState(0);
  const chatJev = useNewChatJev({
    port: jevPort,
    spaceId,
    aboutId,
    draft,
    teammateId,
    setTeammate: (id) => setTeammateId(id as EntityId),
    models,
    modelId,
    effort,
    setModel: (next, nextEffort, mode) => {
      setModelId(next);
      if (nextEffort) setEffortByMode((current) => ({ ...current, [mode]: nextEffort }));
    },
    mode: chatMode,
    setMode: setChatMode,
    modeLocked: pinnedMode !== undefined,
    resetKey: `${spaceId}:${String(jevRound)}`,
  });
  const jevShown = newThread && phase === 'idle';

  /* WHAT GOES WITH THE MESSAGE BY NAME: what the person added from ＋, and in a new
     chat what Jev added on their word. */
  const added = referencesByDraft[draftKey];
  const references = useMemo<readonly MessageReference[]>(() => {
    const jev = newThread ? chatJev.references : [];
    return [...(added ?? []), ...jev.filter((item) => !added?.some((entry) => entry.id === item.id))];
  }, [added, newThread, chatJev.references]);
  const addReference = useCallback((item: MessageReference) => {
    setReferencesByDraft((current) => ({ ...current, [draftKey]: [...(current[draftKey] ?? []).filter((entry) => entry.id !== item.id), item] }));
    composer.current?.focus();
  }, [draftKey]);
  const forgetByJev = chatJev.removeReference;
  const removeReference = useCallback((id: EntityId) => {
    setReferencesByDraft((current) => ({ ...current, [draftKey]: (current[draftKey] ?? []).filter((entry) => entry.id !== id) }));
    forgetByJev(id);
  }, [draftKey, forgetByJev]);
  const findEntries = createdHere?.search;
  const searchEntries = useMemo(() => (findEntries ? (text: string) => findEntries({ spaceId, text }) : undefined), [findEntries, spaceId]);
  const searchMemories = useMemo(() => (findEntries ? (text: string) => findEntries({ spaceId, text, kinds: ['memory'] }) : undefined), [findEntries, spaceId]);

  /**
   * THE COMPOSER IS THE SHARED RICH INPUT (chip placement, R4).
   *
   * `/` references a skill; `@` is deliberately NOT declared here — the chat
   * port carries `attachmentIds` and no `mentionIds`, and a picker that
   * committed a name the wire would drop is the same defect this whole
   * migration exists to end. Declaring it absent leaves `@` as plain text,
   * which is honest and is what it already was.
   */
  const composer = useRef<HTMLTextAreaElement | null>(null);
  const rich = useRichInput({
    value: draft,
    onChange: setDraft,
    areaRef: composer,
    triggers: [{
      sigil: '/',
      options: skillOptions,
      /* The word stays in the sentence; which skill it is goes with the message as
         a chip, like everything else picked from the space. The field never shows
         an address. */
      onSelect: (option) => {
        addReference({ id: option.id as EntityId, kind: 'skill', title: option.display });
        return { insert: `/${option.display} ` };
      },
    }],
    attachments: {
      // An open chat is the anchor for its own staged files; a new one has
      // nothing to name yet and the file lands in the space library until
      // `chat.start` attaches it.
      start: attach
        ? (file: File) => (selectedRootId ? attach(file, selectedRootId) : attach(file))
        : undefined,
      placement: { mode: 'chip' },
    },
    // Enter sends on a keyboard; on a phone Return is a newline (`enterSends.ts`).
    onSend: () => void send(),
  });
  /* The seed lands once per nonce (see `composerSeed`). The ref keeps the
     latest text without making the text itself a trigger. */
  const seedRef = useRef(composerSeed);
  seedRef.current = composerSeed;
  const seedNonce = composerSeed?.nonce;
  useEffect(() => {
    const seed = seedRef.current;
    if (seedNonce === undefined || !seed) return;
    let end = 0;
    setDraft((current) => {
      const sep = current === '' || /\s$/.test(current) ? '' : ' ';
      const next = `${current}${sep}${seed.text}`;
      end = next.length;
      return next;
    });
    const area = composer.current;
    if (!area) return;
    area.focus();
    /* After React writes the new value: a caret set before that commit is
       set on the old text and then reset by the value write. */
    const frame = requestAnimationFrame(() => area.setSelectionRange(end, end));
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seedNonce]);
  /* The box alone takes the keyboard only when its page says so: right after somebody
     turned to it. The caret stands behind the words that came over. */
  const takesKeyboard = onlyBox?.autoFocus === true;
  useEffect(() => {
    const area = composer.current;
    if (!takesKeyboard || !area) return;
    area.focus({ preventScroll: true });
    area.setSelectionRange(area.value.length, area.value.length);
  }, [takesKeyboard]);
  /* "Start chat" hands the viewer the message box (§3.4): focus it once,
     after the opening read has put the composer on screen. */
  const seedFocusedRef = useRef(false);
  useEffect(() => {
    if (seedFocusedRef.current || !newChatSeedRef.current?.focus || loading) return;
    const area = composer.current;
    if (!area) return;
    seedFocusedRef.current = true;
    area.focus();
  }, [loading]);
  const attachments = rich.attachments!;
  /* Read at SEND time through a ref, not closed over: `send` is memoised on
     the facts of the conversation, and the staged list changes with every
     upload frame. Closing over it would either stale the ids or churn the
     callback's identity on every render. */
  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;

  const sendDisabled = busy || draft.trim() === '' || refusal !== null || attachments.blocked;
  /** When Send was pressed while an answer was written: its place is Stop again at once. */
  const sentMeanwhileAt = useRef(0);
  /* A MESSAGE SENT WHILE THE MODEL IS BEING CHANGED WAITS FOR IT, and goes out by
     itself when the change is stored: it would otherwise run on the model the
     person has just left. A change that is refused does not send it; the person
     decides, and the words are in the box. */
  const [sendAfterChange, setSendAfterChange] = useState(false);

  /* THE ROOT (task 01a00932 R3 — the three-tab column generalized to chats +
     every collection kind). CONTROLLED when the host owns it (D15 per-space
     persistence; D11's spawn flip arrives from outside) and uncontrolled on
     standalone mounts, opening on Chats. D6: switching the root is BROWSING —
     it re-lists this column and touches nothing else on the screen. */
  const [innerRoot, setInnerRoot] = useState<HomeRoot>(CHATS_ROOT);
  const root = rootProp ?? innerRoot;
  const setRoot = useCallback(
    (next: HomeRoot) => {
      if (onRoot) onRoot(next);
      else setInnerRoot(next);
    },
    [onRoot],
  );
  const onChatsRoot = root === CHATS_ROOT;

  /**
   * A NEW CHAT, ON THIS SCREEN (task 01a0df28) — the chat icon and the Chat
   * kind cell's New both land here, and neither may merely navigate.
   *
   * A chat cannot be created empty (`chat.start` requires its opening turn),
   * so "create a chat" is: put the new-conversation composer in region B and
   * focus it; the entity is born on the first send. The host's `chat-about`
   * verb only NAVIGATES to the `chats` address with no thread — which changed
   * nothing on screen while an entity held region B or a thread was selected,
   * and that no-op is the "New doesn't create a chat" defect this replaces.
   * So the reset is this screen's own: clear the selection, the detail and the
   * phase, hand region B back to the conversation, then focus the box.
   */
  const [composerFocusNonce, setComposerFocusNonce] = useState(0);
  const startNewChat = useCallback(() => {
    chooseRoot(null);
    setDetail(null);
    stoppedRootRef.current = null;
    setPhase('idle');
    onShowChat?.();
    setComposerFocusNonce((n) => n + 1);
  }, [chooseRoot, onShowChat]);
  /* The value at mount is not a request — only a change after it is. */
  const seenNewChatRequest = useRef(newChatRequest);
  useEffect(() => {
    if (newChatRequest === seenNewChatRequest.current) return;
    seenNewChatRequest.current = newChatRequest;
    startNewChat();
  }, [newChatRequest, startNewChat]);
  useEffect(() => {
    if (composerFocusNonce === 0) return;
    /* After the host's re-render: region B only shows the conversation once
       the cleared trail has committed, and a hidden textarea takes no focus. */
    const frame = requestAnimationFrame(() => composer.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [composerFocusNonce]);
  /** Whether `kind` is born by opening this screen's composer (the `chat` kind). */
  const bornByComposer = (kind: string): boolean => rootBirthAction(kind) === 'chat-about';
  const quickKinds = useMemo(homeQuickBirthKinds, []);

  /* The find box serves the CHATS root only (D4's one-box law survives): a
     kind root's hosted list brings its own in-panel search. It filters WHAT
     IS READ — there is no server-side search behind it, and its labels must
     not claim one. */
  const [findQuery, setFindQuery] = useState('');
  const threadGroups = useMemo(
    () => (onChatsRoot ? composeThreadColumn(threads, findQuery) : []),
    [onChatsRoot, threads, findQuery],
  );
  /** D9 — the honest highlight: chat rows are active only while the chat
   *  OCCUPIES region B; an entity selection extinguishes them rather than
   *  fabricating an active row on a root the selection is not from. */
  /**
   * REGION B'S OCCUPANT, resolved once.
   *
   * An entity and a stage both want this berth. THE ENTITY WINS, and the host
   * enforces it upstream by not naming a stage while one is open — but the
   * precedence is restated here because a component that renders both would
   * stack two panes silently, and the failure would look like a CSS bug.
   */
  /* A STAGE IS VALID ON AN EMPTY THREAD. The address says "show me the fleet",
     and a conversation that has delegated nothing has an empty fleet — which
     both panes already say in words. Refusing to render would leave the URL
     naming a stage while the chat is on screen, which is the one state a
     linkable stage must not produce. Turns are taken exactly as the tray takes
     them, so the two never disagree about what this thread contains. */
  const stageTurns = openDetail && !newThread ? openDetail.turns : [];
  /* LEAVING A STAGE is one verb with three doors — Escape, the stage
     header's `← Chat` and column A. A stage is addressed, so leaving it is a
     navigation, not a local reset — otherwise Back would still walk into a
     stage the viewer just dismissed. */
  const leaveStage = (): void => {
    if (centerOverride == null && stage !== null && onStageChange) onStageChange(null);
    else onShowChat?.();
  };
  /* D18: the stage's own header says whether the conversation behind it is
     working, and is the way back — nothing of the chat is drawn under a stage. */
  const stageExit = onStageChange || onShowChat
    ? <StageExit busy={phase === 'streaming' || busy} onExit={leaveStage} />
    : null;
  const stagePane: ReactNode =
    centerOverride != null
      ? null
      : stage === 'fleet'
        ? (
            <FleetPane
              turns={stageTurns}
              suppressEntityIds={ownMessageIds}
              readEntity={readEntity}
              livenessOf={livenessOf}
              onOpenEntity={onSelectEntity ? (id) => onSelectEntity(id) : onOpenEntity}
              {...(onOpenTranscript ? { onOpenTranscript } : {})}
              headerEnd={stageExit}
            />
          )
        : stage === 'graph'
          ? (
              <CockpitGraphStage
                turns={stageTurns}
                suppressEntityIds={ownMessageIds}
                connections={connections}
                readEntity={readEntity}
                onOpenEntity={onSelectEntity ? (id) => onSelectEntity(id) : onOpenEntity}
                headerEnd={stageExit}
              />
            )
          : null;
  const centre: ReactNode = centerOverride ?? stagePane;
  /* THE TRANSCRIPT OPENS AT ITS NEWEST TURN, STAYS THERE WHILE IT GROWS, and
     never moves a reader who scrolled up — `live-turn-status-follow.ts`, which
     also offers that reader the way back. `tail` is the live row's phase: the
     row sits under the last turn, so it appearing or changing moves the end.
     `visible`: a stage or host panel hides the transcript, and a hidden box
     measures zero — coming back must re-anchor, not trust that reading. */
  const follow = useTranscriptFollow({
    threadKey: selectedRootId,
    content: detail,
    tail: turnInProgress?.phase ?? null,
    itemCount: detail?.turns.length ?? 0,
    visible: centre == null,
  });

  /*
   * OLDER TURNS ON THE WAY UP, the way a messaging app pages a conversation.
   * The port opens a chat at its newest page; reaching the top of the
   * transcript (or pressing the button there) reads the page before it.
   *
   * THE READER STAYS ON THE TURN THEY WERE READING. Turns going in ABOVE the
   * viewport would push it down by their height; the distance from the bottom
   * is recorded before the page lands and restored in the same layout pass, so
   * the line under the reader's eye does not move. Single-flight per chat; a
   * page that lands after a thread switch is dropped.
   */
  const transcriptElementRef = useRef<HTMLDivElement | null>(null);
  const followRef = follow.ref;
  const transcriptRef = useCallback((element: HTMLDivElement | null) => {
    transcriptElementRef.current = element;
    followRef(element);
  }, [followRef]);
  const olderAnchorRef = useRef<number | null>(null);
  const loadingOlderRef = useRef<EntityId | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);
  const loadOlder = useCallback(() => {
    const held = detailRef.current;
    const cursor = held?.olderCursor;
    if (!held || !cursor || !port.readOlderTurns || loadingOlderRef.current !== null) return;
    const rootId = held.summary.rootId;
    loadingOlderRef.current = rootId;
    setLoadingOlder(true);
    setOlderError(null);
    void port.readOlderTurns(rootId, cursor)
      .then((older) => {
        if (activeRootRef.current !== rootId) return;
        const element = transcriptElementRef.current;
        olderAnchorRef.current = element ? element.scrollHeight - element.scrollTop : null;
        setDetail((current) => (current && current.summary.rootId === rootId && current.olderCursor === cursor
          ? prependOlderTurns(current, older)
          : current));
      })
      .catch((error: unknown) => {
        if (activeRootRef.current === rootId) setOlderError(detailsOf(error));
      })
      .finally(() => {
        if (loadingOlderRef.current === rootId) loadingOlderRef.current = null;
        setLoadingOlder(false);
      });
  }, [port]);
  useLayoutEffect(() => {
    const fromBottom = olderAnchorRef.current;
    const element = transcriptElementRef.current;
    if (fromBottom === null || !element) return;
    olderAnchorRef.current = null;
    element.scrollTop = element.scrollHeight - fromBottom;
  }, [detail]);
  useEffect(() => {
    loadingOlderRef.current = null;
    setLoadingOlder(false);
    setOlderError(null);
  }, [selectedRootId]);
  const followOnScroll = follow.onScroll;
  const onTranscriptScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    followOnScroll(event);
    if (event.currentTarget.scrollTop <= OLDER_TURNS_TRIGGER_PX) loadOlder();
  }, [followOnScroll, loadOlder]);

  // Measure only an accepted first send. Resizing, editing a multiline draft
  // or selecting an existing thread must not replay a stale position.
  const composerWrapRef = useRef<HTMLDivElement | null>(null);
  const emptyComposerTopRef = useRef<number | null>(null);
  /** A new chat whose first send is in flight: the echo is on screen, so the
   *  composer has already left the centre (the dock-down plays on Send). */
  const birthing = newThread && detail !== null && detail.summary.rootId.startsWith(OPTIMISTIC_CHAT_PREFIX);
  const composerCentred = newThread && centre == null && !birthing;
  useLayoutEffect(() => {
    const wrap = composerWrapRef.current;
    const from = emptyComposerTopRef.current;
    emptyComposerTopRef.current = null;
    if (composerCentred || from === null || !wrap?.animate ||
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const box = wrap.getBoundingClientRect();
    if (!box.width || !wrap.offsetWidth) return;
    const delta = (from - box.top) * wrap.offsetWidth / box.width;
    if (Math.abs(delta) < 1) return;
    const slide = wrap.animate(
      [{ transform: `translateY(${delta}px)` }, { transform: 'translateY(0)' }],
      { duration: 240, easing: 'cubic-bezier(.2,.75,.25,1)' },
    );
    return () => slide.cancel();
  }, [composerCentred]);
  const chatOccupiesCenter = centre === undefined || centre === null;

  /**
   * ── FOCUS FOLLOWS A STAGE IN, AND COMES BACK OUT WITH IT (D18) ─────────────
   *
   * Escape is handled on the conversation section, so it only works while
   * focus is INSIDE it — and opening a stage from the tray's Graph tab unmounts
   * the tab that had focus (the tray is not drawn under a stage), dropping
   * focus to <body>. Escape then did nothing at all: the stage's documented way
   * back was dead on the one path that opens it (reproduced live).
   *
   * So a stage opening lands focus on the stage region, and a stage closing
   * lands it in the composer. ONLY WHEN FOCUS IS ADRIFT: a viewer who closed
   * the stage by picking a row in column A has focus on that row, and moving
   * it would steal their place.
   */
  const centreRef = useRef<HTMLElement | null>(null);
  const stageUp = centerOverride == null && stagePane !== null;
  const stageWasUpRef = useRef(stageUp);
  useLayoutEffect(() => {
    if (stageWasUpRef.current === stageUp) return;
    stageWasUpRef.current = stageUp;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    if (stageUp) centreRef.current?.focus();
    else composer.current?.focus();
  }, [stageUp]);
  /** The host's whole-root takeover: the workspace list panel, with its own
   *  search — so this screen's find box stands down for that root. */
  const hostedList = onChatsRoot ? null : (renderRootList?.(root) ?? null);

  const send = useCallback(async () => {
    const draftBody = draft.trim();
    // Teammate and model are checked on the NEW-chat path only — a turn in a
    // started thread names neither (see `selectionUnavailable`).
    if (draftBody === '' || busy || refusal) return;
    if (changes.saving) { setSendAfterChange(true); return; }
    /* The crew rides the opening turn (see `crewBrief`): visible before send,
       verbatim in the transcript. Only a NEW orchestrate chat has one. */
    const brief = newThread && chatMode === 'orchestrate'
      ? crewBrief(crew, { teammates, models, permission, policy })
      : '';
    /* The Coordinator's team is a TURN FIELD (328), never body text: the server
       writes it into the agent's prompt beside `[mode: …]`. */
    const team = roleOfMode(shownMode) === 'coordinator'
      ? teamPayload(shownTeam, teammates, models, shownModelId || null)
      : null;
    const opening = withReferences(draftBody, references);
    const body = brief ? `${opening}\n${brief}` : opening;
    const staged = attachmentsRef.current;
    // An upload still in flight is not a reason to drop it: Send waits rather
    // than posting a message whose file the writer is watching arrive.
    if (staged.blocked) return;
    if (composerCentred) emptyComposerTopRef.current = composerWrapRef.current?.getBoundingClientRect().top ?? null;
    const attachmentIds = staged.uploadedIds() as EntityId[];
    const continuingStoppedRoot =
      selectedRootId && phase === 'stopped-continuable' ? selectedRootId : null;
    // Clears THIS thread's filed failure only — another thread's stays with
    // the draft it returned there.
    fileSubmitFailure(draftKey, null);
    const originRoot = selectedRootId;
    /*
     * ── SEND PAINTS IN THE SAME FRAME ────────────────────────────────────────
     *
     * Reported by Subhang: "sending a message should immediately show the
     * agent's turn". The user's own words used to appear only after TWO round
     * trips — the post, then a whole thread re-read — with the composer still
     * holding them and nothing in the transcript but a "Sending…" row. Now the
     * words move from the composer into the transcript in the commit the press
     * causes (D12: at full weight, no "sending" watermark), and the turn's
     * clock starts, which is what mounts the agent's turn shell under them.
     * A failed submit takes the echo back out and returns the words to the
     * composer, exactly as they were typed (the raw draft, not the trim).
     */
    const clientMutationId = newMutationId(selectedRootId ? 'chat-turn' : 'chat-start');
    const echoId = optimisticTurnId(clientMutationId);
    const echo: ChatThreadDetail['turns'][number] = {
      messageId: echoId,
      role: 'user',
      author: (viewerId ? detailRef.current?.turns.find((turn) => turn.author?.id === viewerId)?.author : null)
        ?? (viewerId && viewerName ? { id: viewerId, kind: 'member', displayName: viewerName, avatar: viewerAvatar ?? null, isAgent: false } : null),
      createdAt: new Date().toISOString(),
      body,
      parts: [],
      optimistic: true,
    };
    const typed = draft;
    const typedWith = referencesByDraft[draftKey] ?? [];
    setDraft((current) => (current.trim() === draftBody ? '' : current));
    setReferencesByDraft((current) => ({ ...current, [draftKey]: [] }));
    /* Keyed to the ORIGIN thread's slot (the setter closes over its
       `draftKey`), and it only fills an empty box — so it is safe to run
       whichever thread is on screen when the failure lands. */
    const restoreDraft = () => {
      setDraft((current) => (current.trim() === '' ? typed : current));
      setReferencesByDraft((current) => (current[draftKey]?.length ? current : { ...current, [draftKey]: typedWith }));
    };
    let acked = false;
    const priorClock = turnClockRef.current;
    try {
      if (selectedRootId) {
        stoppedRootRef.current = null;
        setPhase('posting-turn');
        setTurnClock(startTurnClock(selectedRootId, Date.now()));
        expectingRootRef.current = selectedRootId;
        expectingMarkRef.current = frameSeqRef.current;
        preTurnIdsRef.current = new Set(
          (detailRef.current?.turns ?? []).map((turn) => turn.messageId),
        );
        setDetail((current) => appendOptimisticTurn(current, selectedRootId, echo));
        const posted = await port.postTurn({
          chatId: selectedRootId,
          body,
          clientMutationId,
          ...(attachmentIds.length ? { attachmentIds } : {}),
          /* ONLY AN EXPLICIT PICK travels. Omitted means "the thread's
             default", which is what `coalesce(turn.mode, chat.chat_mode)`
             already says in SQL, so a turn nobody redirected keeps
             requested_chat_mode NULL instead of restating the default. */
          ...(modeOverrides[selectedRootId] ? { mode: modeOverrides[selectedRootId] } : {}),
          ...(team ? { team } : {}),
        });
        acked = true;
        sentRef.current.set(selectedRootId, { messageId: posted.messageId, typed, references: typedWith });
        // Forget the chips WITHOUT cancelling their uploads: the ids are on
        // the message that was just stored.
        staged.clear();
        /* ACKED IS ENOUGH TO BE WAITING. The server has the turn; the re-read
           below only swaps the echo for the stored message, so the composer
           must not sit in "posting" for its round trip. */
        if (activeRootRef.current === selectedRootId) {
          setDetail((current) => settleOptimisticTurn(current, echoId, posted.messageId));
          setPhase(
            liveTurnsRef.current.size > 0 || expectingRootRef.current === selectedRootId
              ? 'streaming'
              : 'idle',
          );
        }
        const snapshot = await loadDetail(selectedRootId);
        // The user may have switched threads while the post was in flight —
        // this thread's snapshot must never overwrite another thread's screen.
        if (activeRootRef.current === selectedRootId) {
          setDetail((current) => reconcileDetails(current, snapshot));
          setPhase(
            liveTurnsRef.current.size > 0 || expectingRootRef.current === selectedRootId
              ? 'streaming'
              : 'idle',
          );
        }
        await refreshThreads(
          activeRootRef.current === selectedRootId ? selectedRootId : undefined,
        );
        return;
      }

      // ONE CALL NOW (176). This was post-then-configure: a message, then a
      // binding row keyed to it. `chat.start` creates the chat and posts its
      // opening turn in one transaction, so the intermediate `configuring`
      // phase — and the window it named, in which a message existed that was
      // not yet a chat — has nothing left to describe.
      if (teammateId === '' || !selectedModel) return;
      setPhase('posting-root');
      /* A CHAT BEING BORN HAS NO ID YET, so the echo rides a stand-in thread
         keyed `optimistic-chat:…`. `selectedRootId` stays null until the ack,
         so nothing else — the select effect, the tray, the ledger stage —
         treats it as a conversation; only the transcript draws it. */
      const bornId = `${OPTIMISTIC_CHAT_PREFIX}${clientMutationId}` as EntityId;
      setTurnClock(startTurnClock(null, Date.now()));
      setDetail({
        summary: {
          rootId: bornId,
          aboutId: aboutId ?? null,
          /* D22: no title until the server names the chat — an empty header,
             never a guessed one that renames itself a beat later. */
          title: '',
          preview: '',
          updatedAt: echo.createdAt,
          replyCount: 1,
          config: {
            teammateId,
            teammateLabel: teammates.find((teammate) => teammate.id === teammateId)?.label ?? 'Agent teammate',
            model: selectedModel.model,
            modelLabel: selectedModel.label,
            mode: chatMode,
            workdirMode: projectBinding.workdirMode,
            projectId: projectBinding.projectId ?? null,
          },
          state: 'streaming',
        },
        turns: [echo],
      });
      const created = await port.startThread.create({
        ...(mcpSelections !== undefined ? { mcpSelections } : {}),
        spaceId,
        // `aboutId` replaces the anchor. Bare Home passes none; a contextual
        // host (Craft) passes the entity the chat is about, and the server
        // writes it as an `about` edge instead of anchoring the transcript on
        // somebody else's row.
        ...(aboutId ? { aboutId } : {}),
        body,
        /* Name the intent before context/crew instructions are appended.
           The complete opening body still travels as the message. */
        title: shortIntentTitle(draftBody, 'New chat'),
        teammateId,
        model: selectedModel.model,
        reasoningEffort: effort,
        credentialSelection: newCredential,
        mode: chatMode,
        /* Write-once (167): offered in the empty state, locked after this. */
        workdirMode: projectBinding.workdirMode,
        ...(projectBinding.projectId ? { projectId: projectBinding.projectId } : {}),
        clientMutationId,
        ...(attachmentIds.length ? { attachmentIds } : {}),
        ...(team ? { team } : {}),
      });
      if (
        created.teammateId !== teammateId ||
        created.model !== selectedModel.model ||
        created.mode !== chatMode
      ) {
        throw new Error('The server started this chat with other settings than the ones chosen.');
      }
      acked = true;
      if (created.messageId) sentRef.current.set(created.chatId, { messageId: created.messageId, typed, references: references });
      /* Jev's picks went out with this chat; the next new chat starts clean. */
      setJevRound((round) => round + 1);
      /* The new chat's team moves from the pending key to the chat's own. */
      writeTeam(created.chatId, shownTeam);
      /* The next new chat's last-used mode, teammate and model (§3.4, §5).
         A host that pins its mode (Craft) is not the viewer choosing. */
      if (!pinnedMode) rememberChatStart({ mode: chatMode, teammateId, model: selectedModel.model });
      staged.clear();
      if (onlyBox) {
        setDetail(null);
        setTurnClock(null);
        expectingRootRef.current = null;
        setPhase('idle');
        onlyBox.onStarted(created.chatId);
        return;
      }
      // The select effect owns loading the new chat — a second concurrent read
      // here would race it for setDetail/setPhase. `expecting` keeps the pulse
      // honest until the first frame arrives.
      expectingRootRef.current = created.chatId;
      expectingMarkRef.current = frameSeqRef.current;
      preTurnIdsRef.current = new Set();
      /* The stand-in becomes the chat, in the same commit as the selection —
         so the transcript never drops to the "reading" skeleton in between,
         and the select effect's first snapshot reconciles INTO it. */
      setDetail((current) =>
        current && current.summary.rootId === bornId
          ? settleOptimisticTurn(
              { ...current, summary: { ...current.summary, rootId: created.chatId } },
              echoId,
              created.messageId,
            )
          : current,
      );
      setTurnClock((current) => (current && current.chatId === null ? { ...current, chatId: created.chatId } : current));
      chooseRoot(created.chatId);
      onThreadSelected?.(created.chatId);
      setPhase('streaming');
      await refreshThreads(created.chatId);
    } catch (error) {
      /* THE WORDS COME BACK EVEN IF THE VIEWER LEFT. The box was cleared on
         Send, so a failure that lands after a thread switch must still return
         them — to the origin thread's draft, where they were typed. */
      if (!acked) restoreDraft();
      // Never let a failed send in one thread rewrite another's phase or show
      // its error under an unrelated conversation.
      if (activeRootRef.current === originRoot) {
        if (acked) return;
        // D12: the echo goes and the error says why.
        setDetail((current) =>
          current && current.summary.rootId.startsWith(OPTIMISTIC_CHAT_PREFIX)
            ? null
            : dropTurn(current, echoId),
        );
        /* OUR post failed; a turn already streaming in this thread did not.
           It keeps its phase and its clock. */
        const stillLive = liveTurnsRef.current.size > 0;
        setTurnClock(stillLive ? priorClock : null);
        expectingRootRef.current = null;
        preTurnIdsRef.current = null;
        if (continuingStoppedRoot) {
          stoppedRootRef.current = continuingStoppedRoot;
          setPhase('stopped-continuable');
        } else {
          setPhase(stillLive ? 'streaming' : 'idle');
        }
      }
      /* The failure is filed under the thread whose draft it returned, and
         shows beside those words wherever the viewer is now — never under an
         unrelated conversation. An acked post did not fail. */
      if (!acked) fileSubmitFailure(originRoot ?? 'new-thread', sendAnswer(error, describeModel(shownModelId).account));
    }
  }, [
    aboutId,
    busy,
    chatMode,
    chooseRoot,
    composerCentred,
    draft,
    loadDetail,
    newMutationId,
    port,
    phase,
    refreshThreads,
    refusal,
    selectedModel,
    selectedRootId,
    spaceId,
    teammateId,
    newThread, chatMode, crew, teammates, models, permission, policy, projectBinding.workdirMode, projectBinding.projectId, pinnedMode,
    modeOverrides, shownMode, shownTeam, shownModelId,
    mcpSelections,
    newCredential, changes.saving, effort, references, referencesByDraft, draftKey, describeModel, onlyBox,
    viewerId, viewerName, viewerAvatar,
  ]);
  const sendRef = useRef(send);
  sendRef.current = send;
  useEffect(() => {
    if (!sendAfterChange || changes.saving) return;
    setSendAfterChange(false);
    if (changes.answer === null) void sendRef.current();
  }, [sendAfterChange, changes.saving, changes.answer]);
  // Another chat was opened: nothing is waiting here any more.
  useEffect(() => { setSendAfterChange(false); }, [selectedRootId]);
  useEffect(() => { if (phase !== 'streaming') setChangedDuringTurn(false); }, [phase, selectedRootId]);

  const interrupt = useCallback(async () => {
    if (!selectedRootId || !port.interrupt) return;
    const rootId = selectedRootId;
    stoppedRootRef.current = rootId;
    const clock = turnClockRef.current;
    stoppedMessageRef.current = (clock && clock.chatId === rootId ? clock.messageId : null)
      ?? inFlightAgentTurn(detailRef.current)?.messageId ?? null;
    // A Stop that takes seconds is itself a wait — the row says so.
    setTurnClock((current) => (current && current.chatId === rootId ? { ...current, stopping: true } : current));
    try {
      await port.interrupt(rootId);
      const stoppedDetail = await port.readThread(rootId);
      // No frame had named the stopped turn yet: the read does — it is the
      // newest agent message, the one the Stop just ended.
      if (stoppedRootRef.current === rootId && stoppedMessageRef.current === null) {
        stoppedMessageRef.current = [...stoppedDetail.turns].reverse()
          .find((turn) => turn.role === 'assistant')?.messageId ?? null;
      }
      // Live-turn bookkeeping belongs to whichever thread is active NOW — an
      // interrupt that resolves after switching away must not touch it.
      if (activeRootRef.current === rootId) {
        liveTurnsRef.current.clear();
        expectingRootRef.current = null;
        preTurnIdsRef.current = null;
        setDetail((current) => {
          const merged = reconcileDetails(current, stoppedDetail);
          return { ...merged, summary: { ...merged.summary, state: 'stopped-continuable' } };
        });
        setPhase('stopped-continuable');
        const ended = Date.now();
        setTurnClock((current) =>
          current && current.chatId === rootId ? { ...current, stopping: false, endedAt: ended } : current,
        );
      }
      setThreads((current) =>
        current.map((thread) =>
          thread.rootId === rootId
            ? { ...thread, ...stoppedDetail.summary, state: 'stopped-continuable' }
            : thread,
        ),
      );
    } catch (error) {
      if (activeRootRef.current === rootId) {
        stoppedRootRef.current = null;
        setPhase('streaming');
        setTurnClock((current) => (current && current.chatId === rootId ? { ...current, stopping: false } : current));
        fileSubmitFailure(rootId, stopAnswer(error));
      }
    }
  }, [port, selectedRootId, fileSubmitFailure]);

  /* ── AN ANSWER THAT STOPPED ON THE ACCOUNT OR THE LOGIN ──────────────────────
     The cause is on the stored turn; the live error part has none. */
  const now = useNow();
  const stop = useMemo(() => (openDetail ? accountStop(openDetail.turns, now) : null), [openDetail, now]);
  const [stopHandling, setStopHandling] = useState(readStopHandling);
  const handleStop = useCallback((messageId: EntityId, how: StopHandling) => {
    setStopHandling((current) => {
      const next = { ...current, [messageId]: how };
      writeStopHandling(next);
      return next;
    });
  }, []);
  const stopRef = useRef(stop);
  stopRef.current = stop;
  const unanswered = useMemo(
    () => unansweredMessages(openDetail?.turns ?? [], openDetail?.summary.state === 'stopped-continuable'),
    [openDetail],
  );
  /** The message that came back into the box by itself. It is back as long as its words stand there. */
  const [cameBack, setCameBack] = useState<{ messageId: EntityId; typed: string } | null>(null);
  const backInBox = cameBack !== null && draft.includes(cameBack.typed.trim()) ? cameBack.messageId : null;
  const draftNow = useRef(draft);
  draftNow.current = draft;
  useEffect(() => {
    if (!openDetail || !selectedRootId) return;
    const sent = sentRef.current.get(selectedRootId);
    if (!sent) return;
    const answer = answersByMessage(openDetail.turns).get(sent.messageId);
    if (!answer || answer.turnInFlight || !answer.parts.some((part) => part.kind === 'done')) return;
    /* ONCE, AND ONLY INTO AN EMPTY BOX. Whatever was typed since stays; the old
       message keeps its own press for later. Nothing comes back when the agent had
       already done something: asking again could do it twice. */
    if (leftUnanswered(answer) && draftNow.current.trim() === '') {
      setDraft(sent.typed);
      setReferencesByDraft((current) => (current[selectedRootId]?.length ? current : { ...current, [selectedRootId]: sent.references }));
      setCameBack({ messageId: sent.messageId, typed: sent.typed });
    }
    if (leftUnanswered(answer) || !endedBadly(answer) || didSomething(answer)) sentRef.current.delete(selectedRootId);
  }, [openDetail, selectedRootId, setDraft]);
  /** The newest answer of the chat's own agent: the one a failed read leaves without its cause. */
  const lastAnswer = useMemo(
    () => [...(detail?.turns ?? [])].reverse().find((turn) => turn.role === 'assistant' && turn.sourceEntityId == null),
    [detail?.turns],
  );
  const readAgain = useCallback(() => { if (activeRootRef.current) refreshDetail(activeRootRef.current); }, [refreshDetail]);
  const putBack = useCallback((body: string) => {
    setDraft((current) => (current.trim() === '' ? body : `${current.trimEnd()}\n\n${body}`));
    composer.current?.focus();
  }, [setDraft]);

  /* ── WHAT STANDS ABOVE THE BOX ───────────────────────────────────────────── */

  /** A door of an answer that opens one of the box's own menus: each press counts one up. */
  const [asked, setAsked] = useState<{ what: 'model' | 'login'; n: number } | null>(null);
  /** "Keep something with this chat" from its menu: each press opens the list above the box on it. */
  const [keepAsked, setKeepAsked] = useState(0);
  const openMenu = useCallback((what: 'model' | 'login') => setAsked((current) => ({ what, n: (current?.n ?? 0) + 1 })), []);
  /* A host that shows one given chat, does not follow the selection and opens no
     other page cannot be led to a new one from in here. */
  const canStartNew = !soloConversation || onSelectionChange !== undefined || onThreadSelected !== undefined;
  const doors: Doors = {
    'add-login': () => openSettings('credentials'),
    // A chat that cannot be changed has no other login and no other model to offer.
    ...(changes.lock ? {} : {
      'another-model': () => openMenu('model'),
      ...(!pinned || port.setCredentials ? { 'another-login': () => openMenu('login') } : {}),
    }),
    ...(onNewChat ? { 'new-chat': onNewChat }
      : canStartNew ? { 'new-chat': () => { startNewChat(); onThreadSelected?.(null); } } : {}),
  };
  const close = CHAT_WORDS.close;
  const runsOn = { account: describeModel(shownModelId).account, whose: whoseLogin(shownCredential, changes.lock?.kind !== 'not-yours') };
  const handled = stop ? stopHandling[stop.messageId] : undefined;
  const answerAbove: ReactNode = changes.answer ? (
    <ChatNotice answer={changes.answer} doors={{ ...doors, 'try-again': changes.again }} dismiss={{ label: close, run: changes.dismiss }} />
  ) : submitError ? (
    <ChatNotice
      answer={submitError}
      doors={{ ...doors, 'try-again': () => { fileSubmitFailure(draftKey, null); void (phase === 'streaming' ? interrupt() : send()); } }}
      dismiss={{ label: close, run: () => fileSubmitFailure(draftKey, null) }}
    />
  ) : stop && handled === 'waiting' ? (
    <p className="tch-note" data-testid="tch-account-waiting">
      {accountAnswer(stop, { ...runsOn, back: false, now }).title}{' '}
      <button type="button" className="tch-textbtn" onClick={() => handleStop(stop.messageId, 'open')}>{CHAT_WORDS.showChoices}</button>
    </p>
  ) : stop && handled !== 'done' ? (
    <ChatNotice
      testId="tch-account"
      tone="wait"
      answer={{
        ...accountAnswer(stop, { ...runsOn, back: backInBox !== null && backInBox === unanswered.latest, now }),
        ...(changes.lock?.kind === 'not-yours'
          ? { why: `${startedBy ?? 'The person who started this chat'} can use another login or another model here.` } : {}),
        doors: stop.by === 'login_failed' ? ['add-login', 'another-login', 'another-model'] : ['another-login', 'another-model'],
      }}
      doors={doors}
      dismiss={{ label: stop.by === 'login_failed' ? close : CHAT_WORDS.wait, run: () => handleStop(stop.messageId, 'waiting') }}
    />
  ) : null;
  const noteAbove = sendAfterChange ? CHAT_WORDS.sendsWhenSaved : changedDuringTurn ? CHAT_WORDS.fromNextMessage : null;

  const compactComposer = composerLayout === 'compact';
  /* What rides with this message, as the phone's ＋ sheet lists it (and counts
     it on ＋). Built only there; off the phone the card draws its own chips. */
  const attachedToTurn: AttachedItem[] = phoneCard ? [
    ...attachments.staged.map((item): AttachedItem => {
      const picture = item.file.type.startsWith('image/');
      return {
        key: `file-${item.id}`,
        icon: picture ? <ComposerIcon name="picture" /> : <KindIcon kind="file" size={16} />,
        name: item.file.name,
        meta: item.phase === 'uploading' ? CHAT_WORDS.uploading
          : item.phase === 'failed' ? item.reason ?? CHAT_WORDS.uploadFailed
          : `${picture ? CHAT_WORDS.picture : CHAT_WORDS.file}, ${fileSize(item.file.size)}`,
        failed: item.phase === 'failed',
        onRemove: () => attachments.remove(item.id),
        ...(item.phase === 'failed' ? { onRetry: () => attachments.retry(item.id) } : {}),
      };
    }),
    ...references.map((item): AttachedItem => ({
      key: `ref-${item.id}`,
      icon: <KindIcon kind={item.kind} size={16} />,
      name: item.title,
      meta: typeWords(getKind(item.kind)).one,
      onRemove: () => removeReference(item.id),
    })),
  ] : [];
  const refusalShown = refusal !== null && !loading && !(compactComposer && refusal === mcpGate.problem);
  /* THE LAST PLACE OF THE ROW (compact: of the field) IS SEND, AND ■ STOP WHILE AN ANSWER
     IS WRITTEN AND THE FIELD IS EMPTY (Esc in the field stops too). With words in it the
     place sends, as Enter does on a laptop, and Stop stands beside it: the server takes the
     next message while it answers this one, and on a phone Return is a new line, so
     otherwise nothing could be sent there until the answer was over.
     Unavailable ≠ invisible: with no interrupt operation on this server the ■ stays,
     disabled with its reason, so a running turn never looks unstoppable by design. */
  const answering = phase === 'streaming';
  const wordsWaiting = answering && draft.trim() !== '';
  const stopButton = (beside: boolean) => (port.interrupt ? (
    <button
      key={beside ? 'beside' : 'last'}
      type="button"
      className="tch-send tch-send--working"
      data-beside={beside || undefined}
      data-testid="tch-send-working"
      aria-label={CHAT_WORDS.stopAnswer}
      title={CHAT_WORDS.stopAnswerKey}
      /* This place may have been Send a moment ago: the second tap of a double tap stops nothing. */
      onClick={() => { if (beside || Date.now() - sentMeanwhileAt.current > DOUBLE_TAP_MS) void interrupt(); }}
    >
      <span className="tch-send__stop" aria-hidden />
    </button>
  ) : (
    <button
      key={beside ? 'beside' : 'last'}
      type="button"
      className="tch-send tch-send--working"
      data-beside={beside || undefined}
      data-testid="tch-send-working"
      aria-disabled="true"
      aria-label={CHAT_WORDS.answering(shownTeammateName)}
      title={CHAT_WORDS.cannotStop}
    >
      <SendMark />
    </button>
  ));
  const sendControl = (
    <>
      {wordsWaiting ? stopButton(true) : null}
      {answering && !wordsWaiting ? stopButton(false) : (
        <button
          key="last"
          type="button"
          className="tch-send"
          aria-label={CHAT_WORDS.send}
          aria-disabled={sendDisabled}
          onClick={() => { if (answering) sentMeanwhileAt.current = Date.now(); void send(); }}
          title={
            refusal
            ?? (attachments.blocked ? CHAT_WORDS.fileNotReady
              : answering ? CHAT_WORDS.sendNext
              : rich.enterSends ? CHAT_WORDS.sendKey : CHAT_WORDS.send)
          }
        >
          <ComposerIcon name="arrowUp" />
        </button>
      )}
    </>
  );

  /* THE BOX, with what stands right over and under it. A chat shows it under its
     messages; Home shows it alone (`onlyBox`). */
  const box = (
    <div className="tch-composer-wrap" data-phase={phase} ref={composerWrapRef}>
      {detail && !newThread ? (
        <>
          <EntityTray
            /* The Graph stage tab. Fleet's tab is absorbed by the
               ledger panel's scope picker (ruling 11); the ?stage=fleet
               address keeps working for links already in the wild. */
            {...(onStageChange ? { onStage: onStageChange, activeStage: stage } : {})}
            /* Always null here by construction: `centre` is
               `centerOverride ?? stagePane`, so reaching this branch
               means BOTH are null and no tab can be the active one. */
            activeEntityId={null}
            onShowChat={onShowChat}
          />
          {/* The ledger names THIS thread's entities, so it waits for this
              thread's read; the tray's tabs are the same for every one. */}
          {openDetail ? (
          <CreatedHereStrip
            /* Replaces the ledger panel's sessions bar (task 01a14a4a):
               the roots this chat made, by kind, as a server fact. Rows
               open in the RIGHT PANEL via the screen's opener (ruling 8),
               never the stage-swap. */
            key={openDetail.summary.rootId}
            chatId={openDetail.summary.rootId}
            spaceId={spaceId}
            reader={createdHere}
            turns={openDetail.turns}
            livenessOf={livenessOf}
            onOpenEntity={onOpenEntity}
            modelLabel={(model) => modelName(model, models.find((entry) => entry.model === model)?.label)}
            request={keepAsked}
          />
          ) : null}
        </>
      ) : null}
      {/* READINESS ONLY, for every thread. The rows are drawn in ＋ and in
          the chip (§10.4); this instance is `headless` so it reports the
          send gate's verdict and renders nothing — mounting it for an
          existing thread is what extends the gate to a selection that
          can now be changed mid-conversation. */}
      <McpPicker
        teamMemberId={shownTeammateId || undefined}
        targetId={aboutId ?? undefined}
        value={mcpSelections}
        onChange={connectors.change}
        onReady={onMcpGate}
        disabled={busy}
        headless
      />
      {/* ONE ANSWER AT A TIME (ChatNotice). What the person just did speaks
          first, then an account that is used up or a login that broke. No
          "Turn stopped · continuable" line (Subhang, 2026-10-18): the box says
          it itself, and sending a message is how anyone continues. */}
      {answerAbove}
      {noteAbove ? <p className="tch-note" role="status" data-testid="tch-note">{noteAbove}</p> : null}
      <ComposerCard
        draft={draft}
        className={compactComposer ? 'tch-composer tch-composer--compact' : 'tch-composer'}
        above={<>
          {/* Why Send is refused, in muted ink inside the card; the same
              words are Send's tooltip. Not while the opening read runs:
              that is a wait, not a reason. */}
          {refusalShown
            ? <p className="tch-refusal" id="tch-compose-refusal" data-testid="tch-compose-refusal">{refusal}</p>
            : null}
          <AttachmentChips attachments={attachments} testId="tch-attachments" list={!phoneCard} />
          {phoneCard ? null : <References items={references} onRemove={removeReference} />}
        </>}
        field={<>
          <textarea
            ref={composer}
            value={draft}
            aria-label="Message the chat agent"
            aria-describedby={refusalShown ? 'tch-compose-refusal' : undefined}
            /* READ-ONLY WHILE OUR WRITE IS IN FLIGHT, NOT DISABLED. A
               disabled field is blurred by the browser, so every Enter
               dropped focus to <body> and the next message needed a
               click back into the box (measured live, 2026-09-26).
               Read-only blocks the same edits and keeps the caret. */
            readOnly={busy}
            /* A page shows the question over the box of a new chat; the box alone asks it itself. */
                placeholder={onlyBox ? CHAT_WORDS.whatShouldItDo(shownTeammateName) : newThread ? CHAT_WORDS.describeIt : CHAT_WORDS.messageTo(shownTeammateName)}
            onKeyDownCapture={(event) => {
              /* Esc in the field is Stop while a turn runs — the same
                 interrupt the ■ button sends. */
              if (event.key === 'Escape' && phase === 'streaming' && port.interrupt && !rich.popover) {
                event.preventDefault();
                event.stopPropagation();
                void interrupt();
                return;
              }
              /* `/build` on an otherwise-empty input selects the mode —
                 on a STARTED thread too, where it sets the next turn's
                 mode through the same door the chip uses. Only a
                 host-pinned mode and a chat without an id still refuse. */
              if (event.key !== 'Enter' || modeLocked || pinnedMode !== undefined) return;
              const slashMode = modeFromSlash(draft);
              if (!slashMode) return;
              event.preventDefault();
              event.stopPropagation();
              chooseMode(slashMode);
              setDraft('');
            }}
            rows={1}
            {...rich.areaProps}
          />
          <TriggerPopover
            popover={rich.popover}
            label={CHAT_WORDS.skills}
            renderOption={(option) => (
              <>
                <span className="ri-popover__name">{`/${option.display}`}</span>
                {option.meta ? <span className="ri-popover__meta">{option.meta}</span> : null}
              </>
            )}
            emptyText={CHAT_WORDS.nothingFound}
            testId="tch-skill-picker"
          />
          {compactComposer ? sendControl : null}
        </>}
        foot={<>
          <AddToTurnMenu
            {...(attach ? { onChooseFiles: attachments.addFiles } : {})}
            search={searchEntries}
            onAddEntry={(entry) => addReference({ id: entry.id, kind: entry.kind, title: entry.title })}
            skills={skillOptions}
            onAddSkill={(skill) => addReference({ id: skill.id as EntityId, kind: 'skill', title: skill.display })}
            has={(id) => references.some((item) => item.id === id)}
            attached={attachedToTurn}
            connectors={connectors.available ? {
              value: CHAT_WORDS.on(connectorsOn.count),
              list: (
                <ChatConnectorsSheet
                  state={connectors}
                  {...(aboutId ? { targetId: aboutId } : {})}
                  {...(shownTeammateId ? { teamMemberId: shownTeammateId } : {})}
                  streaming={thinking}
                  disabled={busy}
                />
              ),
            } : undefined}
          />
          <span className="tch-picks">
            <ComposerSettings
              role={shownRole}
              mode={shownMode}
              onRoleChange={chooseRole}
              who={shownTeammateName}
              request={asked?.what === 'login' ? asked.n : 0}
              thread={<ThreadSettingsFields
                teammates={teammateOptions}
                teammateId={shownTeammateId}
                onTeammateChange={(id) => setTeammateId(id as EntityId)}
                teammatesNote={roster.note}
                projects={projects}
                projectChoice={projectChoice}
                onProjectChange={chooseProject}
                locked={pinned}
                lockedProjectLabel={lockedProjectLabel}
              />}
              login={(onlyThis, closeMenu) => (
                <ChatCredentialPicker
                  port={port}
                  spaceId={spaceId}
                  model={shownModelId}
                  value={shownCredential}
                  onChange={chooseCredential}
                  disabledReason={loginLocked}
                  backendKeyOnly={personalOnly}
                  onAddLogin={() => openSettings('credentials')}
                  look={onlyThis ? 'list' : 'row'}
                  {...(onlyThis ? { onPicked: closeMenu } : {})}
                />
              )}
              helpers={shownRole === 'coordinator' ? {
                value: helperWords(shownTeam, teammates, shownTeammateName),
                picker: (
                  <HelperPicker
                    who={shownTeammateName}
                    team={shownTeam}
                    onChange={chooseTeam}
                    teammates={teammates}
                    models={models}
                    choices={workerChoices}
                    defaultModel={shownModelId || null}
                  />
                ),
              } : undefined}
              {...(openDetail && createdHere?.tag ? { onKeep: () => setKeepAsked((n) => n + 1) } : {})}
              roleLocked={pinnedMode !== undefined ? CHAT_WORDS.craftWay : modeLocked ? CHAT_WORDS.stillStarting : null}
            />
            {/* WHERE THE CHAT WORKS, on the row (task 01a159fa): a choice before
                the first message, and after it a fact, shown when there is a
                project to name. A chat without one says nothing about it here;
                the settings do. */}
            {!phoneCard && (!pinned || activeConfig?.workdirMode === 'project') ? (
              <ProjectChip
                projects={projects}
                projectChoice={projectChoice}
                onProjectChange={chooseProject}
                locked={pinned}
                lockedProjectLabel={lockedProjectLabel}
              />
            ) : null}
            {/* How many connectors are on and ready. Nothing while the chat is on
                the space's own with none on; a phone has them behind ＋. */}
            {phoneCard ? null : (
              <ConnectorsChip
                state={connectors}
                on={connectorsOn}
                {...(aboutId ? { targetId: aboutId } : {})}
                {...(shownTeammateId ? { teamMemberId: shownTeammateId } : {})}
                streaming={thinking}
                disabled={busy}
              />
            )}
          </span>
          <span className="ri-foot-gap" aria-hidden />
          {phaseLabel(phase) ? <span className="tch-phase" role="status">{phaseLabel(phase)}</span> : null}
          {jevShown && !phoneCard && chatJev.entry ? <span className="tch-jev" data-testid="tch-jev">{chatJev.entry}</span> : null}
          <ModelEffortPicker
            key={picksScope}
            label="Chat model"
            testId="tch-model"
            className="tch-pick--model"
            models={models}
            choices={modelChoices}
            short={shortModels}
            value={shownModelId}
            onChange={chooseModel}
            effort={effort}
            onEffortChange={chooseEffort}
            saving={changes.saving === 'settings'}
            request={asked?.what === 'model' ? asked.n : 0}
            onOpenSettings={() => openSettings('models')}
            {...(changes.lock ? {
              disabled: true,
              disabledReason: lockWords(changes.lock, startedBy),
              ...(changes.lock.kind !== 'still-starting' && doors['new-chat'] ? { lockedDoor: { label: doorWord('new-chat'), run: doors['new-chat'] } } : {}),
            } : {})}
          />
          {compactComposer ? null : sendControl}
        </>}
      />
      {/* On a phone the row is full with the words of three controls, so this one stands under the box. */}
      {jevShown && phoneCard && !onlyBox && chatJev.entry ? <div className="tch-jev tch-jev--under" data-testid="tch-jev">{chatJev.entry}</div> : null}
      {newThread && shownMode === 'orchestrate' ? (
        <CrewPanel
          who={shownTeammateName}
          crew={crew}
          onChange={setCrew}
          teammates={teammates}
          models={models}
          choices={workerChoices}
          permission={permission}
          onPermissionChange={setPermissionChoice}
          policy={policy}
          onPolicyChange={setPolicy}
          skills={(skillOptions ?? []).map((skill) => ({ id: skill.id, label: skill.display }))}
          searchMemories={searchMemories}
        />
      ) : null}
    </div>
  );
  if (onlyBox) {
    return (
      <div
        className="tch-root tch-root--box"
        data-testid="chat-box"
        /* Quiet until somebody begins: the choices are there, in a low voice. */
        data-begun={draft.trim() !== '' || references.length > 0 || attachments.staged.length > 0 || undefined}
      >
        {box}
      </div>
    );
  }

  return (
    <main
      className={`tch-root${soloConversation ? ' tch-root--solo' : ''}`}
      data-testid="chat-home-screen"
      data-solo={soloConversation || undefined}
    >
      {/*
        THE NAVIGATION AXIS (task 01a006f8, generalized by task 01a00932).
        This panel is the full inventory AND the only selector, as one ROOT
        column: the chat threads, or ONE collection kind's list — every kind
        the registry offers (R3), picked through the header's kind cell,
        its menu, or the icon rail beside this column (R4: one selection,
        two views of it).
        Switching the root is BROWSING — it re-lists this column only (D6);
        clicking a row is SELECTING — it puts that entity in region B (D7).
        The header's creates (the labeled buttons and the cell's ＋) are the single
        exception to D6: each takes region B AND switches this column to its
        own root (D10).

        NO COUNTS ON THE ROOT LABELS (D16): the only number obtainable is
        "how many are loaded", which would read as a total — absent ≠ zero.

        UNREAD IS NOT DRAWN, AND ITS ABSENCE IS THE HONEST STATE. The ruling
        puts unread state in this panel and nowhere else; what it could not
        know is that no per-conversation unread exists to put here.
        `ChatThreadSummary` has no unread field, the only per-viewer unseen
        the server exposes is KIND-level (`KindCounts.unseen` from
        `spaces.counts`), and `unreadCount` belongs to `channel` ENTITIES,
        which these threads are not. The `read_marks` table can express it —
        nothing writes or reads it per thread yet.

        So the work is a server change (a per-thread unseen read plus a
        mark-read write on open), not a relocation of state that already
        exists, and it is deliberately NOT done here: a dot rendered against
        no measurement would be the fabricated zero this codebase refuses
        everywhere else — the same reason the tab bar's bell carries no count.
        When it lands, the accepted default is that the cold-start auto-open
        marks read like any other open.
      */}
      {/* SOLO: the column is the host's (Craft's pane-header picker). It is
          not rendered hidden — a hidden `role="tab"` list and a second
          searchbox would still be in the a11y tree, offering a keyboard user
          a selector the screen no longer honours. Not mounting it also keeps
          the `id` below unique, which is the property the comment there
          depends on.

          `id` is what Home's column-A separator points `aria-controls` at
          (task 01a00ac2). Only ever one of these mounts at a time — the
          solo-hero arrangement hides this column rather than mounting a
          second grid — so the id stays unique. */}
      {soloConversation ? null : (
      <aside id="home-view-list" className="tch-sidebar" aria-label="Tasks, chats and sessions">
        {/* The list selector needs a host-supplied list. Standalone chat
            has its own conversation history and no other roots to browse. */}
        {kindCell ? (
          <ListRootHeader
            rootsLabel="Home roots"
            cell={kindCell}
            cellActive={!onChatsRoot}
            onSelectCell={setRoot}
            onCreate={bornByComposer(kindCell.kind) ? startNewChat : onNewEntity}
            createUnavailable={bornByComposer(kindCell.kind) ? null : newEntityUnavailable}
            options={rootKindOptions}
            currentKind={root}
            onPickKind={setRoot}
            {...(onCreateKind
              ? {
                  onCreateKind: (kind: string) =>
                    bornByComposer(kind) ? startNewChat() : onCreateKind(kind),
                }
              : {})}
            createKindUnavailable={(kind) =>
              bornByComposer(kind) ? null : (createKindUnavailable?.(kind) ?? null)
            }
          />
        ) : <h2 className="tch-sidebar__title">Conversations</h2>}
        {/* These open new work. Keep them distinct from list navigation so
            keyboard users can browse without accidentally creating anything. */}
        <div className="tch-view-chooser" role="group" aria-label="Create">
          {quickKinds.map(({ kind, labelPlural }) => {
            const chat = bornByComposer(kind);
            const label = quickBirthLabel(kind);
            const refusal = chat ? null : onCreateKind ? createKindUnavailable?.(kind) : {
              cause: `Creating ${labelPlural.toLowerCase()} isn’t wired on this surface`,
              remedy: 'Open the workspace to create one',
            };
            const reason = refusal ? `${refusal.cause} — ${refusal.remedy}` : undefined;
            return (
              <button
                key={kind}
                type="button"
                data-quick-kind={kind}
                aria-label={label}
                aria-disabled={refusal ? true : undefined}
                aria-description={reason}
                title={reason ?? label}
                onClick={() => {
                  if (refusal) return;
                  if (chat) startNewChat();
                  else onCreateKind?.(kind);
                  if (onRoot || renderRootList) setRoot(kind);
                }}
              >
                <KindIcon kind={kind} size={16} />
                {label}
              </button>
            );
          })}
        </div>
        {onChatsRoot ? (
          <input
            type="search"
            className="tch-find"
            placeholder="Find a conversation…"
            aria-label="Find a conversation — filters what is already loaded"
            title="Filters the conversations already loaded here; this is not a server search"
            value={findQuery}
            onChange={(event) => setFindQuery(event.target.value)}
          />
        ) : null}
        {hostedList != null ? (
          /* The workspace's own EntityListPanel, given the root's space —
             tree, tiles, lifecycle tiers, sort and search are all its own. */
          <div className="tch-panel-host" data-testid="tch-hosted-list">
            {hostedList}
          </div>
        ) : !onChatsRoot ? (
          /* A kind root with no hosted list: the tab-era built-in rows are
             retired, so the honest state is a refusal, never a blank. */
          <p className="tch-hollow">This list isn’t wired on this surface.</p>
        ) : (
        <div className="tch-thread-list">
          {loading ? (
            <p className="tch-hollow">Reading conversations…</p>
          ) : null}
          {!loading && threadGroups.length === 0 ? (
            <p className="tch-hollow">
              {findQuery.trim()
                ? 'Nothing loaded here matches.'
                : 'No conversations yet. Start with the composer.'}
            </p>
          ) : null}
          {port.threadListUnavailableReason ? (
            <p className="tch-thread-refusal">{port.threadListUnavailableReason}</p>
          ) : null}

          {onChatsRoot
            ? threadGroups.map((group) => (
                <div key={group.label} className="tch-group" role="group" aria-label={group.label}>
                  <span className="tch-group__label">{group.label}</span>
                  {group.rows.map((thread) => withChatSubject(thread, onOpenEntity, (
                    <button
                      type="button"
                      key={thread.rootId}
                      className="tch-thread"
                      /* D9: honest only while the chat occupies B. */
                      data-active={
                        (chatOccupiesCenter && thread.rootId === selectedRootId) || undefined
                      }
                      onClick={() => {
                        /* D7: selecting a chat puts the conversation in B. */
                        chooseRoot(thread.rootId);
                        onShowChat?.();
                        onThreadSelected?.(thread.rootId);
                      }}
                    >
                      <span className="tch-thread__title">
                        {thread.state === 'streaming' ? (
                          <span className="tch-thread__live" title="Agent is working" aria-label="Agent is working" />
                        ) : null}
                        {thread.title}
                      </span>
                      {/* NO PREVIEW LINE. `listThreads` has no message body to
                          preview — `real-port` fills `preview` from the very
                          same root title (F4), so the second line was the first
                          line again, in grey, on every real row. A duplicate
                          costs a row of height and reads as a rendering bug.
                          Craft's picker already lists title + meta only; this
                          makes the two conversation lists one shape. */}
                      <span className="tch-thread__meta">
                        <EntityAttentionChip entity={{ id: thread.rootId }} compact />
                        <span>{roleSpec(roleOfMode(thread.config.mode)).word}</span>
                        <span>{thread.config.teammateLabel}</span>
                        <span aria-hidden>·</span>
                        {/* The catalog's words, not the wire's: the real port
                            fills `modelLabel` with the raw model id (R8). */}
                        <span>{models.find((model) => model.model === thread.config.model)?.label ?? thread.config.modelLabel}</span>
                        <Timestamp at={thread.updatedAt} />
                      </span>
                    </button>
                  )))}
                </div>
              ))
            : null}
        </div>
        )}
        {slots && (
          <footer className="tch-sidebar__foot">
            {slots.total >= UNCAPPED_SESSION_TOTAL ? (
              /* An uncapped node reports int4-max as its total (the spawn
                 guard has no word for "unlimited" — execution-handlers.ts,
                 UNLIMITED_SESSION_CAP). A fraction of a sentinel reads as
                 "9/2147483647"; the honest render is the used count alone. */
              <div className="tch-slots" title={`${slots.used} node session slots in use — this node has no session cap`}>
                <span className="tch-slots__label">session slots</span>
                <span className="tch-slots__nums">{slots.used} in use · no cap</span>
              </div>
            ) : (
              <div
                className="tch-slots"
                title={`${slots.used} of ${slots.total} node session slots in use`}
              >
                <span className="tch-slots__label">session slots</span>
                <span className="tch-slots__bar" aria-hidden>
                  <span
                    className="tch-slots__fill"
                    style={{ width: `${slots.total > 0 ? Math.min(100, (slots.used / slots.total) * 100) : 0}%` }}
                  />
                </span>
                <span className="tch-slots__nums">{slots.used}/{slots.total}</span>
              </div>
            )}
          </footer>
        )}
      </aside>
      )}

      {/*
        REGION B — the selection (D5/D7), REVISED by the Cockpit ruling
        2026-08-18: the STAGE swaps, the control panel does not. When a task
        or session is selected the host hands `centerOverride`, and the Fleet
        and Graph stages resolve here (`stage`); either renders
        in the TRANSCRIPT's place while the transcript stays MOUNTED but
        hidden (D8's reason survives — unmounting would tear down a streaming
        thread) — and the composer + entity tray keep their bottom berth, so
        the way back (the tray's Chat tab, Esc) is always on screen.
      */}
      <section
        className="tch-conversation"
        aria-label="Conversation"
        /* The new-conversation state centres greeting + composer as one
           invitation (ref mockup 02); an open thread pins the composer to
           the bottom. Layout only — the CSS pair reads this. */
        data-empty={composerCentred || undefined}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || centre == null || event.defaultPrevented) return;
          event.preventDefault();
          /* Esc leaves WHATEVER holds the stage (see `leaveStage`). */
          leaveStage();
        }}
      >
        {/* ENTITY HELP (form 01a0e7d3): the (?) beside a kind name in the
            column's header opens that kind's page OVER REGION B ONLY — this
            section, which is `position: relative` for it — so the list beside
            it stays usable while the page is open. Its Esc is stopped inside
            the overlay, so it never doubles as `leaveStage`. */}
        <EntityHelpOverlay />
        {/* NOT IN SOLO MODE. Solo means the HOST drew the thread column as its
            own header — a design's chat pane thread picker prints this exact title one
            row above — so rendering it again spends 57px restating what the
            viewer just read, and the fallback line ("Work with your graph from
            one place") is a caption for a chooser that solo does not have.
            Full Chat Home keeps the header: there the title lives nowhere else
            on screen, since the thread LIST names threads, not the open one.
            The teammate is not lost — the picker's meta line carries it.

            NOT WHILE SOMETHING ELSE HOLDS THE STAGE EITHER (user report
            2026-08-19, task 01a017d3). The header names the CONVERSATION, and
            with an entity panel or a stage in region B the conversation is not
            what is on screen — so `New conversation · Work with your graph from
            one place` sat above a running terminal, captioning a surface it has
            nothing to do with. It is the chat's chrome; it belongs to the chat.
            (The rest of the chat's chrome around region B — the tray and the
            composer — is a separate open ruling on the same task.) */}
        {soloConversation || centre != null ? null : (
          <header className="tch-conversation__head">
            <div className="tch-title">
              {/* Never the OUTGOING thread's title while the incoming one is
                  read (`openDetail`): its own row names it from the first frame
                  (D26). Empty only for a chat being born, whose stand-in has no
                  title yet (D22 §4). */}
              <strong>{openDetail?.summary.title ?? selectedRow?.title ?? (selectedRootId === null ? 'New conversation' : '')}</strong>
              {activeConfig && <span>with {activeConfig.teammateLabel}</span>}
            </div>
            {/* THE `about` RELATION, where the conversation is (Wave 2).

                A chat's subject is an edge, and until now nothing drew it: a
                craft chat and a bare Home chat looked identical, and the one
                fact that distinguished them lived only in the graph. It is a
                CHIP rather than a word so the subject is reachable — the whole
                point of the relation is that it names something you can open.

                Drawn from `summary.aboutId`, which `readThread` fills for the
                chat actually on screen. The LIST does not carry it (see
                `ChatThreadSummary.aboutId`), so this renders once a thread is
                open and never flickers a wrong subject in from a stale row. */}
            {openDetail?.summary.aboutId ? (
              <div className="tch-about" data-testid="chat-about-relation">
                <span className="tch-about__word">about</span>
                <EntityChip
                  refInfo={{ id: openDetail.summary.aboutId }}
                  resolve={resolveEntity}
                  onOpen={onOpenEntity}
                />
              </div>
            ) : null}
            {/* BRIDGED FROM (§4.5): the chip names the provider conversation
                this chat answers, and opens the bridge. */}
            {openDetail?.summary.bridgedFrom ? (
              <BridgedFromChip bridged={openDetail.summary.bridgedFrom} onOpen={onOpenEntity} />
            ) : null}
            {/* THE CONTEXT NUMBER (Chat Context), read above. */}
            {openContext ? <ChatContextNumber context={openContext} stale={openContextStale} /> : null}
          </header>
        )}

        {centre != null ? (
          <section
            ref={centreRef}
            className="tch-center"
            aria-label="Selection"
            data-testid="tch-center-override"
            /* Focusable as a landing point, never a tab stop (see below). */
            tabIndex={-1}
          >
            {centre}
          </section>
        ) : null}
        <div
          ref={transcriptRef}
          className="tch-transcript"
          data-turn-phase={turnInProgress?.phase}
          aria-live="polite"
          data-hidden={centre != null ? 'true' : undefined}
          hidden={centre != null || undefined}
          /* Not a tab stop — only where "Jump to latest" puts focus back, so a
             keyboard reader is not dropped to <body> when the pill unmounts. */
          tabIndex={-1}
          /* THE READER'S INTENT, recorded on every scroll. Scrolling up to read
             back opts out of following a streaming answer; coming back within
             the tolerance opts straight back in. */
          onScroll={onTranscriptScroll}
        >
          {loadError ? (
            <div className="tch-unread">
              <Notice title={loadError.title} actions={[{ label: CHAT_WORDS.tryAgain, run: () => setAttempt((n) => n + 1) }]}>
                <Details>{detailsOf(loadError.error)}</Details>
              </Notice>
            </div>
          ) : selectedRootId !== null && detail?.summary.rootId !== selectedRootId ? (
            // Never render one thread's transcript under another thread's
            // selection; a matching transcript stays up through a same-thread
            // reload so fast reads cannot flicker. What stands in for the
            // incoming thread while it is read is the thread ITSELF — see
            // `ThreadOpening`.
            <ThreadOpening
              summary={threads.find((thread) => thread.rootId === selectedRootId) ?? null}
            />
          ) : detail ? (
            <>
              {/* THE GRAPH IS NOT HERE ANY MORE (Cockpit ruling 2026-08-18).
                  It was a strip wedged above the first turn, competing with
                  the conversation for vertical space and needing a second,
                  fullscreen way to be big. It is a STAGE now — one drawing in
                  region B, reached from the tray, addressed by `?stage=graph`. */}
              <LedgerHostProvider key={detail.summary.rootId} resolveEntity={resolveEntity} readEntity={readEntity} livenessOf={livenessOf} models={models}>
              {detail.olderCursor && port.readOlderTurns ? (
                <div className="tch-older" data-testid="tch-older">
                  <button type="button" className="tch-older__button" onClick={loadOlder} disabled={loadingOlder}>
                    {loadingOlder ? CHAT_WORDS.readingEarlier : CHAT_WORDS.earlier}
                  </button>
                  {olderError ? <div role="alert">{CHAT_WORDS.earlierUnread} <Details>{olderError}</Details></div> : null}
                </div>
              ) : null}
              {detail.turns.map((turn) => (
                <ChatTurn
                  key={turn.messageId}
                  turn={turn}
                  mode={detail.summary.config.mode}
                  pending={turn.messageId === pendingTurnId}
                  live={turn.messageId === liveMessageId}
                  {...(unanswered.all.has(turn.messageId) ? {
                    unanswered: turn.messageId === unanswered.latest && turn.messageId !== backInBox && turn.body
                      ? { putBack: () => putBack(turn.body) } : {},
                  } : {})}
                  {...(rereadFailed === detail.summary.rootId && turn === lastAnswer ? { readAgain } : {})}
                  {...(turn.messageId === stoppedTurnId ? { stopped: true } : {})}
                  viewerId={viewerId}
                  onOpenEntity={onOpenEntity}
                  resolveEntity={resolveEntity}
                  suppressEntityIds={ownMessageIds}
                  assetHref={assetHref}
                  toolNote={toolNote}
                  /* One fold for the whole thread (cached on the turns array),
                     so a transition's from-side and a create's parent survive
                     turn boundaries — the same model the sticky projection
                     will render. */
                  ledger={turn.parts.length ? ledger : undefined}
                />
              ))}
              {shellTurn ? (
                <ChatTurn
                  key="agent-turn-shell"
                  turn={shellTurn}
                  mode={detail.summary.config.mode}
                  pending
                  live
                  testId="chat-turn-shell"
                  viewerId={viewerId}
                />
              ) : null}
              </LedgerHostProvider>
              {/* THE LIVE STATUS ROW (lane 2), sticky under the last turn, and
                  the way back to it for a reader who scrolled up. It replaces
                  the wait row that only ever said "Agent is thinking…" — the
                  row now says what the agent is doing, for how long, and how
                  long it has been quiet, in every phase of the turn. */}
              <TranscriptDock
                turn={turnInProgress}
                parts={liveParts}
                labels={ledger?.labels}
                away={follow.away}
                unseen={follow.unseen}
                onJump={follow.jumpToLatest}
              />
            </>
          ) : loading || startingThread ? (
            /*
             * ── THE WELCOME IS A CLAIM, AND FOR TWO WAITS IT WAS A FALSE ONE ──
             *
             * This arm used to fall straight through to the greeting, which
             * says "New conversation" — an assertion about the space, not a
             * shrug. It was drawn in two states where nobody had established
             * it, and on a phone, where this screen IS the app's front door,
             * both are the first thing the reader sees.
             *
             * `loading` — the opening `listThreads`/`listTeammates` read. Cold
             * start auto-opens the most recent conversation, so the honest
             * answer during that read is "I do not know yet"; the greeting
             * announced an empty space and was then replaced by a conversation
             * that existed the whole time. The only thing that ever covered
             * this read was the SIDEBAR's "Reading conversations…" line, and
             * solo hosts (the phone, Craft) do not mount the sidebar at all —
             * so on exactly the surface with the slowest connection there was
             * no loading state whatsoever.
             *
             * `startingThread` — `posting-root` and `configuring`, the two
             * round trips a first message costs. `thinking` cannot cover them:
             * it is gated on `detail !== null` (it has to be — `showThinking`
             * reads the turns), and a thread being born has no detail yet. So
             * the reader pressed Send on the one screen state where pressing
             * Send is the whole point and watched the greeting sit there.
             *
             * Reported together on task 01a01c3f as "some loaders state
             * mangemetn, loader coming up in the correct time".
             */
            <div className="tch-wait tch-wait--solo" role="status" data-testid="chat-home-loading">
              <WaitMark />
              {startingThread ? CHAT_WORDS.starting : CHAT_WORDS.openingChats}
            </div>
          ) : (
            newThreadIntro != null ? (
              <div className="tch-welcome tch-welcome--host">{newThreadIntro}</div>
            ) : (
            <div className="tch-welcome">
              {/* On a phone the page has its name in the top, as its first heading. */}
              {phoneCard ? <h2>{CHAT_WORDS.whatShouldItDo(shownTeammateName)}</h2> : <h1>{CHAT_WORDS.whatShouldItDo(shownTeammateName)}</h1>}
            </div>
            )
          )}
        </div>

        {/* THE BOTTOM BERTH IS THE CHAT'S, AND ONLY THE CHAT'S (user report
            2026-08-19, task 01a017d3 — amending the 2026-08-18 Cockpit ruling
            that gave this berth to region B as a whole).

            Nothing of the chat is drawn while an entity panel or a stage holds
            region B. Not the header above, not the composer, and — the part
            this supersedes — NOT THE TRAY EITHER. The first pass kept the tray
            as the way back, reasoning that one ~36px row is cheap. The user's
            answer, seeing it: `why still the chat, fleet, graph is showing at
            the bottom`. Cheap is not the test. The panel is what you opened,
            and a row of another surface's tabs pinned under it is that other
            surface still framing it.

            THE WAY BACK SURVIVES WITHOUT A DOCKED ROW: `Escape` (handled on
            this section), the panel's own ✕, and picking anything in column A.
            None of them cost the panel a pixel.

            The consequence for a STAGE (Fleet/Graph) is sharper than for an
            entity panel — a stage has no ✕ of its own, so Escape and column A
            are the whole exit. Flagged to the user with the change rather than
            quietly softened, because a hidden third case is how a ruling gets
            re-litigated a week later. */}
        {centre != null ? null : box}
      </section>
    </main>
  );
}


/** "412 KB" — the size line under a staged file in the ＋ sheet. */
function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/* -- the two waiting marks -------------------------------------------------

   Both are the tm8 figure-8 from `kit/RibbonMark`, and both are DECORATIVE:
   every site that mounts them already carries the words — `role="status"` on
   the transcript rows, `aria-label` on the send button — so the mark adds
   nothing a reader needs and the `aria-hidden` wrapper keeps it from adding
   noise it does not need either. Same reason `BootLoader` wraps it.

   NOT `BootLoader`. That component's own header scopes it to boot and says so;
   it is a centred column with a label under a 120px mark, which is neither of
   these shapes. What is shared is the mark, so the mark is what is reused.

   WHY THESE ARE THE TWO SURFACES THAT GET IT, and the neighbours do not:

     - `.tch-thread__live` in the sidebar stays a pulsing dot. It marks a row
       as live; it is a STATUS, not a wait, and there is one per streaming
       thread — the one place in this file where marks would multiply.
     - `Reading conversations…` in the sidebar stays plain text. The list it
       is waiting on has known geometry, which is skeleton territory, not
       this (`panels/detail/PanelStates.tsx`).

   The two below are the honest cases: a turn that is pending, and a
   transcript being read. Neither has a shape to be true to until it arrives —
   the same argument `BootLoader` makes for boot. */

/** SEGMENT BUDGETS, measured rather than guessed — see `gate-evidence/`. */
const WAIT_SEGMENTS = 60;
const SEND_SEGMENTS = 44;

/** The transcript's wait row: pending turn, or a conversation being read. */
function WaitMark() {
  return (
    <span className="tch-wait__mark" aria-hidden>
      <RibbonMark className="tch-wait__ribbon" segments={WAIT_SEGMENTS} />
    </span>
  );
}

/**
 * The send button's working state. Smaller, and on a brand-filled ground, so
 * it takes its ink from `--pn-ribbon-ink` — set on the button in chat-home.css
 * because a brand mark on a brand button is an invisible one.
 */
function SendMark() {
  return (
    <span className="tch-send__mark" aria-hidden>
      <RibbonMark className="tch-send__ribbon" segments={SEND_SEGMENTS} />
    </span>
  );
}

/**
 * ── THE CONVERSATION YOU JUST OPENED, WHILE ITS TURNS ARE STILL BEING READ ──
 *
 * Reported by Subhang as "loading a chat flickers the entire page". The arm
 * this replaces drew one centred wait row and nothing else, and the reasoning
 * for it was sound as far as it went: one thread's turns must never be shown
 * under another thread's selection, so the outgoing transcript has to go. What
 * it missed is that ON A PHONE THE TRANSCRIPT IS THE PAGE. Desktop hides the
 * cost because the transcript is one column of three and the other two hold
 * still; at 390px the whole surface collapses to a wait mark and refills, and
 * that collapse-and-refill IS the flicker.
 *
 * ── WHY THIS IS NOT THE OUTGOING TRANSCRIPT, HELD AND DIMMED ───────────────
 *
 * That was the first thing considered and it is the wrong trade. Dimming does
 * not change WHOSE words are on the page: the drawer's ✓ has already moved,
 * the header already names the new conversation, and the paragraphs underneath
 * would still be the old one's. A reader who taps a thread and reads the reply
 * that is sitting there has been told something false, and no amount of opacity
 * un-tells it. `inert` and `aria-hidden` would make it unreachable and unheard,
 * which fixes the interaction and leaves the lie.
 *
 * ── SO WHAT STANDS HERE IS THE SHAPE OF THE THREAD BEING OPENED ───────────
 *
 * `listThreads` has already been read — it is what the drawer's rows ARE — so
 * the incoming thread's `replyCount` is in hand before `readThread` is even
 * called. That is enough to lay out the turns that are coming: placeholder
 * rows, sided the way the real ones will be sided, spaced the way the real
 * ones are spaced, starting where the real ones start. The page keeps its
 * shape through the swap instead of collapsing to a centred mark and refilling
 * from the top, which is the collapse-and-refill the reporter saw.
 *
 * The invariant is not weakened, it is made trivial: nothing of the outgoing
 * thread survives this arm, so there is no arrangement of it that could show
 * one thread's transcript under another thread's selection.
 *
 * ── WHY IT DOES NOT NAME THE THREAD, THOUGH IT COULD ──────────────────────
 *
 * The summary carries a title and a preview and both are true here, so the
 * first draft printed them at the head of the skeleton. It was wrong for a
 * reason worth recording: THE TITLE ALREADY LIVES ON THIS SCREEN. The thread
 * column's row carries it, and on the phone the drawer row the reader just
 * tapped carried it. A second copy inside the transcript puts the same string
 * in two places for the duration of every read — which made twenty-one
 * existing assertions on this screen ambiguous overnight, and that ambiguity
 * is the honest signal, not the test-fixture inconvenience: a reader looking
 * at two identical titles cannot tell which one is the conversation. The
 * skeleton's job is the SHAPE. Naming is the header's job and the row's.
 *
 * CAPPED AT SIX ROWS, and the cap is not cosmetic: `replyCount` on a long
 * thread is in the hundreds, and a skeleton taller than the viewport reserves
 * height for content that will be scrolled past anyway while costing a paint.
 * FLOORED AT TWO, so a one-reply thread still gets a shape rather than a bare
 * line — and a thread reached by address before `listThreads` returned has no
 * summary at all, which is what the default stands in for.
 *
 * `data-testid` and `role="status"` are the ones the old row carried, kept
 * deliberately: `ChatHomeScreen.stability.test.tsx` and `wait-marks.test.tsx`
 * both watch this arm appear and disappear, and that is exactly the fact that
 * has not changed. Only what it looks like has.
 */
function ThreadOpening({ summary }: { summary: ChatThreadSummary | null }) {
  const rows = Math.min(Math.max(summary?.replyCount ?? 3, 2), 6);
  return (
    <div className="tch-opening" role="status" data-testid="chat-detail-loading">
      <div className="tch-wait tch-opening__wait">
        <WaitMark />
        {CHAT_WORDS.openingChat}
      </div>
      {/* ARIA-HIDDEN, because a skeleton is a promise about layout and not
          content. A screen reader is told "Reading this conversation…" by the
          row above and nothing else; announcing six empty boxes would be noise
          standing in for the very thing that has not arrived. */}
      <div className="tch-opening__rows" aria-hidden>
        {Array.from({ length: rows }, (_, index) => (
          <div
            key={index}
            className="tch-opening__row"
            data-role={index % 2 === 0 ? 'user' : 'assistant'}
          >
            <span className="tch-opening__line" />
            <span className="tch-opening__line tch-opening__line--short" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** The server's "no cap" sentinel: an uncapped node saturates its session cap
 *  at int4 max because the spawn guard cannot express "unlimited"
 *  (`UNLIMITED_SESSION_CAP`, server execution-handlers.ts). A total at or
 *  above it is a sentinel, not a measurement — never a denominator. */
const UNCAPPED_SESSION_TOTAL = 2_147_483_647;

/**
 * Day buckets in the VIEWER's local time — Today, Yesterday, then Earlier —
 * the same grouping the merged column drew, applied to the thread list.
 */
function phaseLabel(phase: ComposerPhase): string {
  switch (phase) {
    case 'posting-root':
    case 'posting-turn': return CHAT_WORDS.sending;
    case 'configuring': return CHAT_WORDS.starting;
    // Streaming is announced by the send button itself (the working loader),
    // not by a second label fighting the pinned chip for the same row.
    case 'streaming': return '';
    // That an answer was stopped stands under the answer (`TurnEnd`).
    default: return '';
  }
}

/**
 * The error a turn ended with, from its not-yet-pruned deltas and its merged
 * parts; `null` for a turn that ended cleanly.
 *
 * JUDGED BY ITS LAST ATTEMPT. One agent message can hold TWO terminal `done`
 * parts: a turn whose `complete_chat_turn` did not land after its first done
 * is re-claimed when its lease expires and re-run into the SAME message, seq
 * continuing (live: turn 01a0d439, done at seq 18, then seq 19–34 fifty
 * minutes later). Only the parts after the previous done belong to the
 * attempt that just ended — the first done describes an attempt that is over.
 */
function turnFailureOf(
  messageId: EntityId,
  frames: readonly ChatTurnFrame[],
  detail: ChatThreadDetail | null,
): string | null {
  const bySeq = new Map<number, ChatThreadDetail['turns'][number]['parts'][number]>();
  for (const part of detail?.turns.find((candidate) => candidate.messageId === messageId)?.parts ?? []) {
    bySeq.set(part.seq, part);
  }
  for (const frame of frames) {
    if (frame.type === 'chat.turn.delta' && frame.messageId === messageId) {
      bySeq.set(frame.seq, { ...frame.part, seq: frame.seq });
    }
  }
  const ordered = [...bySeq.values()].sort((a, b) => a.seq - b.seq);
  const dones = ordered.flatMap((part, index) => (part.kind === 'done' ? [index] : []));
  const last = dones.length > 0 ? dones[dones.length - 1]! : -1;
  const previous = dones.length > 1 ? dones[dones.length - 2]! : -1;
  const attempt = ordered.slice(previous + 1, last < 0 ? undefined : last + 1);
  const error = [...attempt].reverse().find((part) => part.kind === 'error');
  const message = error?.kind === 'error' ? error.message : 'The turn failed.';
  /* The terminal `done` part names HOW the attempt ended; when it carries a
     reason it is the authority. Without one (an older node), an error part in
     the same attempt is the tell. */
  const done = last < 0 ? undefined : ordered[last];
  if (done?.kind === 'done' && done.reason !== undefined) return done.reason === 'error' ? message : null;
  return error ? message : null;
}

/** The transcript shows a pulse whenever work is pending but nothing visible is
 *  arriving yet — a queued post, or a streaming turn whose assistant message
 *  has produced no parts. Once parts render, the stream itself is the signal. */
function showThinking(phase: ComposerPhase, detail: ChatThreadDetail): boolean {
  if (phase === 'posting-root' || phase === 'configuring' || phase === 'posting-turn') return true;
  if (phase !== 'streaming') return false;
  const last = detail.turns[detail.turns.length - 1];
  return !last || last.role !== 'assistant' || projectTurnParts(last.parts).length === 0;
}

/**
 * WHICH turn the pulse is standing in for — by identity, never by position.
 *
 * A claimed turn's placeholder and an ordinary message a teammate posted into
 * this thread are INDISTINGUISHABLE on the wire: `role` is derived purely from
 * `author.isAgent`, and `MessageView.parts` is omitted entirely when a message
 * has none, so neither carries a mark saying "I am a chat turn". Position
 * cannot stand in for identity either — the composer stays open during
 * `streaming`, so a later user message can sit after the placeholder, and the
 * placeholder is then no longer the last row.
 *
 * Cardinality does not stand in for it either: a thread can already hold a
 * silent teammate message, which is then the only silent assistant on screen.
 * Nor does arrival: "absent from the rows THIS TAB had rendered" is not the
 * server's ordering, so a teammate message that lands between our post and the
 * claim — or one that was durable all along and unseen here, since this screen
 * never subscribes to ordinary message additions — is equally new to us.
 *
 * The wire marker now exists and is asked FIRST: migration 133 lets
 * `messages.list` project `chat_turns.agent_message_id` as
 * `MessageView.turnInFlight`, so a marked, partless assistant row is the
 * claimed turn by the server's own record — on any read, including a reload
 * or thread switch mid-turn where this tab has no snapshot.
 *
 * The body sentinel stays as the FALLBACK for reads that predate the marker
 * (a detail cached before this shipped). `createAgentMessage`
 * (`server/src/chat/orchestrator.ts:369`, pinned by `chat-storage.pg.test.ts`)
 * writes exactly this body when it claims a turn. Matching it is a heuristic
 * and it is deliberately the one whose failure is BOUNDED: the worst it can do
 * is hide an ordinary message whose entire content is that same sentence,
 * rather than arbitrary teammate content. If the server ever changes the
 * string, suppression stops and the redundant bubble comes back — a blemish,
 * not data loss. That is the safe direction to fail in.
 *
 * For the fallback, arrival and cardinality still gate on top: only rows new
 * to us, and only when exactly one qualifies. With NO snapshot — a reload or
 * a thread switch mid-turn — the fallback suppresses nothing and only the
 * marker can.
 *
 * Candidacy asks for zero STORED parts, not zero rendered ones: a turn that
 * stored only `done` draws nothing but is plainly finished, and is not what a
 * pulse stands in for. (The body fallback still asks the projection — there
 * the question is whether anything was drawn.)
 *
 * During the posting phases the pulse is announcing OUR OWN write, not any
 * turn on screen, so it stands in for nothing and suppresses nothing.
 */
function claimedSilentTurnId(
  phase: ComposerPhase,
  detail: ChatThreadDetail,
  preTurnIds: ReadonlySet<string> | null,
): EntityId | null {
  if (phase !== 'streaming') return null;
  const marked = detail.turns.filter(
    (turn) => turn.role === 'assistant' && turn.turnInFlight === true && turn.parts.length === 0,
  );
  if (marked.length === 1) return marked[0]!.messageId;
  if (preTurnIds === null) return null;
  const silent = detail.turns.filter(
    (turn) =>
      turn.role === 'assistant' &&
      turn.parts.length === 0 &&
      turn.body === CLAIMED_TURN_BODY &&
      !preTurnIds.has(turn.messageId),
  );
  return silent.length === 1 ? silent[0]!.messageId : null;
}

/** The stand-in id a new chat's transcript carries until `chat.start` acks. */
const OPTIMISTIC_CHAT_PREFIX = 'optimistic-chat:';

/** The phases in which the agent's turn is still coming — the shell stands. */
const SHELL_PHASES = new Set(['sending', 'waiting', 'streaming', 'stopping']);

/** The agent turn shell: the chat's own teammate, no body, no parts. */
function agentShellTurn(detail: ChatThreadDetail, startedAt: number): ChatThreadDetail['turns'][number] {
  const { teammateId, teammateLabel } = detail.summary.config;
  return {
    messageId: 'agent-turn-shell' as EntityId,
    role: 'assistant',
    author: { id: teammateId, kind: 'team_member', displayName: teammateLabel, isAgent: true },
    createdAt: new Date(startedAt).toISOString(),
    body: '',
    parts: [],
  };
}

function phaseForThreadState(state: ChatThreadSummary['state']): ComposerPhase {
  if (state === 'streaming') return 'streaming';
  if (state === 'stopped-continuable') return 'stopped-continuable';
  return 'idle';
}

/** Only the user's OWN in-flight write blocks the composer. `streaming` is
 *  deliberately not busy: in a multiplayer thread anyone's agent may be
 *  working, and the server queues turns — typing and sending stay available. */
function isBusyPhase(phase: ComposerPhase): boolean {
  return phase === 'posting-root' || phase === 'configuring' || phase === 'posting-turn';
}

function defaultMutationId(prefix: string): string {
  return `${prefix}:${crypto.randomUUID()}`;
}

/**
 * A Chats-list row, with its SUBJECT when the server named one (entity chat
 * §3.6): "about ‹title›" as a chip that opens the subject, not the chat.
 *
 * The chip sits BESIDE the row button rather than inside it — a button cannot
 * nest a button, the `.tch-task-row` precedent. A row with no subject (or from
 * a port that predates §3.6) is returned exactly as it was.
 */
function withChatSubject(
  thread: ChatThreadSummary,
  onOpenEntity: ((id: EntityId) => void) | undefined,
  row: ReactNode,
): ReactNode {
  if (!thread.about) return <Fragment key={thread.rootId}>{row}</Fragment>;
  const { id, kind, title } = thread.about;
  return (
    <div key={thread.rootId} className="tch-chat-row" data-testid="chat-row-with-subject">
      {row}
      <div className="tch-thread__about" data-testid="chat-row-about">
        <span className="tch-about__word">about</span>
        <EntityChip refInfo={{ id, kind, title }} onOpen={onOpenEntity} />
      </div>
    </div>
  );
}
