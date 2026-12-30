// @tm8/execution — server-side agent execution primitives.
//
// LIFTED from old maestro's maestro-server/src (PtyHostService, OutputBuffer,
// TerminalStateMirror) with the operational scars preserved verbatim:
//   - runs under NODE, never bun (node-pty onData never fires under bun; bun
//     strips the spawn-helper exec bit)
//   - 16ms live-output frame coalescing (commit 07d504d) — the perf-parity bar
//   - 1 MiB offset-tracked scrollback ring + bounded pending/prompt buffers
//   - attach-with-offset-replay (delta or terminal-state snapshot on eviction)
//   - single-writer status transition on exit (R29)
//
// The old repo/file-store couplings (ILogger, SessionService, the `ws`
// WebSocket type) are stripped at the seam: logging + the exit-status sink
// arrive as plain params, and live delivery targets are structural FrameSinks.
// SpawnService + the server WS layer wire the real implementations later.
//
// The spawn block (G1A) sits on top: SpawnService composes the manifest
// IN-PROCESS — no CLI subprocess, no shared-disk handshake, unlike the old
// route it re-authors — and drives PtyHostService. It reaches the graph only
// through `GraphPort`, because this package has no database driver and must
// never gain one; the port is implemented over `Db` in the server package at
// src/facade/execution-handlers.ts.

export { NODE_BOOT_ID, PtyHostService, stripScrollbackDeviceQueries } from './pty/PtyHostService.js';
export { OutputBuffer, spawnClean, type ReplaySlice } from '@tm8/host';
export { TerminalStateMirror } from './pty/TerminalStateMirror.js';
// Two-signal prompt-delivery completion bridge (honest delivery-saga settle —
// see PromptSettlementWaiter's own docs). Exported for the same reason
// W2MessageDeliveryAdapter is: only the server package can wire it into a real
// PtyHostService instance and a real delivery saga.
export {
  PromptSettlementWaiter,
  type PromptSettlementResult,
} from './pty/PromptSettlementWaiter.js';
// W2 B2: the pre-reserved delivery adapter. Exported (additively) because the
// server package is the only place that can supply its `authorize` guard, and
// the package `exports` map has no subpath — without this line the seam G04 cut
// for G11 is unreachable from the only code that can close it.
export {
  W2MessageDeliveryAdapter,
  type W2DeliveryAttempt,
  type W2DeliveryBinding,
  type W2DeliveryClaim,
  type W2DeliveryOutcome,
  type W2MessageDeliveryAdapterOptions,
  type W2PtyWriteAttempt,
} from './pty/w2-message-delivery.js';
export type {
  AttachResult,
  FrameSink,
  Logger,
  PtyHostOptions,
  PtyActivity,
  PtyExitInfo,
  PtyKillOutcome,
  PtySessionStatus,
  PtySpawnParams,
} from './pty/types.js';
export { openInHost, takeFromHost, type HostTies, type TerminalHandle, type TerminalStart, type TerminalTag } from './pty/terminal.js';

export * from './spawn/index.js';
// Structured, non-PTY chat runtime. Deliberately a sibling of SpawnService:
// terminal work sessions and hot message-thread agents have different honest
// lifecycle and output contracts.
export * from './runtime/index.js';
export * from './worktree/index.js';
// The vendor-login (Tier B credential) block. Its own barrel rather than part
// of `spawn/`, so that importing a login primitive is a deliberate act and a
// reader can see at the import site which of the two environments is in play.
export * from './credentials/index.js';
// The vanilla-terminal block (101) — a PTY on the login shell with no agent
// attached. Same reasoning as the line above: a separate barrel so the import
// site names which of the three environments is being composed.
export * from './shell/index.js';
export {
  readBranchTopology,
  type BranchTopology,
  type BranchTopologyEntry,
  type BranchTopologyOptions,
} from './git/branch-topology.js';
export {
  readFileBlame,
  readFileHistory,
  readFileRevisionDiff,
  UNCOMMITTED_OID,
  type RevisionDiffResult,
  type BlameHunk,
  type FileBlameOptions,
  type FileBlameResult,
  type FileHistoryOptions,
  type FileHistoryResult,
  type FileRevision,
} from './git/file-history.js';

// Agent transcript digest — reads the agent's OWN native JSONL (claude
// ~/.claude/projects, codex ~/.codex/sessions) and normalizes both dialects to
// one shape. This is the "what the agent SAID" surface; it is deliberately NOT
// the PTY ring (ANSI repaints a coordinator cannot read) and NOT the CLI
// journal (which holds no model output at all).
export {
  collectContext,
  modelSwitchedBefore,
  encodeClaudeProjectDir,
  locateTranscript,
  conversationId,
  readSessionTranscript,
  type LocateTranscriptOptions,
  type ReadTranscriptOptions,
} from './transcript/read-transcript.js';
// The exit-time instrument (185): the whole conversation's provider usage,
// de-duplicated per API message, beside the harness's own cost-state — two
// provenances, persisted on work_sessions.usage, never merged.
export {
  readSessionUsage,
  type HarnessUsage,
  type ReadSessionUsageResult,
  type UsageTally,
  type WorkSessionUsage,
  type WorkSessionUsageSource,
} from './transcript/session-usage.js';
export { conversationChain } from './transcript/conversation-chain.js';
export { speechLogOf, type SpeechLog } from './transcript/speech-log.js';
export { knownAgentConfigDirs } from './transcript/agent-config-dirs.js';
// A Codex conversation lies on disk plain or compressed. Whoever looks for one, or takes one away, has to know both.
export { isRolloutFile, readConversationHead } from './transcript/conversation-file.js';
// What an agent and the helpers inside its session write to each other, out of the same records.
export {
  cleanTalkText,
  listTalkFiles,
  readTalk,
  readTalkMeta,
  type ReadTalkOptions,
  type TalkFact,
  type TalkFile,
  type TalkMeta,
  type TalkModelSince,
  type TalkRead,
  type TalkSign,
  type TalkText,
  type TalkWho,
} from './transcript/talk.js';

export const EXECUTION_PACKAGE = '@tm8/execution';

// The container block (TM8-CONTAINERS-DESIGN). The server package wires the
// graph port over `Db`; nothing here touches a database.
export * from './containers/index.js';

export { connectorBridgeConfig } from './spawn/manifest.js';

export * from './tool/index.js';

export { generalBrowserSurface, validateGeneralBrowserBinding, GENERAL_BROWSER_INSTRUCTIONS, type GeneralBrowserBinding, type GeneralBrowserSurfaceInput, type GeneralBrowserSurface } from './spawn/general-browser.js';

export { prepareGeneralBrowserSurface, simpleBrowserHostEnv, type GeneralBrowserLaunchProvider, type GeneralBrowserLaunchContext, type SimpleBrowserHostGrant } from './spawn/general-browser.js';
// Customers with a system user and a session host of their own (`TM8_TENANT_USERS`), and the door through which tm8
// opens their files: only through their host.
export {
  loadTenantUsers, parseTenantUsers, refuseForTenant, tenantFolderRefusal, tenantModeRefusal, tenantRefusal, tenantUsersInUse, useTenantUsers,
  TenantListError, TenantUsers, TENANT_ROOTS, TENANT_SOCKETS, TENANT_UIDS, TENANT_USERS_KNOB, type Tenant,
} from './tenants/index.js';
export { Folders, type Hands, type RunResult } from './folders/index.js';
