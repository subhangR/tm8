import { requireHumanSession } from './handlers/w2/credentials.js';
import { claudeConnectorsHandler } from '../launch/claude-connectors.js';
import { isConnectorPick } from '@tm8/execution';
import { McpSessionBindings, type McpBindingClaims } from '../mcp/session-bindings.js';
import { resolveHeaders } from '../headers/resolve.js';
import { loadDispatcherRoster } from '../launch/roster.js';
import { loadSpaceTools } from '../launch/tools.js';
import { loadMemoryDefaults, loadReferenceDefaults, loadSkillDefaults, loadTeammateDefaults } from './spawn-defaults.js';
import { loadMemoriesById, renderMemoryText, type MemoryRow } from './spawn-memories.js';
import { loadSkillsById } from '../skills/equipment.js';
import { linkSession } from '../jev/store.js';
import { CRITICAL_SCORE } from '../jev/groups.js';
import { computeEffectiveSkills, splitSelectionSkillCollisions, splitTaskSkillCollisions, type ResolvedSkillRow } from '@tm8/execution';
import { scanSpaceSkills } from '../skills/service.js';
/**
 * The execution.* handler family (R16) — where the graph meets the terminal.
 *
 * This file is the ONLY place in the server that knows both `Db` and
 * `PtyHostService`. `@tm8/execution` deliberately has no database driver, so the
 * SQL for the spawn loop lives here, behind the `GraphPort` interface that
 * package declares. That is not ceremony: it is what lets SpawnService's real
 * tests — the ones that assert on PTY bytes — run against a fake graph with no
 * Postgres at all, which is the only way the `execution.prompt` seam gets an
 * honest oracle (see below).
 *
 * Every write goes through one of Cygnus's 007 RPCs. None of them is a
 * convenience wrapper around an UPDATE: `execution_spawn` creates the
 * work_session row and its `working_on` edges in one transaction,
 * `work_session_transition` is R29's SINGLE WRITER of status (the table trigger
 * refuses any other path), and `record_execution_command` is the audit row for
 * prompt/terminate. A hand-rolled INSERT that appears to work would silently
 * skip the command ledger, the event-capture trigger and the F1/F2 guards.
 */

import {
  CREDENTIAL_PROVIDERS,
  isHostAway,
  NODE_BOOT_ID,
  SpawnError,
  SpawnService,
  PtyHostService,
  PromptSettlementWaiter,
  readSessionTranscript,
  type GeneralBrowserLaunchProvider,
  type SessionHostPort,
  type SessionHomeFacts,
  type SessionHomeOwnerFacts,
  type SessionHomeRetention,
  type CreateWorkSessionInput,
  type ShellSessionContext,
  type ShellSessionRequest,
  type StartShellSessionResult,
  type CreateWorkSessionResult,
  type GraphAuth,
  type GraphPort,
  type KeptLaunch,
  type LoadSpawnContextInput,
  type Logger,
  type PtyActivity,
  type PtyExitInfo,
  type PtySessionStatus,
  type RecordCommandInput,
  type ResolvedInteractionProfileContext,
  type ResumeWorkSessionResult,
  type ContextDrop,
  type DispatcherRoster,
  type SpaceTools,
  type SessionLaunchPosture,
  type SpawnContext,
  type SpawnRequest,
  type Tm8Manifest,
  type CredentialBindingLaunch,
  type TransitionInput,
  type WorkdirMode,
  type WorkSessionResumeInfo,
  type WorkSessionStatus,
  type WorkSessionUsage,
  type WorkSessionUsageSource,
  WorktreeManager,
  emptySweep,
  type WarmLanePool,
  type WorktreeAllocationRow,
  type WorktreeAllocationState,
  type NodeEndingSweepReport,
  type NodeEndedKind,
  type NodeSessionEnding,
  type WorktreeReconcileReport,
  SpawnPhaseTimer,
  spawnLaunchFacts,
  type ComeBack,
} from '@tm8/execution';
import { CollabError, isHumanAuthKind, SessionJournalRecordSchema, SPAWN_SELECTION_REFERENCE_KINDS, type LoopSpawnConfig } from '@tm8/contract';
import { BudgetExceededError } from '@tm8/prompt';
import { dispatchRequestInjection } from '@tm8/prompt';
import { TOOL_LOOP_NOT_RUNNABLE, type LoopExecutorPort } from '../scheduler/jobs/loops.js';
import { isLasting, WORKER } from '../come-back/job.js';
import { errorText } from '../loops/bookkeeping.js';
import { firingKeyFor } from '../loops/firing.js';
import { asBefore, settingsForRun, startSettings } from '../loops/settings.js';
import type { ToolRuntime } from '../tools/runtime.js';
import type { BridgeCommandPorts } from '../bridges/commands/ports.js';
import type { W2MessagesHandoffsServiceOptions } from './services/w2/messages-handoffs.js';
import type {
  ExecutionDispatchInput,
  ExecutionDispatchKind,
  ExecutionDispatchers,
  ExecutionDispatchResult,
  ExecutionSpawnResult,
  ExecutionSpawnLaunch,
  SpawnAccessModeSource,
  WorkSessionBootState,
  CommandResult,
  ExecutionLiveness,
  ExecutionResumeInput,
  ExecutionSessionsShareInput,
  ExecutionSpawnInput,
  ExecutionTerminalStartInput,
  ExecutionStreamsAttachInput,
  ExecutionTerminateInput,
  ExecutionCompleteInput,
  WorkSessionEndedKind,
  SessionJournalPage,
  SessionJournalRecord,
  SelectionHeader,
  SessionLaunchRecord,
  SkippedSkill,
  SpawnSelection,
} from '@tm8/contract';
import { createSpawnLogger } from './spawn-logger.js';
import { bootPhaseFacts } from './entity-read.js';
import { createReadStream } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { isAbsolute, relative, resolve as resolvePath, sep } from 'node:path';
import type { Db, DbClaims, Querier } from '../db/types.js';
import { PgDurableSeqSource } from '../events/seq.js';
import { DbAgentCredentialHome } from '../credentials/agent-credential-injection.js';
import { DbGitHubCredentialStore } from '../credentials/github-credential-store.js';
import { spaceCredentialPort } from '../credentials/space-credential-port.js';
import type { ServerConfig } from '../http/config.js';
import { fail } from '../http/errors.js';
import { json, type RequestContext } from '../http/types.js';
import { claimsFor, commandEnvelope, requireUuidParam } from './context.js';
import { refuseLinkBearerSpawn } from '../identity/link-bearer.js';
import { LIVE_CHAT_COUNTS_SQL, type LiveChatCountRow } from './live-counts.js';
import { projectLaunchContext } from './launch-context.js';
import { projectConnectorAccounts } from './launch-access.js';
import { loadContextV2 } from './services/w2/feed-context-v2.js';
import { loadStoryContextForTask, putDerivedTasksInStories } from './spawn-story.js';
import { loadDesignContextForTask } from './spawn-design.js';
import { toCommandResultOnTwoClients, type RpcCommandResult } from './handlers/entities.js';
import { createLoopbackOwnerResolver, type LoopbackOwner } from '../identity/loopback.js';
import type { HandlerRegistry } from './registry.js';
import { sessionCheckoutHandlers } from './services/session-checkouts.js';
import { refusePublicExecutionPrompt } from './services/w2/execution.js';
import { isChatRuntimeBearer, resolveSpawnParentId, runtimeChatIdOf } from '../chat/scope.js';
import { inheritedSpawnProjectId } from './spawn-project-inheritance.js';
import type { SessionHosts } from '../hosts/index.js';
import { issuePtyGrantToken } from '../pty/grant-token.js';
import {
  recordInteractionProfilePin as persistInteractionProfilePin,
  resolveInteractionProfileForLaunch,
} from '../profiles/w2-profile-resolver.js';
import { formatToken, generateSecret, hashToken } from '../identity/crypto.js';
import { resolveBearerIdentity, SESSION_TTL_MS } from '../identity/pg-auth.js';
import { probeNodeAgentLogin } from './services/w2/credential-probe.js';
import { recordPlaceOf } from '../talk/record-place.js';

// Claims come from ./context.ts, deliberately NOT from a local helper.
//
// This file used to build its own, and it was wrong in two ways that both
// present as authorization bugs rather than as claims bugs:
//   - it read `identityId` off the request instead of the resolved loopback
//     owner, so the auto-owner path could bind nothing at all;
//   - it bound `actorId` on EVERY transaction. A member row belongs to ONE
//     space, so a globally-bound actor from space A used on a request touching
//     space B fails `can_act_as` and raises 42501 for the space's own owner
//     (context.ts's header documents exactly this). The actor must be left
//     unset so `internal.resolve_actor` can pick the correct per-space member
//     row itself.
// A second claims path is how two handlers disagree about who the caller is.

// --- the graph, over Db ------------------------------------------------------

interface ProjectRow {
  id: string;
  name: string;
  working_dir: string;
  trust: string;
}

interface TeamMemberRow {
  entity_id: string;
  name: string;
  role: string;
  identity: string;
  memories: unknown;
  model: string | null;
  agent_tool: string | null;
  mode: string | null;
  permission_mode: string | null;
  avatar: string | null;
  capabilities: Record<string, unknown>;
  command_permissions: Record<string, unknown>;
}

interface TaskRow {
  entity_id: string;
  version: number;
  title: string;
  description: string;
  priority: string;
  work_status: string;
  acceptance_criteria: unknown;
  attachments: unknown;
  /** Set when the task was derived from a thread message (064/099): the
   * thread's root message and the channel it lives on, for the prompt
   * envelope's <source>/<thread> elements. */
  thread_root_message_id: string | null;
  thread_channel_id: string | null;
  /** First LINKED_ROW_CAP linked peers, oldest link first (see the `tl` join). */
  linked: unknown;
  linked_total: number;
}

/**
 * How many linked peers the spawn read carries per task. The prompt renders
 * fewer still (its own cap, `LINKED_MANIFEST_CAP`) and declares the rest by
 * count, so this only bounds the row width. `linked_total` stays exact.
 */
export const LINKED_ROW_CAP = 32;


/**
 * Memory entities → the manifest's `agent.memory` strings, with their
 * epistemic state visible (design §4.2: the receiving agent must see what is
 * verified vs disputed rather than trusting everything equally).
 *
 * Superseded memories are DROPPED from the working set — the 056 read rule is
 * "reads resolve to the chain head", and the head is either also remembered or
 * the working-set edge has not been moved yet, in which case injecting the
 * stale predecessor would be injecting known-replaced context. An explicitly
 * requested id is different: the caller named THAT memory, so it is injected
 * with its `[superseded]` marker instead of second-guessing the request.
 */
function renderMemories(
  rows: MemoryRow[],
  requestedIds: string[],
  requestedVia: 'selection' | 'requested' = 'requested',
): { texts: string[]; ids: string[]; via: Array<'teammate' | 'task' | 'selection' | 'requested'> } {
  const render = renderMemoryText;
  const emitted = new Set<string>();
  const out: string[] = [];
  // `ids` is built in the same pushes as `out`, so it is exactly the injected
  // memories in injection order. It is NOT index-aligned with the manifest's
  // `agent.memory`, which may also carry the legacy jsonb remainder (no ids).
  const ids: string[] = [];
  // How each id entered the set, for the manifest's context audit.
  const via: Array<'teammate' | 'task' | 'selection' | 'requested'> = [];
  // 1. The persona's own working set.
  for (const r of rows) {
    if (!r.remembered || r.superseded) continue;
    out.push(render(r));
    ids.push(r.entity_id);
    via.push('teammate');
    emitted.add(r.entity_id);
  }
  // 2. Task working sets (D9): what the spawn tasks remember, after the
  //    persona's set — the persona's standing knowledge frames task context,
  //    not the other way round. Same superseded-drop rule as the working set.
  for (const r of rows) {
    if (!r.task_remembered || r.superseded || emitted.has(r.entity_id)) continue;
    out.push(render(r));
    ids.push(r.entity_id);
    via.push('task');
    emitted.add(r.entity_id);
  }
  // 3. Requested extras follow the caller's order, after both sets.
  for (const id of requestedIds) {
    if (emitted.has(id)) continue;
    const row = rows.find((r) => r.entity_id === id);
    if (!row) continue; // absence already refused upstream
    out.push(render(row));
    ids.push(row.entity_id);
    via.push(requestedVia);
    emitted.add(id);
  }
  return { texts: out, ids, via };
}

/**
 * `execution.spawn.selection` names only live entities of THIS space that the
 * caller can read (the query runs under the caller's RLS), each of its group's
 * kind (design 01a0d348 §5.1, §8 I6): memories, skills, references —
 * docs, artifacts, drawings, files and tasks — and teammates (launch card v3,
 * Decision 7). Anything else is refused with
 * `invalid_input` NAMING every bad id — a selected entity deleted before
 * launch is surfaced, never silently dropped. An absent group is not checked:
 * it means that group's defaults.
 */
export async function assertSelectionIds(q: Querier, spaceId: string, selection: SpawnSelection): Promise<void> {
  const { memoryIds: badMemoryIds, skillIds: badSkillIds, referenceIds: badReferenceIds, teammateIds: badTeammateIds, kinds } =
    await invalidSelectionIds(q, spaceId, selection);
  if (badMemoryIds.length > 0 || badSkillIds.length > 0 || badReferenceIds.length > 0) {
    const named = [
      ...(badMemoryIds.length ? [`memoryIds ${badMemoryIds.join(', ')}`] : []),
      ...(badSkillIds.length ? [`skillIds ${badSkillIds.join(', ')}`] : []),
      ...(badReferenceIds.length ? [`referenceIds ${badReferenceIds.join(', ')}`] : []),
    ].join('; ');
    throw fail(
      'invalid_input',
      'selection names entities that are not live memories/skills/references '
        + `(${SPAWN_SELECTION_REFERENCE_KINDS.join(', ')}) in this space: ${named}`,
      { invalidMemoryIds: badMemoryIds, invalidSkillIds: badSkillIds, invalidReferenceIds: badReferenceIds },
    );
  }
  assertTeammateIds(badTeammateIds, kinds);
}

/**
 * `selection.teammateIds` refusals (ruling 01a0df8e-555c, aligned with the
 * in-full rule): a readable entity that is not a teammate is `invalid_input`
 * (`details.reason: 'teammate_kind_not_allowed'`); an id that does not exist
 * or cannot be read is `not_found` — one answer for both, so existence is not
 * leaked. Both name every such id in `details.ids`. A resume never refuses:
 * it leaves them out as `unavailable` (`pruneReplayedSelection`).
 */
function assertTeammateIds(bad: readonly string[], kinds: ReadonlyMap<string, string>): void {
  const wrongKind = bad.filter((id) => kinds.has(id));
  if (wrongKind.length > 0) {
    throw fail('invalid_input', `selection.teammateIds names entities that are not teammates: ${wrongKind.join(', ')}`, {
      reason: 'teammate_kind_not_allowed',
      ids: wrongKind,
    });
  }
  const missing = bad.filter((id) => !kinds.has(id));
  if (missing.length > 0) {
    throw fail('not_found', `selection.teammateIds not found in this space: ${missing.join(', ')}`, { ids: missing });
  }
}

/** Per group, the selected ids that are not live, readable entities of that group's kind in this space. */
async function invalidSelectionIds(
  q: Querier,
  spaceId: string,
  selection: SpawnSelection,
): Promise<{ memoryIds: string[]; skillIds: string[]; referenceIds: string[]; teammateIds: string[]; kinds: ReadonlyMap<string, string> }> {
  const memoryIds = selection.memoryIds ?? [];
  const skillIds = selection.skillIds ?? [];
  const referenceIds = selection.referenceIds ?? [];
  const teammateIds = selection.teammateIds ?? [];
  const ids = [...new Set([...memoryIds, ...skillIds, ...referenceIds, ...teammateIds])];
  const rows = ids.length === 0 ? [] : await q.query<{ id: string; kind: string }>(
    `select e.id, e.kind from public.entities e
      where e.id = any($1::uuid[]) and e.space_id = $2 and e.deleted_at is null`,
    [ids, spaceId],
  );
  const kinds = new Map(rows.map((row) => [row.id, row.kind]));
  const bad = (group: readonly string[], ok: (kind: string | undefined) => boolean): string[] =>
    [...new Set(group.filter((id) => !ok(kinds.get(id))))];
  const badMemoryIds = bad(memoryIds, (kind) => kind === 'memory');
  const badSkillIds = bad(skillIds, (kind) => kind === 'skill');
  const badReferenceIds = bad(referenceIds, (kind) => REFERENCE_KINDS.has(kind ?? ''));
  const badTeammateIds = bad(teammateIds, (kind) => kind === 'team_member');
  return { memoryIds: badMemoryIds, skillIds: badSkillIds, referenceIds: badReferenceIds, teammateIds: badTeammateIds, kinds };
}

/**
 * `ContextDrop.kind` for an `unavailable` id whose entity cannot be read at
 * all (deleted, in another space, or hidden by RLS): there is no kind to tell.
 */
export const UNAVAILABLE_KIND = 'unknown';

/**
 * A resume's replayed selection with every id that no longer resolves left
 * out, and each one recorded `unavailable`. The groups stay exactly as the
 * launch named them, so a group that was selected stays selected even when
 * nothing in it survives.
 */
async function pruneReplayedSelection(
  q: Querier,
  spaceId: string,
  selection: SpawnSelection,
): Promise<{ selection: SpawnSelection; dropped: ContextDrop[] }> {
  const bad = await invalidSelectionIds(q, spaceId, selection);
  // The entity's real kind when it is still live and readable here (a kind
  // that no longer fits its group); otherwise `UNAVAILABLE_KIND`.
  const drop = (group: ContextDrop['group']) => (entityId: string): ContextDrop =>
    ({ entityId, kind: bad.kinds.get(entityId) ?? UNAVAILABLE_KIND, group, reason: 'unavailable' });
  const dropped: ContextDrop[] = [
    ...bad.memoryIds.map(drop('memories')),
    ...bad.skillIds.map(drop('skills')),
    ...bad.referenceIds.map(drop('references')),
    ...bad.teammateIds.map(drop('teammates')),
  ];
  const keep = (ids: string[] | undefined, gone: string[]): string[] | undefined =>
    ids === undefined ? undefined : ids.filter((id) => !gone.includes(id));
  const memoryIds = keep(selection.memoryIds, bad.memoryIds);
  const skillIds = keep(selection.skillIds, bad.skillIds);
  const referenceIds = keep(selection.referenceIds, bad.referenceIds);
  const teammateIds = keep(selection.teammateIds, bad.teammateIds);
  return {
    selection: {
      ...(memoryIds ? { memoryIds } : {}),
      ...(skillIds ? { skillIds } : {}),
      ...(referenceIds ? { referenceIds } : {}),
      ...(teammateIds ? { teammateIds } : {}),
    },
    dropped,
  };
}

const REFERENCE_KINDS: ReadonlySet<string> = new Set(SPAWN_SELECTION_REFERENCE_KINDS);

export class DbGraphPort implements GraphPort {
  constructor(
    private readonly db: Db,
    /**
     * Governance cap (S10). Refused loudly at capacity, never queued.
     *
     * Defaults from `TM8_SESSION_CAP` rather than a literal, so a node cannot
     * end up with one cap on the spawn path and a different one in the capacity
     * the launch panel displays — the two disagreeing is how "8 of 8 free"
     * appears next to a refusal.
     */
    private readonly sessionCap = resolveSessionCap(),
    /**
     * The VANILLA TERMINAL cap (101) — disjoint from `sessionCap` above and
     * from the credential cap, so no one kind of session can starve another.
     * See `resolveTerminalCap`.
     */
    private readonly terminalCap = resolveTerminalCap(),
  ) {}

  private claims(auth: GraphAuth): DbClaims {
    return auth as DbClaims;
  }

  /**
   * 256 (W7p): a `link` session, or an agent minted under one — read off the
   * verified auth-session row (`createSessionIdentityResolver`), never from
   * the client — OR a launch whose freshly minted session carries the
   * via_link stamp: a non-link member resuming a work session that ran under
   * a link. That stamp is the SQL decision (`link_provenance_for`), so the TS
   * policy follows it rather than the resumer's claims. A token that does not
   * resolve throws, and the launch is refused.
   *
   * The `authKind === 'link'` half is live since W7b: a link session's token
   * is still refused on every wire (identity-resolver.ts), but
   * `spaceLinks.invoke` runs execution.spawn, execution.resume and
   * execution.dispatch in the target as the link session while its row has
   * allow_spawn on (identity/link-bearer.ts). Its launch is link-bound: B's
   * default credential only.
   */
  async isLinkBound(auth: GraphAuth, agentToken: string): Promise<boolean> {
    const claims = this.claims(auth);
    if (claims.authKind === 'link' || claims.viaLinkId) return true;
    return Boolean((await resolveBearerIdentity(this.db, agentToken)).viaLinkId);
  }

  launcher(auth: GraphAuth): { identityId: string | null; nodeAdmin: boolean } {
    const claims = this.claims(auth);
    // Through a link nobody is an admin of this server, whoever made the link.
    return { identityId: claims.identityId ?? null, nodeAdmin: claims.nodeAdmin === true && !claims.viaLinkId };
  }

  /**
   * The pre-spawn reads, in ONE transaction.
   *
   * One transaction rather than three round trips because the three answers must
   * describe the same instant: a persona deleted between the persona read and
   * the task read would produce a manifest describing a session that could never
   * have been authorised.
   */
  async loadSpawnContext(auth: GraphAuth, input: LoadSpawnContextInput): Promise<SpawnContext> {
    // The scan REFRESHES cached skill metadata; it is not an authorization
    // step. A scan that cannot run (a caller the scan's membership check does
    // not recognise, an unreadable root) leaves the last cached references in
    // place and the spawn proceeds — RLS on the transaction below is what
    // decides whether this spawn is allowed at all.
    //
    // D2: it is also off the admission path. A full scan upserts every skill
    // file (5–10 s at ~100 home skills), so the launch serves the references
    // the last scan wrote and refreshes them in the background
    // (`SkillScanDebouncer.serve`); only a space with no scan at all waits for
    // its first. `skillsScannedAt` names the scan the briefing's set came from.
    let skillsScannedAt: string | null = null;
    try {
      skillsScannedAt = (await scanSpaceSkills(this.db, this.claims(auth), input.spaceId, { ...(input.projectId ? { root: input.projectId } : { homesOnly: true }), serveStale: true })).scannedAt;
    } catch (error) {
      console.warn(`[tm8:skills] pre-spawn scan skipped for space ${input.spaceId}: ${error instanceof Error ? error.message : String(error)}`);
    }
    return this.db.tx(this.claims(auth), async (q) => {
      const members = await q.query<TeamMemberRow>(
        `select tm.entity_id, tm.name, tm.role, tm.identity, tm.memories, tm.model,
                tm.agent_tool, tm.mode, tm.permission_mode, tm.avatar,
                tm.capabilities, tm.command_permissions
           from public.team_members tm
           join public.entities e on e.id = tm.entity_id
          where tm.entity_id = $1 and e.space_id = $2 and e.deleted_at is null`,
        [input.teamMemberId, input.spaceId],
      );
      const member = members[0];
      if (!member) {
        throw fail('not_found', `team member ${input.teamMemberId} not found in this space`);
      }

      // The persona's working set lives in the graph: memory ENTITIES linked by
      // `remembers` edges (056), not the legacy `team_members.memories` jsonb.
      // Migration 084 moved the jsonb entries into the graph and emptied the
      // column; any jsonb remainder (written by a not-yet-updated editor path)
      // is still injected so a write never silently vanishes. Task working
      // sets (D9: remembers(task → memory)) ride the same query — what a
      // spawn task remembers reaches the session automatically. Requested
      // `memoryIds` (D3a) are validated hard — a spawn that names a memory the
      // caller cannot read, or that is not a memory, must refuse rather than
      // quietly inject less than was asked.
      //
      // `selection.memoryIds` (design 01a0d348 §5.1) REPLACES all of that:
      // the session carries exactly the selected memories, in the selected
      // order, and nothing else — not the working set, not the task sets, not
      // the legacy jsonb remainder. Each selection group is independent: one
      // the selection omits keeps its defaults. Validated first, so a bad id
      // refuses by name.
      // A resume's replay is pruned rather than refused (see
      // `LoadSpawnContextInput.selectionReplay`); a launch's is refused by name.
      let selection = input.selection;
      const unavailableDrops: ContextDrop[] = [];
      if (selection && input.selectionReplay) {
        const pruned = await pruneReplayedSelection(q, input.spaceId, selection);
        selection = pruned.selection;
        unavailableDrops.push(...pruned.dropped);
      } else if (selection) {
        await assertSelectionIds(q, input.spaceId, selection);
      }
      const selectedMemoryIds = selection?.memoryIds;
      const memoriesSelected = selectedMemoryIds !== undefined;
      const requestedIds = selectedMemoryIds ?? input.memoryIds ?? [];
      const spawnTaskIds = input.taskIds ?? [];
      const memoryRows = memoriesSelected ? await loadMemoriesById(q, input.spaceId, requestedIds) : await q.query<MemoryRow>(
        `select m.entity_id, m.statement, e.version,
                (r.dst_id is not null) as remembered,
                exists (select 1 from public.edges t
                         where t.type = 'remembers' and t.src_id = any($4::uuid[])
                           and t.dst_id = m.entity_id) as task_remembered,
                exists (select 1 from public.edges s
                         where s.type = 'supersedes' and s.dst_id = m.entity_id) as superseded,
                exists (select 1 from public.edges d
                         where d.type = 'disputes' and d.dst_id = m.entity_id
                           and (d.props ->> 'pinnedVersion')::int = e.version) as disputed,
                exists (select 1 from public.edges v
                         where v.type = 'verifies' and v.dst_id = m.entity_id
                           and (v.props ->> 'pinnedVersion')::int = e.version) as verified,
                m.created_at
           from public.memories m
           join public.entities e on e.id = m.entity_id and e.deleted_at is null
           left join public.edges r
             on r.type = 'remembers' and r.src_id = $1 and r.dst_id = m.entity_id
          where e.space_id = $2
            and (r.dst_id is not null
                 or m.entity_id = any($3::uuid[])
                 or exists (select 1 from public.edges t2
                             where t2.type = 'remembers' and t2.src_id = any($4::uuid[])
                               and t2.dst_id = m.entity_id))
          order by m.created_at, m.entity_id`,
        [input.teamMemberId, input.spaceId, requestedIds, spawnTaskIds],
      );
      const foundIds = new Set(memoryRows.map((r) => r.entity_id));
      const missing = requestedIds.filter((id) => !foundIds.has(id));
      if (missing.length > 0) {
        throw fail(
          memoriesSelected ? 'invalid_input' : 'not_found',
          `${memoriesSelected ? 'selection.memoryIds' : 'memoryIds'} not found in this space (or not memory entities): ${missing.join(', ')}`,
        );
      }
      const injectedMemories = renderMemories(memoryRows, requestedIds, memoriesSelected ? 'selection' : 'requested');
      // A selection REPLACES the defaults, so every default it left out is an
      // explicit removal, recorded as `not-selected` — the memory half of the
      // audit skills already had. The defaults are exactly what the no-selection
      // path injects: the teammate's and the tasks' `remembers`, minus
      // superseded. Read under the same RLS, in this transaction.
      const memoryDrops: ContextDrop[] = [];
      if (memoriesSelected) {
        const defaults = await loadMemoryDefaults(q, input.spaceId, input.teamMemberId, spawnTaskIds);
        const kept = new Set(injectedMemories.ids);
        for (const row of defaults) {
          if (!kept.has(row.entityId)) {
            memoryDrops.push({ entityId: row.entityId, kind: 'memory', group: 'memories', reason: 'not-selected' });
          }
        }
      }

      // 176 — WHAT THE PARENT IS, not merely that there is one.
      //
      // A chat may parent a work session since 176, so `parentSessionId` no
      // longer implies a work_session and the manifest's `coordinator.kind`
      // cannot be inferred from its presence. The kind is read HERE, in the
      // same transaction as the persona, for the reason this transaction
      // exists: the manifest must describe one instant.
      //
      // Read from `public.entities` under the caller's RLS and never from the
      // request. An unreadable or deleted parent yields `null`, which every
      // consumer folds to `work_session` — a launch is not refused over a
      // return-address LABEL, only over a missing return address, and that
      // guard is `resolveCoordinatorSessionId`'s.
      let parentKind: SpawnContext['parentKind'] = null;
      if (input.parentSessionId) {
        const parentRows = await q.query<{ kind: string }>(
          `select e.kind
             from public.entities e
            where e.id = $1 and e.space_id = $2 and e.deleted_at is null`,
          [input.parentSessionId, input.spaceId],
        );
        const kind = parentRows[0]?.kind;
        parentKind = kind === 'chat' ? 'chat' : kind === 'work_session' ? 'work_session' : null;
      }

      let project: SpawnContext['project'] = null;
      if (input.projectId) {
        // W11 (234): entity -> grant -> path through `resolve_project_ref`,
        // which accepts the space's project entity id or the folder id and
        // answers only inside this space (a member never reads projects).
        const rows = await q.query<ProjectRow>(
          `select folder_id id, name, working_dir, trust
             from public.resolve_project_ref($1::uuid, $2::uuid)`,
          [input.projectId, input.spaceId],
        );
        const row = rows[0];
        if (!row) {
          // Not-linked and not-found are the same answer to a caller who may not
          // be a member of the other space — distinguishing them would leak the
          // existence of projects outside this space.
          throw fail('not_found', `project ${input.projectId} is not linked to this space`, {
            reason: 'project_not_linked',
            projectId: input.projectId,
          });
        }
        project = {
          id: row.id,
          name: row.name,
          workingDir: row.working_dir,
          trust: row.trust === 'trusted' ? 'trusted' : 'untrusted',
        };
      }

      // Row #11. Walk the persona's ancestor chain and collect what each level
      // equips. In the SAME transaction as the persona read for the reason
      // given above: a skill unequipped between the two reads would otherwise
      // produce a manifest describing capability the persona no longer has.
      //
      // `depth` is hops from the invoked member (0 = itself). The recursion is
      // bounded to 16 ancestor hops rather than trusting the hierarchy to be
      // acyclic: 001_core_graph.sql's trigger does enforce acyclicity, but a
      // recursive CTE that meets a cycle anyway spins until it exhausts memory,
      // and this query runs on the spawn path.
      // Plus what the spawn's TASKS equip (`equips` task → skill, which the task
      // attach palette writes). Deduped by id against the persona's rows, which
      // keep theirs. The union rides everything below unchanged: `selection`
      // narrows it, `not-selected` audits it, and the manifest's byte budget
      // drops and declares it, so a task skill is equipped, not merely listed.
      const equipped = await loadSkillDefaults(q, input.spaceId, input.teamMemberId, input.taskIds ?? []);
      // `selection`: exactly the selected skills, in the selected order. An
      // equipped skill keeps its equipment row (and depth); an unequipped one
      // is read by id for this session only. Equipped skills left out are
      // audited as `not-selected`, so a smaller index is explained, not silent.
      let skillEquips = equipped;
      let skippedSkills: SkippedSkill[] | undefined;
      let selectionOnlySkillIds: string[] = [];
      const selectedSkillIds = selection?.skillIds;
      if (selectedSkillIds) {
        const wanted = [...new Set(selectedSkillIds)];
        const byId = new Map(equipped.map((row) => [row.entityId, row]));
        selectionOnlySkillIds = wanted.filter((id) => !byId.has(id));
        for (const row of await loadSkillsById(q, input.spaceId, selectionOnlySkillIds)) {
          byId.set(row.entityId, row);
        }
        skillEquips = wanted.flatMap((id) => {
          const row = byId.get(id);
          return row ? [row] : [];
        });
        const kept = new Set(wanted);
        skippedSkills = equipped.filter((row) => !kept.has(row.entityId)).map((row) => ({
          entityId: row.entityId,
          name: row.name,
          ...(row.contentHash ? { hash: row.contentHash } : {}),
          ...(row.sourcePath ? { sourcePath: row.sourcePath } : {}),
          reason: 'not-selected',
        }));
        // A skill picked for this launch beside an equipped one of the same
        // name (a full skill and its reference card) never fails the spawn:
        // the pick wins and the equipped row is declared. Equipped-only
        // collisions still refuse, as the persona path always has.
        const selectionCollisions = splitSelectionSkillCollisions(skillEquips, new Set(selectionOnlySkillIds));
        if (selectionCollisions.collided.length > 0) {
          skillEquips = selectionCollisions.kept;
          skippedSkills = [
            ...skippedSkills,
            ...selectionCollisions.collided.map((row) => ({
              entityId: row.entityId,
              name: row.name,
              ...(row.contentHash ? { hash: row.contentHash } : {}),
              ...(row.sourcePath ? { sourcePath: row.sourcePath } : {}),
              reason: 'selection-name-collision',
            })),
          ];
        }
      }
      // Two task skills with one name never fail the spawn: the first in task
      // order (then name, as the loader sorts) wins and the rest are declared.
      // Applied AFTER `selection`, so a selection naming both still spawns.
      const collisions = splitTaskSkillCollisions(skillEquips);
      if (collisions.collided.length > 0) {
        skillEquips = collisions.kept;
        skippedSkills = [
          ...(skippedSkills ?? []),
          ...collisions.collided.map((row) => ({
            entityId: row.entityId,
            name: row.name,
            ...(row.contentHash ? { hash: row.contentHash } : {}),
            ...(row.sourcePath ? { sourcePath: row.sourcePath } : {}),
            reason: 'task-name-collision',
          })),
        ];
      }
      // Candidates stay untruncated; native scope is resolved with the actual launch later.
      const candidates = computeEffectiveSkills({ agentTool: '', workdir: '/', projectRoot: null, equips: skillEquips });

      const taskIds = input.taskIds ?? [];
      const tasks =
        taskIds.length === 0
          ? []
          : await q.query<TaskRow>(
              // The lateral join carries a THREAD-derived task's origin into
              // the prompt envelope: when the task was derived (064/099) from
              // a message, the agent is told the thread root and its channel
              // so it can read the LIVE thread rather than a stale snapshot.
              // `derived_from` targets thread roots since 099; the coalesce
              // covers pre-099 rows whose dst may be a reply.
              `select t.entity_id, e.version, t.title, t.description, t.priority, t.work_status,
                      t.acceptance_criteria,
                      coalesce(ta.attachments, '[]'::jsonb) as attachments,
                      dm.root_id as thread_root_message_id,
                      dm.anchor_id as thread_channel_id,
                      coalesce(tl.items, '[]'::jsonb) as linked,
                      coalesce(tl.total, 0) as linked_total
                 from public.tasks t
                 join public.entities e on e.id = t.entity_id
                 left join lateral (
                   select coalesce(m.root_message_id, m.entity_id) as root_id,
                          m.anchor_id
                     from public.edges d
                     join public.messages m on m.entity_id = d.dst_id
                    where d.src_id = t.entity_id and d.type = 'derived_from'
                    limit 1
                 ) dm on true
                 left join lateral (
                   select jsonb_agg(
                            jsonb_build_object(
                              'fileEntityId', f.entity_id,
                              'name', f.name,
                              'mime', f.mime_type
                            ) order by f.entity_id
                          ) as attachments
                     from public.edges a
                     join public.entities fe
                       on fe.id = a.src_id and fe.kind = 'file'
                      and fe.space_id = e.space_id and fe.deleted_at is null
                     join public.files f on f.entity_id = fe.id
                    where a.type = 'attached_to'
                      and a.dst_id = t.entity_id
                 ) ta on true
                 -- Everything else the task attach palette links, as
                 -- REFERENCES: outgoing relates_to (teammates, sessions) and
                 -- incoming attached_to from anything that is not a file
                 -- (drawings, docs, artifacts; files ride ta above). NOT
                 -- remembers (D9 injects those memories whole) and NOT
                 -- equips (task skills join the skill index). Live, same-space
                 -- peers only. A work_session's title is never read: a session
                 -- is referenced by id alone.
                 left join lateral (
                   select jsonb_agg(
                            jsonb_build_object(
                              'entityId', x.peer_id, 'kind', x.kind,
                              'link', x.link, 'title', x.title
                            ) order by x.rn
                          ) filter (where x.rn <= ${LINKED_ROW_CAP}) as items,
                          count(*)::int as total
                     from (
                       select l.peer_id, pe.kind, l.link,
                              case when pe.kind = 'work_session' then null
                                   else coalesce(ld.title, ldr.title, lar.name, ltm.name, ltt.title)
                              end as title,
                              row_number() over (order by l.created_at, l.edge_id) as rn
                         from (
                           select r.dst_id as peer_id, 'relates_to'::text as link, r.created_at, r.id as edge_id
                             from public.edges r
                            where r.src_id = t.entity_id and r.type = 'relates_to'
                           union all
                           select a.src_id, 'attached_to', a.created_at, a.id
                             from public.edges a
                            where a.dst_id = t.entity_id and a.type = 'attached_to'
                         ) l
                         join public.entities pe
                           on pe.id = l.peer_id and pe.space_id = e.space_id
                          and pe.deleted_at is null
                          and not (l.link = 'attached_to' and pe.kind = 'file')
                         left join public.documents ld on ld.entity_id = pe.id
                         left join public.drawings ldr on ldr.entity_id = pe.id
                         left join public.artifacts lar on lar.entity_id = pe.id
                         left join public.team_members ltm on ltm.entity_id = pe.id
                         left join public.tasks ltt on ltt.entity_id = pe.id
                     ) x
                 ) tl on true
                where t.entity_id = any($1::uuid[])
                  and e.space_id = $2 and e.deleted_at is null`,
              [taskIds, input.spaceId],
            );

      // `selection.referenceIds`: exactly the selected references, in the
      // selected order (design 01a0d348 §5.1). Read here, in this transaction
      // and under the caller's RLS, so the set describes the same instant as
      // everything else; rendering them is the prompt's job (the context index,
      // and `<attachments>` for files), not this loader's. Every default the
      // set leaves out is recorded `not-selected`. Nothing is written.
      let references: SpawnContext['references'];
      const referenceDrops: ContextDrop[] = [];
      const selectedReferenceIds = selection?.referenceIds;
      if (selectedReferenceIds) {
        const defaults = await loadReferenceDefaults(q, input.spaceId, spawnTaskIds);
        const byDefault = new Map(defaults.map((row) => [row.entityId, row]));
        const wanted = [...new Set(selectedReferenceIds)];
        const found = new Map((await q.query<{ id: string; kind: string; title: string | null; mime: string | null }>(
          `select e.id, e.kind,
                  coalesce(d.title, dr.title, ar.name, t.title, f.name) as title,
                  f.mime_type as mime
             from public.entities e
             left join public.documents d on d.entity_id = e.id
             left join public.drawings dr on dr.entity_id = e.id
             left join public.artifacts ar on ar.entity_id = e.id
             left join public.tasks t on t.entity_id = e.id
             left join public.files f on f.entity_id = e.id
            where e.id = any($1::uuid[]) and e.space_id = $2 and e.deleted_at is null
              and e.kind = any($3::text[])`,
          [wanted, input.spaceId, [...SPAWN_SELECTION_REFERENCE_KINDS]],
        )).map((row) => [row.id, row]));
        const missing = wanted.filter((id) => !found.has(id));
        if (missing.length > 0) {
          throw fail('invalid_input', `selection.referenceIds not found in this space (or not references): ${missing.join(', ')}`);
        }
        references = wanted.map((id) => {
          const row = found.get(id)!;
          const dflt = byDefault.get(id);
          return {
            entityId: id,
            kind: row.kind,
            title: row.title,
            via: dflt ? (dflt.link === 'attached_to' && row.kind === 'file' ? 'attached' : 'linked') : 'selection',
            ...(dflt ? { link: dflt.link } : {}),
            ...(row.kind === 'file' ? { mime: row.mime } : {}),
          };
        });
        const kept = new Set(wanted);
        for (const row of defaults) {
          if (!kept.has(row.entityId)) {
            referenceDrops.push({ entityId: row.entityId, kind: row.kind, group: 'references', reason: 'not-selected' });
          }
        }
      }

      // `selection.teammateIds` (launch card v3, Decision 7): exactly these
      // teammates, in the selected order, as the `teammates` group of
      // `<context_index>` — replacing the tasks' linked teammates (a
      // dispatcher ignores it: `applyDispatcherTeammates`, once its mode is
      // known). The launch teammate is removed silently (it is
      // never in its own group). Validated above; read here under RLS with
      // the roster's columns, so an entry renders as a roster entry does.
      let teammates: SpawnContext['teammates'];
      const teammateDrops: ContextDrop[] = [];
      const selectedTeammateIds = selection?.teammateIds;
      if (selectedTeammateIds) {
        const wanted = [...new Set(selectedTeammateIds)].filter((id) => id !== member.entity_id);
        const found = new Map((wanted.length === 0 ? [] : await q.query<{ entity_id: string; name: string; mode: string | null; model: string | null }>(
          `select tm.entity_id, tm.name, tm.mode, tm.model
             from public.team_members tm
             join public.entities e on e.id = tm.entity_id
            where tm.entity_id = any($1::uuid[]) and e.space_id = $2 and e.deleted_at is null`,
          [wanted, input.spaceId],
        )).map((row) => [row.entity_id, row]));
        // Validated above; a teammate deleted since is `not_found`, as there.
        const missing = wanted.filter((id) => !found.has(id));
        if (missing.length > 0) {
          throw fail('not_found', `selection.teammateIds not found in this space: ${missing.join(', ')}`, { ids: missing });
        }
        teammates = wanted.map((id) => {
          const row = found.get(id)!;
          return { entityId: id, name: row.name, mode: row.mode, model: row.model };
        });
        const kept = new Set(wanted);
        for (const row of await loadTeammateDefaults(q, input.spaceId, spawnTaskIds, member.entity_id)) {
          if (!kept.has(row.entityId)) {
            teammateDrops.push({ entityId: row.entityId, kind: row.kind, group: 'teammates', reason: 'not-selected' });
          }
        }
      }

      return {
        spaceId: input.spaceId,
        parentKind,
        project,
        teamMember: {
          id: member.entity_id,
          name: member.name,
          role: member.role,
          identity: member.identity,
          // Graph working set first; any legacy jsonb remainder (pre-084
          // writers) rides along so no entry silently vanishes mid-cutover.
          memories: [
            ...injectedMemories.texts,
            ...(!memoriesSelected && Array.isArray(member.memories) ? member.memories : []),
          ],
          memoryIds: injectedMemories.ids,
          model: member.model,
          agentTool: member.agent_tool,
          mode: (member.mode as SpawnContext['teamMember']['mode']) ?? null,
          permissionMode: member.permission_mode,
          avatar: member.avatar,
          capabilities: member.capabilities ?? {},
          commandPermissions: member.command_permissions ?? {},
        },
        // Preserve the caller's task order; `any(...)` does not.
        tasks: taskIds
          .map((id) => tasks.find((t) => t.entity_id === id))
          .filter((t): t is TaskRow => t !== undefined)
          .map((t) => ({
            id: t.entity_id,
            version: t.version,
            title: t.title,
            description: t.description,
            priority: t.priority,
            status: t.work_status,
            acceptanceCriteria: Array.isArray(t.acceptance_criteria) ? t.acceptance_criteria : [],
            attachments: Array.isArray(t.attachments)
              ? t.attachments.flatMap((value) => {
                  if (!value || typeof value !== 'object') return [];
                  const item = value as Record<string, unknown>;
                  return typeof item.fileEntityId === 'string' &&
                    typeof item.name === 'string' &&
                    typeof item.mime === 'string'
                    ? [{
                        fileEntityId: item.fileEntityId,
                        name: item.name,
                        mime: item.mime,
                      }]
                    : [];
                })
              : [],
            threadRootMessageId: t.thread_root_message_id ?? null,
            threadChannelId: t.thread_channel_id ?? null,
            linked: Array.isArray(t.linked)
              ? t.linked.flatMap((value) => {
                  if (!value || typeof value !== 'object') return [];
                  const item = value as Record<string, unknown>;
                  return typeof item.entityId === 'string' &&
                    typeof item.kind === 'string' &&
                    typeof item.link === 'string'
                    ? [{
                        entityId: item.entityId,
                        kind: item.kind,
                        link: item.link,
                        title: typeof item.title === 'string' ? item.title : null,
                      }]
                    : [];
                })
              : [],
            linkedTotal: Number(t.linked_total ?? 0),
          })),
        skills: candidates.indexed,
        skillEquips,
        ...(skippedSkills ? { skippedSkills } : {}),
        skillsScannedAt,
        droppedSkills: [],
        ...(references ? { references } : {}),
        ...(teammates ? { teammates } : {}),
        contextAudit: {
          selectedGroups: [
            ...(memoriesSelected ? ['memories' as const] : []),
            ...(selectedSkillIds ? ['skills' as const] : []),
            ...(references ? ['references' as const] : []),
          ],
          memoryVia: injectedMemories.via,
          ...(selectionOnlySkillIds.length > 0 ? { selectionOnlySkillIds } : {}),
          dropped: [...unavailableDrops, ...memoryDrops, ...referenceDrops, ...teammateDrops],
          // A memory selection replaces the legacy jsonb remainder too; it has no ids.
          ...(memoriesSelected && Array.isArray(member.memories) && member.memories.length > 0
            ? { legacyMemoriesDropped: member.memories.length }
            : {}),
        },
      };
    });
  }

  async loadContextHeaders(auth: GraphAuth, input: { spaceId: string; ids: string[] }): Promise<SelectionHeader[]> {
    // `<context_index>` headers (design 01a0d348 §2.1): one statement in the
    // caller's transaction, so RLS decides what resolves.
    return this.db.tx(this.claims(auth), async (q) => [...(await resolveHeaders(q, input.spaceId, input.ids)).values()]);
  }

  async loadDispatcherRoster(
    auth: GraphAuth,
    input: { spaceId: string; excludeTeamMemberId: string; limit: number },
  ): Promise<DispatcherRoster> {
    // A dispatcher's `<context_index>` teammates (design 01a0d348 §8 I8),
    // under the caller's RLS.
    return this.db.tx(this.claims(auth), (q) => loadDispatcherRoster(q, input));
  }

  async loadSpaceTools(auth: GraphAuth, input: { spaceId: string; limit: number }): Promise<SpaceTools> {
    // The `<context_index>` tools group (Tools v2 PR-E), under the caller's RLS.
    return this.db.tx(this.claims(auth), (q) => loadSpaceTools(q, input));
  }

  async loadMemoryScores(
    auth: GraphAuth,
    input: { spaceId: string; jevRunId: string; memoryIds: string[] },
  ): Promise<{ entityId: string; score: number; critical: boolean }[]> {
    // The launch's Ask Jev run ranks the memories and marks the critical ones
    // (≥ CRITICAL_SCORE), which never collapse (design 01a0d348 §10 Q1). Read
    // under RLS: a run the caller cannot see is no rank, as is a run with no
    // memories result.
    const rows = await this.db.query<{ memories: unknown }>(
      this.claims(auth),
      `select r.suggestions -> 'memories' as memories from public.jev_runs r where r.id = $1 and r.space_id = $2`,
      [input.jevRunId, input.spaceId],
    );
    const group = rows[0]?.memories as { status?: unknown; items?: unknown } | null | undefined;
    if (group?.status !== 'ok' || !Array.isArray(group.items)) return [];
    const injected = new Set(input.memoryIds);
    return group.items.flatMap((item) => {
      const { id, score } = (item ?? {}) as { id?: unknown; score?: unknown };
      return typeof id === 'string' && typeof score === 'number' && injected.has(id)
        ? [{ entityId: id, score, critical: score >= CRITICAL_SCORE }]
        : [];
    });
  }

  async createWorkSession(
    auth: GraphAuth,
    input: CreateWorkSessionInput,
  ): Promise<CreateWorkSessionResult> {
    // Positional, in 007_rpc_catalog.sql:2027's declared order. Getting this
    // wrong is a silent semantic swap, not a type error — the two text
    // parameters either side of p_mode are the ones to watch.
    const args = [
      input.spaceId,
      input.teamMemberId,
      input.taskIds,
      input.projectId,
      input.workdirMode,
      input.workdirPath,
      input.baseRef,
      input.mode,
      input.model,
      input.agentTool,
      input.title,
      input.nodeId,
      input.confirmUntrusted,
      this.sessionCap,
      null, // p_actor_id — resolve_actor derives it from the claims
      input.clientMutationId,
      input.parentSessionId,
      input.newTaskTitle ?? null,
      input.storyId ?? null,
      input.sourceWorkSessionId ?? null,
      // 348. Positional, last: `p_triggered_by_loop_id`. Null for every caller
      // but the in-process loop executor.
      input.triggeredByLoopId ?? null,
    ];
    // `aboutEntityId` / `aboutFromChatId` (321): the about edge goes in the SAME
    // transaction as the session, so it binds (Craft doc §4). work_session_about
    // decides who may bind; a replay answers what was recorded and binds nothing
    // new, so a retry naming a different entity cannot fail the retry.
    const about = input.aboutEntityId ?? null;
    const fromChat = input.aboutFromChatId ?? null;
    // Bridges D22 (399): a session launched for a bridge gets its bridgeOrigins
    // launch context and its own provenance edges in this same transaction, so
    // nothing it creates can precede them. A failure fails the spawn.
    const bridgeOrigins = input.bridgeOrigins?.length ? input.bridgeOrigins : null;
    // 491: what the caller is told yes to is kept with it. Not over a space link: that login may be closed by the time
    // somebody else starts it. That of a chat is good while its answer runs. What a chat asks for goes on as asked for by
    // an agent of the same person, and that person is on record from here on (`mcpSource`).
    const { mcpSource, ...asker } = auth as McpBindingClaims;
    const keep = asker.authKind === 'link' || asker.viaLinkId ? null : input.keep ?? null;
    const keptFor: DbClaims = asker.authKind === 'agent_runtime' ? { ...asker, authKind: 'agent', authSessionId: undefined } : asker;
    const result = about !== null || fromChat !== null || bridgeOrigins !== null || keep !== null
      ? await this.db.tx(this.claims(auth), async (q) => {
        const spawned = await q.rpc<Record<string, unknown>>('public.execution_spawn', args);
        const spawnedId = (spawned?.entity as { id?: unknown } | undefined)?.id;
        if (typeof spawnedId === 'string' && spawned?.__tm8_replayed !== true) {
          if (about !== null || fromChat !== null) {
            await q.rpc('public.work_session_about', [spawnedId, about, fromChat]);
          }
          if (bridgeOrigins !== null) {
            await q.rpc('public.bridge_launch_origins', [spawnedId, JSON.stringify(bridgeOrigins)]);
          }
          if (keep !== null) {
            // The session and its task are there now, so neither is asked for again.
            const { newTask: _made, clientMutationId: _said, ...request } = keep.request, task = spawned.createdTaskId;
            await q.rpc('public.keep_launch', [spawnedId,
              JSON.stringify(typeof task === 'string' ? { ...request, taskIds: [...(request.taskIds ?? []), task] } : request),
              JSON.stringify(keptFor), keep.by, mcpSource?.sessionId ?? null, mcpSource?.authSessionId ?? null]);
          }
        }
        return spawned;
      })
      : await this.db.rpc<Record<string, unknown>>(this.claims(auth), 'public.execution_spawn', args);

    const replayed = result?.__tm8_replayed === true;
    const { __tm8_replayed: _replayMarker, createdTaskId, ...commandResult } = result ?? {};
    const entity = commandResult.entity as { id?: string } | undefined;
    const sessionId = entity?.id;
    if (typeof sessionId !== 'string') {
      throw fail('upstream_unavailable', 'execution_spawn returned no work_session id');
    }
    return {
      sessionId,
      commandResult,
      replayed,
      ...(typeof createdTaskId === 'string' ? { createdTaskId } : {}),
      ...(keep !== null && !replayed ? { keptFor } : {}),
    };
  }

  async listKeptLaunches(nodeId: string, by: string): Promise<KeptLaunch[]> {
    const rows = await this.db.rpc<Array<Omit<KeptLaunch, 'auth'> & { claims: GraphAuth }>>(WORKER, 'public.kept_launches', [nodeId, by]);
    return rows.map(({ claims, ...kept }) => ({ ...kept, auth: claims }));
  }

  async takeUpLaunch(
    auth: GraphAuth,
    { sessionId, by, workdirPath, baseRef }: { sessionId: string; by: string; workdirPath: string; baseRef: string | null },
  ): Promise<void> {
    await this.db.rpc(this.claims(auth), 'public.take_up_launch', [sessionId, by, workdirPath, baseRef]);
  }

  async launchBegins(auth: GraphAuth, sessionId: string): Promise<boolean> {
    return this.db.rpc<boolean>(this.claims(auth), 'public.launch_begins', [sessionId]);
  }

  /**
   * The ONE read behind a vanilla terminal (101) — the project, or nothing.
   *
   * Query-for-query identical to `loadSpawnContext`'s project block, including
   * the not-linked/not-found conflation and the reason for it. What it does not
   * do is the other four reads: no persona, no memory working set, no skill
   * chain, no tasks. A shell session has no persona to read them for, and
   * reaching the big loader with a synthetic team member id to get one column
   * back is the "pretend it is an agent" shape this feature exists to avoid.
   *
   * No transaction, and unlike `loadSpawnContext` that is not a compromise: one
   * query already describes one instant.
   */
  async loadShellContext(
    auth: GraphAuth,
    input: { spaceId: string; projectId: string | null },
  ): Promise<ShellSessionContext> {
    if (!input.projectId) return { project: null };
    // W11 (234): same resolver as loadSpawnContext.
    const rows = await this.db.query<ProjectRow>(
      this.claims(auth),
      `select folder_id id, name, working_dir, trust
         from public.resolve_project_ref($1::uuid, $2::uuid)`,
      [input.projectId, input.spaceId],
    );
    const row = rows[0];
    if (!row) {
      throw fail('not_found', `project ${input.projectId} is not linked to this space`, {
        reason: 'project_not_linked',
        projectId: input.projectId,
      });
    }
    return {
      project: {
        id: row.id,
        name: row.name,
        workingDir: row.working_dir,
        trust: row.trust === 'trusted' ? 'trusted' : 'untrusted',
      },
    };
  }

  /**
   * `public.start_shell_session` (101) — mint the `session_kind='shell'` row.
   *
   * Positional, in the migration's declared order, and the same warning applies
   * as on `createWorkSession`: getting the order wrong is a silent semantic
   * swap, not a type error. `p_title`, `p_node_id` and `p_workdir_path` are
   * three adjacent text parameters and are the set to watch.
   *
   * `this.terminalCap`, NOT `this.sessionCap`. They are separate ceilings on
   * purpose (see the migration's externality 1): a member with terminals open
   * must not find real spawns refusing with a capacity error.
   */
  async createShellSession(
    auth: GraphAuth,
    input: ShellSessionRequest & { nodeId: string | null; workdirPath: string | null },
  ): Promise<StartShellSessionResult> {
    const result = await this.db.rpc<Record<string, unknown>>(
      this.claims(auth),
      'public.start_shell_session',
      [
        input.spaceId,
        input.projectId,
        input.title ?? null,
        input.nodeId,
        input.workdirPath,
        input.confirmUntrusted ?? false,
        this.terminalCap,
        null, // p_actor_id — resolve_actor derives it from the claims
        input.clientMutationId ?? null,
      ],
    );

    const replayed = result?.__tm8_replayed === true;
    const { __tm8_replayed: _replayMarker, ...commandResult } = result ?? {};
    const entity = commandResult.entity as { id?: string } | undefined;
    const sessionId = entity?.id;
    if (typeof sessionId !== 'string') {
      throw fail('upstream_unavailable', 'start_shell_session returned no work_session id');
    }
    return { sessionId, commandResult, replayed };
  }

  async resolveInteractionProfile(
    auth: GraphAuth,
    input: { spaceId: string; teamMemberId: string; interactionProfileId?: string | null },
  ): Promise<ResolvedInteractionProfileContext> {
    const resolved = await resolveInteractionProfileForLaunch(this.db, this.claims(auth), input);
    return {
      profileId: resolved.profileId,
      profileVersion: resolved.profileVersion,
      templateKey: resolved.templateKey,
      templateVersion: resolved.templateVersion,
      source: resolved.source,
      resolvedHash: resolved.resolvedHash,
      snapshot: resolved.snapshot,
    };
  }

  async recordInteractionProfilePin(
    auth: GraphAuth,
    sessionId: string,
    profile: ResolvedInteractionProfileContext,
  ) {
    const pin = await persistInteractionProfilePin(this.db, this.claims(auth), {
      workSessionId: sessionId,
      profileId: profile.profileId,
      profileVersion: profile.profileVersion,
      source: profile.source,
      resolvedHash: profile.resolvedHash,
    });
    return {
      profileId: pin.profileId,
      profileVersion: pin.profileVersion,
      templateKey: pin.templateKey,
      templateVersion: pin.templateVersion,
      source: pin.source,
      resolvedHash: pin.resolvedHash,
      pinRevision: pin.pinRevision,
      snapshot: profile.snapshot,
    };
  }

  /**
   * Prompt v2's embedded orientation read (spec ca8d §2.2): the exact
   * `entities.context` v2 projection, all default sections, as the NEW
   * session's actor — `internal.actor_id()` then resolves the persona through
   * `participates_in`, so `you:true` is the agent's own view, not the
   * spawner's. Read-only; the spawner's identity still bounds visibility.
   */
  async loadTaskContextSnapshot(
    auth: GraphAuth,
    input: { sessionId: string; taskId: string; totalBytes: number },
  ): Promise<Record<string, unknown>> {
    const claims: DbClaims = { ...this.claims(auth), actorId: input.sessionId };
    const view = await this.db.tx(claims, (q) =>
      loadContextV2(q, input.taskId, { sections: null, totalBytes: input.totalBytes }),
    );
    return view as unknown as Record<string, unknown>;
  }

  /**
   * The direct session story or nearest task story, read as the spawner.
   * See spawn-story.ts.
   */
  async loadStoryContext(auth: GraphAuth, input: { taskId?: string; sessionId?: string }) {
    return loadStoryContextForTask(this.db, this.claims(auth), input.taskId, input.sessionId);
  }

  /**
   * The design the primary task was derived from (Run on a design, 304), read
   * as the spawner. See spawn-design.ts.
   */
  async loadDesignContext(auth: GraphAuth, input: { taskId: string }) {
    return loadDesignContextForTask(this.db, this.claims(auth), input.taskId);
  }

  /**
   * The tasks' version and status as they stand now, read after
   * `execution_spawn` started them. Same caller claims as `loadSpawnContext`.
   */
  async loadTaskVersions(
    auth: GraphAuth,
    input: { taskIds: string[] },
  ): Promise<Array<{ id: string; version: number; status: string }>> {
    if (input.taskIds.length === 0) return [];
    const rows = await this.db.tx(this.claims(auth), (q) =>
      q.query<{ entity_id: string; version: number | string; work_status: string }>(
        `select t.entity_id, e.version, t.work_status
           from public.tasks t
           join public.entities e on e.id = t.entity_id
          where t.entity_id = any($1::uuid[])`,
        [input.taskIds],
      ),
    );
    return rows.map((row) => ({ id: row.entity_id, version: Number(row.version), status: row.work_status }));
  }

  async issueWorkSessionAgentToken(
    auth: GraphAuth,
    sessionId: string,
    teamMemberId: string,
  ): Promise<string> {
    const secret = generateSecret();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS.agent).toISOString();
    const row = await this.db.rpc<{ id?: string }>(
      this.claims(auth),
      'public.issue_work_session_agent_session',
      [sessionId, teamMemberId, hashToken(secret), expiresAt, `work-session:${sessionId}`],
    );
    if (typeof row?.id !== 'string') {
      throw fail('upstream_unavailable', 'work-session token mint returned no auth session id');
    }
    return formatToken(row.id, secret);
  }

  async revokeWorkSessionAgentToken(auth: GraphAuth, sessionId: string): Promise<void> {
    await this.db.rpc(this.claims(auth), 'public.revoke_agent_auth_session', [sessionId]);
  }

  async recordManifest(
    auth: GraphAuth,
    sessionId: string,
    manifest: Tm8Manifest,
    envVarNames: string[],
    prompts: { system: string; task: string },
    agentConfigDir: string | null,
  ): Promise<void> {
    await this.db.rpc(this.claims(auth), 'public.record_session_manifest', [
      sessionId,
      JSON.stringify(manifest),
      envVarNames,
      prompts.system,
      prompts.task,
      agentConfigDir,
    ]);
  }

  async recordCredentialBinding(
    auth: GraphAuth,
    sessionId: string,
    launch: CredentialBindingLaunch,
  ): Promise<void> {
    await this.db.rpc(this.claims(auth), 'public.record_session_credential_binding', [
      sessionId,
      JSON.stringify(launch),
    ]);
  }

  async transition(auth: GraphAuth, input: TransitionInput): Promise<void> {
    await this.db.rpc(this.claims(auth), 'public.work_session_transition', [
      input.sessionId,
      input.status,
      input.exitCode ?? null,
      input.error ?? null,
      null, // p_transcript_doc_id — transcripts are post-G1A
      null, // p_client_mutation_id — an exit is not a client mutation
      input.endedKind ?? null, // p_ended_kind (171)
      input.endedReason ?? null, // p_ended_reason (171) — plain English
      input.bootPhase ?? null, // p_boot_phase (404) — a booting launch's progress
      input.exitedAt ?? null, // p_exited_at (490) — a host saw it end, perhaps while tm8 was away
    ]);
  }

  /**
   * The stored launch facts of one session, for resume. A read in one
   * transaction (row + persona edge + task edges must describe the same
   * instant), under the caller's claims — an unreadable session is a
   * not_found, indistinguishable from a missing one.
   */
  async loadWorkSessionForResume(
    auth: GraphAuth,
    sessionId: string,
  ): Promise<WorkSessionResumeInfo> {
    return this.db.tx(this.claims(auth), async (q) => {
      const rows = await q.query<{
        entity_id: string;
        space_id: string;
        parent_id: string | null;
        project_id: string | null;
        workdir_mode: string;
        workdir_path: string | null;
        mode: string | null;
        model: string | null;
        agent_tool: string | null;
        title: string;
        status: string;
        native_session_id: string | null;
        agent_config_dir: string | null;
        node_id: string | null;
      }>(
        // 330: the coordinator a resumed session reports to is its launcher
        // (`launched_by`), not parent_id — a chat is not a session's parent.
        `select ws.entity_id, e.space_id,
                (select lb.dst_id from public.edges lb
                  where lb.src_id = ws.entity_id and lb.type = 'launched_by' limit 1) as parent_id,
                ws.project_id, ws.workdir_mode,
                ws.workdir_path, ws.mode, ws.model, ws.agent_tool, ws.title,
                ws.status, ws.native_session_id, ws.agent_config_dir, ws.node_id
           from public.work_sessions ws
           join public.entities e on e.id = ws.entity_id
          where ws.entity_id = $1 and e.deleted_at is null`,
        [sessionId],
      );
      const row = rows[0];
      if (!row) throw fail('not_found', `work session ${sessionId} not found`);

      // The session's teammate: `participates_in`, teammate -> session (303).
      const members = await q.query<{ dst_id: string }>(
        `select src_id as dst_id from public.edges
          where dst_id = $1 and type = 'participates_in' limit 1`,
        [sessionId],
      );
      const tasks = await q.query<{ dst_id: string }>(
        `select dst_id from public.edges
          where src_id = $1 and type = 'working_on'`,
        [sessionId],
      );

      return {
        sessionId: row.entity_id,
        spaceId: row.space_id,
        parentSessionId: row.parent_id,
        teamMemberId: members[0]?.dst_id ?? null,
        projectId: row.project_id,
        taskIds: tasks.map((t) => t.dst_id),
        workdirMode: row.workdir_mode as WorkdirMode,
        workdirPath: row.workdir_path,
        mode: (row.mode as WorkSessionResumeInfo['mode']) ?? null,
        model: row.model,
        agentTool: row.agent_tool,
        title: row.title,
        status: row.status as WorkSessionStatus,
        nativeSessionId: row.native_session_id,
        agentConfigDir: row.agent_config_dir,
        nodeId: row.node_id,
      };
    });
  }

  /**
   * The permission posture one session was launched with, read back out of its
   * recorded manifest.
   *
   * WHY THE MANIFEST AND NOT THE ROW. `work_sessions` persists the resolved
   * model, mode and agent_tool but has never had a permission column, while
   * `session_manifests.manifest -> 'launch'` has carried both `accessMode` and
   * `permissionMode` since the manifest existed. So the fact is already durable
   * for every session ever spawned, including the ones that ran before anything
   * read it back — a column added today would answer `null` for all of them.
   *
   * A PLAIN READ, deliberately. Nothing is written, and the catalog has no
   * "posture of a session" operation because this is not a caller-facing
   * surface. RLS still decides: `session_manifests_select` requires
   * `entity_readable(work_session_id)`, so a session the caller may not read is
   * simply absent, and absent means "do not inherit" rather than an error.
   */
  async loadSessionLaunchPosture(
    auth: GraphAuth,
    sessionId: string,
  ): Promise<SessionLaunchPosture | null> {
    const rows = await this.db.query<{
      access_mode: string | null;
      permission_mode: string | null;
      reasoning_effort: string | null;
      credential_source: string | null;
      credential_sources: unknown;
      space_credential_ids: unknown;
      harness_choice: unknown;
      selection: unknown;
      selection_reasons: unknown;
      context_budgets: unknown;
      effective_plugins: unknown;
      skill_overrides: unknown;
      harness_surface: string | null;
      sandbox_degraded: string | null;
      ran_on: unknown;
      context_index: string | null;
    }>(
      this.claims(auth),
      `select sm.manifest #>> '{launch,accessMode}'       as access_mode,
              sm.manifest #>> '{launch,permissionMode}'   as permission_mode,
              sm.manifest #>> '{launch,reasoningEffort}'  as reasoning_effort,
              sm.manifest #>> '{launch,credentialSource}' as credential_source,
              sm.manifest #>  '{launch,credentialSources}' as credential_sources,
              sm.manifest #>  '{launch,spaceCredentialIds}' as space_credential_ids,
              sm.manifest #>  '{launch,harnessChoice}'     as harness_choice,
              sm.manifest #>  '{launch,selection}'         as selection,
              sm.manifest #>  '{launch,selectionReasons}'  as selection_reasons,
              sm.manifest #>  '{launch,contextBudgets}'    as context_budgets,
              case when jsonb_typeof(sm.manifest #> '{launch,harness,plugins,allowed}') = 'array' then
                coalesce((select jsonb_agg(p ->> 'id')
                            from jsonb_array_elements(sm.manifest #> '{launch,harness,plugins,allowed}') p
                           where p ->> 'source' = 'effective-skill'), '[]'::jsonb)
              end                                           as effective_plugins,
              sm.manifest #>  '{launch,harness,skillOverrides}' as skill_overrides,
              sm.manifest #>> '{launch,harness,surface}'  as harness_surface,
              sm.manifest #>> '{launch,sandboxDegraded}'  as sandbox_degraded,
              coalesce(sm.resumed_on, sm.manifest #> '{launch,effectiveCredentialSources}') as ran_on,
              sm.manifest #>> '{context,index,source}'    as context_index
         from public.session_manifests sm
        where sm.work_session_id = $1`,
      [sessionId],
    );
    const row = rows[0];
    return row ? sessionLaunchPostureFromRecord(row) : null;
  }

  async resumeWorkSession(
    auth: GraphAuth,
    input: { sessionId: string; clientMutationId: string | null; nodeId: string | null; comeBack?: ComeBack },
  ): Promise<ResumeWorkSessionResult> {
    if (input.comeBack) {
      // The same door, opened by the server's own job (480) for the person the session works for. The claim of a job is
      // never bound beside a pinned Space, so the pin stays behind; the database checks the person's place itself.
      const { identityId, viaLinkId, requestId } = this.claims(auth);
      const commandResult = await this.db.rpc<Record<string, unknown>>(
        { identityId, viaLinkId, requestId, backgroundJob: 'execution.come-back' }, 'public.come_back_session',
        [input.sessionId, input.comeBack.endedAt, input.comeBack.by, this.sessionCap, input.nodeId]);
      return { commandResult, replayed: false };
    }
    const result = await this.db.rpc<Record<string, unknown>>(
      this.claims(auth),
      'public.execution_resume',
      [
        input.sessionId,
        this.sessionCap,
        null, // p_actor_id — resolve_actor derives it from the claims
        input.clientMutationId,
        // p_node_id — the resuming node takes ownership of the row, because it
        // is the one about to own the PTY. Null leaves the stored value alone.
        input.nodeId,
      ],
    );
    const replayed = result?.__tm8_replayed === true;
    const { __tm8_replayed: _replayMarker, ...commandResult } = result ?? {};
    return { commandResult, replayed };
  }

  /**
   * Returns whether the id was actually stored. `false` means the row already
   * held a DIFFERENT id: write-once refused the overwrite. The caller must not
   * discard this — see SpawnService for why a silent `false` would hide a
   * genuine capture bug.
   */
  async recordNativeSessionId(
    auth: GraphAuth,
    sessionId: string,
    nativeSessionId: string,
  ): Promise<boolean> {
    const stored = await this.db.rpc<boolean>(
      this.claims(auth),
      'public.execution_record_native_session',
      [
        sessionId,
        nativeSessionId,
        null, // p_actor_id — derived from claims
      ],
    );
    return stored === true;
  }

  /**
   * The usage instrument (185). A SEPARATE RPC from `work_session_transition`
   * on purpose: that function is R29's single writer of status, and 171/177
   * show what a signature change there costs (DROP + CREATE, five positional
   * callers, a re-armed PUBLIC grant). This writes only the three usage
   * columns, which 001's status guard does not cover, and bumps
   * `entities.version` so the fact reaches clients the way 107's does. The
   * document goes over as text: `rpc` binds it as a parameter and Postgres
   * casts it to the function's jsonb argument, exactly as `record_session_manifest`.
   */
  async recordWorkSessionUsage(
    auth: GraphAuth,
    sessionId: string,
    usage: WorkSessionUsage,
    source: WorkSessionUsageSource,
  ): Promise<boolean> {
    const stored = await this.db.rpc<boolean>(
      this.claims(auth),
      'public.record_work_session_usage',
      [sessionId, JSON.stringify(usage), source],
    );
    return stored === true;
  }

  /**
   * The session's lane fact (107) — NOT write-once, unlike the native id
   * above: a checkout legitimately changes branches, and the function bumps
   * `entities.version` only when the stored value actually changed, so a
   * refresh that re-measures the same branch is a no-op to every consumer.
   */
  async recordCheckoutBranch(
    auth: GraphAuth,
    sessionId: string,
    branch: string | null,
  ): Promise<boolean> {
    const changed = await this.db.rpc<boolean>(
      this.claims(auth),
      'public.execution_record_checkout_branch',
      [
        sessionId,
        branch,
        null, // p_actor_id — derived from claims
      ],
    );
    return changed === true;
  }

  /**
   * The node doors (403) behind boot reconciliation and the lost-session
   * reaper. SECURITY DEFINER RPCs gated on the node-admin claim, deliberately
   * not catalog operations: this is node-local maintenance, and the node's
   * background identity is not a member of every space it hosts.
   */
  async listNodeLiveSessions(
    auth: GraphAuth,
    nodeId: string,
  ): Promise<Array<{ sessionId: string; status: WorkSessionStatus }>> {
    const rows = await this.db.query<{ session_id: string; status: string }>(
      this.claims(auth),
      'select session_id, status from public.node_live_work_sessions($1)',
      [nodeId],
    );
    return rows.map((r) => ({ sessionId: r.session_id, status: r.status as WorkSessionStatus }));
  }

  async recordNodeSessionEnding(
    auth: GraphAuth,
    input: {
      nodeId: string;
      sessionId: string;
      status: 'exited' | 'failed';
      endedKind: NodeEndedKind;
      endedReason: string;
      error: string;
    },
  ): Promise<NodeSessionEnding> {
    const result = await this.db.rpc<NodeSessionEnding | null>(
      this.claims(auth),
      'public.node_record_work_session_ending',
      [input.nodeId, input.sessionId, input.status, input.endedKind, input.endedReason, input.error],
    );
    if (!result || result.recorded !== true) return { recorded: false, usageFacts: null };
    return { recorded: true, usageFacts: result.usageFacts ?? null };
  }

  async recordNodeSessionUsage(
    auth: GraphAuth,
    input: { nodeId: string; sessionId: string; usage: WorkSessionUsage; source: WorkSessionUsageSource },
  ): Promise<boolean> {
    const stored = await this.db.rpc<boolean>(
      this.claims(auth),
      'public.node_record_work_session_usage',
      [input.nodeId, input.sessionId, JSON.stringify(input.usage), input.source],
    );
    return stored === true;
  }

  async listCompletedSessionsToClose(
    auth: GraphAuth,
    nodeId: string,
  ): Promise<Array<{ sessionId: string; minutes: number }>> {
    const rows = await this.db.query<{ session_id: string; minutes: number }>(
      this.claims(auth),
      `select session_id, minutes from public.node_completed_sessions_to_close($1)`,
      [nodeId],
    );
    return rows.map((r) => ({ sessionId: r.session_id, minutes: Number(r.minutes) }));
  }

  async listSessionHomeFacts(auth: GraphAuth, sessionIds: string[]): Promise<SessionHomeFacts[]> {
    if (sessionIds.length === 0) return [];
    const rows = await this.db.rpc<Array<{
      sessionId: string;
      status: string;
      deleted: boolean;
      workdirMode: string | null;
      workdirPath: string | null;
      exitedAt: string | null;
    }>>(this.claims(auth), 'public.work_session_home_facts', [sessionIds]);
    if (!Array.isArray(rows)) throw new Error('work_session_home_facts returned no rows array');
    return rows.map((r) => {
      const exitedAt = r.exitedAt === null ? null : Date.parse(r.exitedAt);
      return {
        sessionId: r.sessionId,
        status: r.status,
        deleted: r.deleted === true,
        workdirMode: r.workdirMode,
        workdirPath: r.workdirPath,
        exitedAt: exitedAt !== null && Number.isFinite(exitedAt) ? exitedAt : null,
      };
    });
  }

  async listSessionHomeOwners(auth: GraphAuth, ids: string[]): Promise<SessionHomeOwnerFacts[]> {
    if (ids.length === 0) return [];
    const rows = await this.db.rpc<Array<{ id: string; kind: string; deleted: boolean }>>(
      this.claims(auth), 'public.session_home_owner_facts', [ids],
    );
    if (!Array.isArray(rows)) throw new Error('session_home_owner_facts returned no rows array');
    return rows.map((r) => ({ id: r.id, kind: r.kind, deleted: r.deleted === true }));
  }

  // --- worktree provisioning (design §4) --------------------------------------
  //
  // Six writes and two reads, one door call each. They are separate for the
  // reason the port declares them separately: every gap between two of them is
  // a crash boundary the reconciler has a named repair for, and collapsing them
  // into one RPC would erase the states rather than avoid them.
  //
  // NONE of these takes the per-project Git lock. The caller holds it,
  // in-process, OUTSIDE these calls — `internal.ledger_replay` is the first
  // statement of every ledgered door and already holds an advisory lock;
  // nesting beneath it is the documented deadlock (design §5.1).

  async reserveWorktreeAllocation(
    auth: GraphAuth,
    input: {
      worktreeId: string;
      spaceId: string;
      projectId: string;
      nodeId: string;
      path: string;
      branch: string;
      cap: number;
    },
  ): Promise<void> {
    await this.db.rpc(this.claims(auth), 'public.reserve_worktree_allocation', [
      input.worktreeId,
      input.spaceId,
      input.projectId,
      input.nodeId,
      input.path,
      input.branch,
      input.cap,
    ]);
  }

  async setWorktreeAllocationState(
    auth: GraphAuth,
    input: {
      worktreeId: string;
      state: WorktreeAllocationState;
      failureCode?: string | null;
      failureDetail?: Record<string, unknown> | null;
      countAttempt?: boolean;
    },
  ): Promise<void> {
    await this.db.rpc(this.claims(auth), 'public.set_worktree_allocation_state', [
      input.worktreeId,
      input.state,
      input.failureCode ?? null,
      input.failureDetail ? JSON.stringify(input.failureDetail) : null,
      input.countAttempt ?? false,
    ]);
  }

  async createWorktreeEntity(
    auth: GraphAuth,
    input: {
      worktreeId: string;
      spaceId: string;
      projectId: string;
      path: string;
      branch: string;
      baseRef: string;
      baseCommitOid: string;
    },
  ): Promise<void> {
    await this.db.rpc(this.claims(auth), 'public.create_worktree', [
      input.spaceId,
      input.projectId,
      input.path,
      input.branch,
      input.baseRef,
      input.baseCommitOid,
      null, // p_actor_id — resolve_actor derives it from the claims
      // Deliberately NOT the spawn's mutation id: the ledger binds one cmid to
      // one operation (DEV-9), and `execution_spawn` is about to claim it. The
      // worktree create is made idempotent by its own unique constraints
      // instead, which is what turns a retry into a 23505 rather than a
      // duplicate checkout.
      null,
      input.worktreeId,
    ]);
  }

  async acquireWorktreeLease(
    auth: GraphAuth,
    worktreeId: string,
    sessionId: string,
  ): Promise<void> {
    await this.db.rpc(this.claims(auth), 'public.acquire_worktree_lease', [worktreeId, sessionId]);
  }

  async releaseWorktreeLease(auth: GraphAuth, worktreeId: string): Promise<void> {
    await this.db.rpc(this.claims(auth), 'public.release_worktree_lease', [worktreeId]);
  }

  /**
   * The `in_worktree` edge, through its OWN door rather than generic
   * `write_edge`.
   *
   * 052 added `in_worktree` to the origin-stamping branch and minted a
   * `worktree_manager` writer token so that "a spawn-created association is
   * distinguishable from a hand-drawn one". `write_edge` sets no token, so an
   * edge written through it stamps `origin = 'user'` — right for a human
   * drawing the edge, wrong for this, and it would have quietly made 052's
   * token dead code. `props` is still never supplied: `origin` is Server-owned
   * and the trigger is what writes it.
   */
  async linkSessionToWorktree(
    auth: GraphAuth,
    input: { spaceId: string; sessionId: string; worktreeId: string },
  ): Promise<void> {
    await this.db.rpc(this.claims(auth), 'public.link_session_worktree', [
      input.sessionId,
      input.worktreeId,
    ]);
  }

  async listNodeWorktreeAllocations(
    auth: GraphAuth,
    nodeId: string,
  ): Promise<WorktreeAllocationRow[]> {
    const rows = await this.db.query<{
      worktree_entity_id: string;
      project_id: string | null;
      state: string;
      path: string | null;
      branch: string | null;
      lease_session_id: string | null;
      attempts: number;
      failure_code: string | null;
      entity_exists: boolean;
      worktree_status: string | null;
      lease_session_status: string | null;
      updated_at: string | null;
    }>(this.claims(auth), 'select * from public.node_worktree_allocations($1)', [nodeId]);
    return rows.map((r) => ({
      worktreeId: r.worktree_entity_id,
      projectId: r.project_id,
      state: r.state as WorktreeAllocationState,
      path: r.path,
      branch: r.branch,
      leaseSessionId: r.lease_session_id,
      attempts: Number(r.attempts),
      failureCode: r.failure_code,
      entityExists: r.entity_exists === true,
      worktreeStatus: r.worktree_status,
      leaseSessionStatus: r.lease_session_status,
      updatedAt: r.updated_at === null ? null : String(r.updated_at),
    }));
  }

  async loadProjectWorkingDir(auth: GraphAuth, projectId: string): Promise<string | null> {
    const rows = await this.db.query<{ working_dir: string }>(
      this.claims(auth),
      // W11 (234): members do not read public.projects; the resolver does.
      'select working_dir from public.resolve_project_ref($1::uuid)',
      [projectId],
    );
    return rows[0]?.working_dir ?? null;
  }

  async recordCommand(auth: GraphAuth, input: RecordCommandInput): Promise<unknown> {
    return this.db.rpc(this.claims(auth), 'public.record_execution_command', [
      input.sessionId,
      input.operation,
      JSON.stringify(input.payload),
      null, // p_actor_id — derived from claims
      input.clientMutationId,
    ]);
  }

  /** execution.streams.attach — the graph authorises and returns a GRANT; bytes
   *  never pass through here (T-L10). */
  async grantStreamAttach(
    auth: GraphAuth,
    sessionId: string,
    mode: 'view' | 'drive',
    tokenHash: string,
  ): Promise<Record<string, unknown>> {
    return this.db.rpc<Record<string, unknown>>(this.claims(auth), 'public.grant_stream_attach', [
      sessionId,
      mode,
      tokenHash,
      '30 seconds',
      // A capability cannot be ledger-replayed: the bearer is returned once
      // and never stored, while replaying the old row with a freshly generated
      // bearer would return a token whose hash is not in the database.
      null,
    ]);
  }

  /** execution.sessions.share — turns the two dials `grantStreamAttach`
   *  reads (187). Kept next to it deliberately: this is the only write that
   *  can change whether the call above succeeds for anyone but the owner. */
  async setWorkSessionSharing(
    auth: GraphAuth,
    sessionId: string,
    input: { shareMode?: string; driveMode?: string; expectedVersion?: number },
    clientMutationId: string | null,
  ): Promise<unknown> {
    return this.db.rpc(this.claims(auth), 'public.set_work_session_sharing', [
      sessionId,
      input.expectedVersion ?? null,
      // `null` MERGES in the RPC, so an omitted dial is left alone rather
      // than reset — a client that only wants to stop drive must not
      // silently re-close the session to viewers as a side effect.
      input.shareMode ?? null,
      input.driveMode ?? null,
      null, // p_actor_id — derived from claims
      clientMutationId,
    ]);
  }
}

// --- runtime -----------------------------------------------------------------

/**
 * The hard-coded 8 was never a resource measurement — it was a placeholder that
 * became a wall. It surfaces as `No session slots free (0 of 8 session slots
 * free)` in the launch panel with no way to raise it short of a rebuild, and on
 * a machine that can comfortably run more agents that is an invented limit.
 *
 * `TM8_SESSION_CAP` makes it the operator's decision:
 *   - unset      → `DEFAULT_SESSION_CAP` (64)
 *   - a number   → that many concurrent live sessions
 *   - `0` / `unlimited` / `none` → no practical ceiling
 *
 * "No practical ceiling" is a saturating NUMBER, not a disabled check, and that
 * is deliberate. The cap is enforced inside `internal.execution_spawn`, whose
 * guard is `live_work_session_count(null) >= greatest(coalesce(cap, 8), 1)` — it
 * CANNOT express "unlimited", and it clamps anything below 1 up to 1. So passing
 * 0 straight through would produce a cap of ONE, the exact opposite of what the
 * operator asked for. A saturating value is the honest way to say "never refuse
 * on capacity" through an interface that has no word for it.
 *
 * The saturating value is int4's maximum, NOT `Number.MAX_SAFE_INTEGER`, because
 * `p_session_cap` is declared `integer`: a JS-safe-integer would overflow int4
 * and turn "unlimited" into a spawn that fails on every request. The ceiling of
 * the narrowest type in the chain is the only value that survives the whole path.
 *
 * What removing the cap does NOT remove: each live session is a real PTY and a
 * real agent process, so the true limits are RAM, file descriptors and provider
 * rate limits. Those fail in their own way and this setting cannot help with
 * them — it only stops tm8 from being the thing that says no.
 */
/** int4 max — `internal.execution_spawn(p_session_cap integer)` is the narrowest
 *  type this value has to pass through, so it is the largest "unlimited" that
 *  cannot overflow on the way to the guard. */
const UNLIMITED_SESSION_CAP = 2_147_483_647;

/** Concurrent live sessions a node runs when `TM8_SESSION_CAP` is unset. Was 8. */
export const DEFAULT_SESSION_CAP = 64;

export function resolveSessionCap(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env['TM8_SESSION_CAP']?.trim();
  if (raw === undefined || raw === '') return DEFAULT_SESSION_CAP;
  if (/^(unlimited|none|off|0)$/i.test(raw)) return UNLIMITED_SESSION_CAP;
  const parsed = Number.parseInt(raw, 10);
  // A typo must not silently become a SMALLER cap than the default: an
  // unparseable or negative value falls back rather than being coerced to 1.
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_SESSION_CAP;
  return Math.min(parsed, UNLIMITED_SESSION_CAP);
}

/**
 * How many vanilla terminals (101) may be live on this node at once.
 *
 * A THIRD, DISJOINT CEILING, mirroring `resolveCredentialSessionCap`. The
 * default is deliberately small: a terminal is a human-driven session, one
 * person can only usefully watch a few, and a low default makes a runaway
 * client (a start button in a reconnect loop) refuse early and visibly instead
 * of filling the node with orphaned shells. Operators who want more say so.
 *
 * Shares `TM8_SESSION_CAP`'s parsing rules, including the saturating int4 for
 * "unlimited" and the refusal to let a typo become a SMALLER cap than the
 * default — see `resolveSessionCap` for why each of those is what it is.
 */
export const DEFAULT_TERMINAL_CAP = 4;

export function resolveTerminalCap(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env['TM8_TERMINAL_CAP']?.trim();
  if (raw === undefined || raw === '') return DEFAULT_TERMINAL_CAP;
  if (/^(unlimited|none|off|0)$/i.test(raw)) return UNLIMITED_SESSION_CAP;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_TERMINAL_CAP;
  return Math.min(parsed, UNLIMITED_SESSION_CAP);
}

export interface ExecutionRuntimeDeps {
  /** The programs beside tm8 that hold its agents (490). Left out, they live in this process and end with it. */
  hosts?: Pick<SessionHosts, 'open' | keyof SessionHostPort> | undefined;
  onBrowserSessionEnd?(sessionId:string):Promise<void>;
  generalBrowserProvider?: GeneralBrowserLaunchProvider;
  db: Db;
  config: ServerConfig;
  logger?: Logger;
  /** Node data root; manifests land in `<dataDir>/manifests/`. */
  dataDir?: string;
  nodeId?: string;
  sessionCap?: number;
  /**
   * The v1 loopback auto-owner. Pass the SAME memoized resolver the facade
   * uses; omitted, one is created here. Sharing it matters only for efficiency
   * — both resolve the same row — but two identity paths is the failure mode
   * this whole file just stopped having.
   */
  owner?: () => Promise<LoopbackOwner>;
}

export interface ExecutionRuntime {
  /** Hand this to the WS layer — it is the instance the sessions live on. */
  pty: PtyHostService;
  /**
   * The node id this runtime's SpawnService records on every session it
   * spawns (`work_sessions.node_id`): `deps.nodeId`, else `<host>:<port>`.
   * Its PTY map speaks for that node's sessions only.
   */
  nodeId: string;
  /**
   * The two-signal prompt-delivery completion bridge `pty` above was
   * constructed with (its `onPromptSettled` closes over this instance's
   * `resolve`). Hand this to `createW2ExecutionDelivery` so the delivery saga
   * can `awaitOutcome` a deliveryId instead of settling on admission — see
   * `PromptSettlementWaiter`'s own docs in `@tm8/execution` for why
   * construction order forces this instance to be built here, before the
   * delivery service exists, rather than by the delivery service itself. The
   * same bridge is handed to SpawnService: `running` is not written until the
   * initial task turn has settled through the PTY closed loop.
   */
  promptSettlement: PromptSettlementWaiter;
  spawnService: SpawnService;
  graph: DbGraphPort;
  register(registry: HandlerRegistry, options?: RegisterHandlersOptions): void;
  /**
   * Take off the disk what a crash left there: space API keys in per-session homes (SC-2), and the Codex login copy in
   * each per-session CODEX_HOME. It needs no identity, so a node whose graph is briefly unreachable does it, too. With a
   * thousand homes it takes many seconds. Never rejects.
   */
  sweepSecrets(): Promise<void>;
  /**
   * Retire sessions this node left behind when it last died. Call ONCE at
   * startup, before serving: a fresh process has an empty PTY map, so any row
   * this node owns that still claims to be running provably has no process.
   *
   * Exposed rather than run inside the constructor so the composition root owns
   * the ordering (and so tests can drive it deliberately). Resolves to the count
   * retired and NEVER rejects — see `SpawnService.reconcileNodeGhosts`.
   */
  reconcileGhosts(): Promise<NodeEndingSweepReport>;
  /**
   * §6 — reconcile this node's worktree ALLOCATIONS. A sibling of
   * `reconcileGhosts`, called at the same point and with the same posture: the
   * composition root owns the ordering, and it never rejects. Kept separate
   * because they answer different questions (a stuck row versus a leaked Git
   * checkout) and a node with no worktree area still wants the first.
   */
  reconcileWorktrees(): Promise<WorktreeReconcileReport>;
  /**
   * This node's warm lanes (`@tm8/execution`'s warm-pool.ts), or null when it
   * keeps none (no data root, or TM8_WORKTREE_POOL=0). The composition root
   * owns its upkeep and its shutdown: `maintainAll()` on the scheduler,
   * `drain()` from the signal handler under a time bound. Launches use it
   * through the worktree manager and never see it here.
   */
  worktreePool: WarmLanePool | null;
  /**
   * Annotate every live session with WHY it is about to die, from the process
   * that is dying (171). The mirror image of `reconcileGhosts`: that one infers
   * a past death from the next process, this one observes an imminent one from
   * this process. Call it from the signal handler, before the listener closes.
   *
   * Resolves to how many rows it managed to annotate. Never rejects — a
   * shutdown must not hang or fail because bookkeeping did.
   */
  recordShutdown(signal: string): Promise<number>;
  /**
   * Spec D1 §4.4 — the ghost reaper. Records `failed / lost` for this node's
   * sessions that have had no process for `staleAfterMs`. Never rejects.
   */
  reapLost(staleAfterMs: number): Promise<NodeEndingSweepReport>;
  /** Spec D1 Q3 — close completed sessions idle past their space's window. Never rejects. */
  closeIdleCompleted(): Promise<NodeEndingSweepReport>;
  /**
   * Remove the per-session artifacts on this node that nothing can read
   * again (Codex homes, space-key homes, manifest files), and with a
   * retention set, the homes of sessions that ended longer ago than that.
   * Never rejects.
   */
  reclaimSessionArtifacts(
    retention: SessionHomeRetention,
  ): Promise<{ reclaimed: number; errors: Array<{ message: string }> }>;
}

async function sweepSecrets(spawnService: SpawnService, logger: Logger | undefined): Promise<void> {
  const failed = (what: string) => (error: unknown) => {
    logger?.warn?.(`execution: ${what} sweep failed`, { code: (error as NodeJS.ErrnoException).code ?? 'unknown' });
  };
  await spawnService.sweepSpaceSessionSecrets().catch(failed('space credential'));
  await spawnService.sweepCodexHomeSecrets().catch(failed('Codex home'));
}

/**
 * Build the execution block. THIS is the wiring main.ts should use:
 *
 *   const execution = createExecutionRuntime({ db, config });
 *   execution.register(registry);
 *   // hand execution.pty to the WS layer
 *
 * Why the runtime constructs the PTY host rather than accepting one:
 * `PtyHostService` takes `onSessionStatus` ONLY at construction, and that sink
 * must close over the SpawnService instance holding the spawner's claims.
 * `work_session_transition` → `require_space_member` → `require_identity` has NO
 * node-admin bypass (002_identity.sql:297), so a PTY that exits with no captured
 * claims raises 42501, the transition is dropped, and the row sits at 'running'
 * forever — a ghost session the UI paints as a live agent and the concurrency
 * cap counts against every future spawn (until the node jobs retire it through
 * the node doors, 403). A host built elsewhere and passed in cannot have that
 * sink, so the cycle is closed here with a lazy closure.
 */
export function createExecutionRuntime(deps: ExecutionRuntimeDeps): ExecutionRuntime {
  const sessionCap = deps.sessionCap ?? resolveSessionCap(process.env);
  const nodeId = deps.nodeId ?? `${deps.config.host}:${deps.config.port}`;
  const graph = new DbGraphPort(deps.db, sessionCap);

  let spawnService!: SpawnService;
  // See PromptSettlementWaiter's own docs (@tm8/execution) for why this exists:
  // PtyHostService's onPromptSettled fires per-delivery completion, but the
  // delivery saga that needs to AWAIT a specific deliveryId's outcome is built
  // after this host (createW2ExecutionDelivery, from main.ts). This instance is
  // the closure that lets construction stay host-first without either side
  // reaching into the other's internals.
  const promptSettlement = new PromptSettlementWaiter();
  const pty = new PtyHostService({
    ...(deps.logger ? { logger: deps.logger } : {}),
    ...(deps.hosts ? { open: deps.hosts.open } : {}),
    onSessionStatus: async (sessionId: string, status: PtySessionStatus, exitInfo: PtyExitInfo) => {
      try { await spawnService.handlePtyExit(sessionId,status,exitInfo); }
      finally { if(status === 'completed' || status === 'failed') await deps.onBrowserSessionEnd?.(sessionId); }
    },
    onPromptSettled: promptSettlement.resolve,
    // Same lazy-closure reason as onSessionStatus above: the activity sink also
    // needs the SpawnService that holds the spawner's claims, and for the same
    // identity reason — an idle transition is written by the same RPC, through
    // the same require_identity path, as an exit transition.
    onActivityChange: (sessionId: string, activity: PtyActivity) =>
      spawnService.handlePtyActivity(sessionId, activity),
  });

  // The node's worktree area lives beside manifests/journals/scratch under the
  // same data root, so one confidentiality and backup boundary covers all four.
  // Its PRESENCE is what makes `workdir.mode:'worktree'` serviceable; a node
  // built without a data root simply does not advertise it (§7.4), rather than
  // quietly handing back the shared project directory.
  const worktrees = resolveWorktreeManager(deps.dataDir, deps.logger ?? createSpawnLogger());

  const mcpBindings = new McpSessionBindings(deps.db);
  spawnService = new SpawnService({
    ...(deps.hosts ? { hosts: deps.hosts } : {}),
    generalBrowserProvider: deps.generalBrowserProvider,
    mcpBindings: { bind: (auth, input) => mcpBindings.bind(auth as McpBindingClaims, input) },
    graph,
    pty,
    promptSettlement,
    baseUrl: `http://${deps.config.host}:${deps.config.port}`,
    ...(deps.dataDir ? { dataDir: deps.dataDir } : {}),
    nodeId,
    // Its own JSON-line log when the root passes none: SpawnService's lines
    // (the per-launch `spawn timings` among them) otherwise reach no log.
    logger: deps.logger ?? createSpawnLogger(),
    // Per-member credential delivery. Wired ONLY when this node has a data
    // root, because the credential home is a path underneath it: with no data
    // root there is nowhere a login terminal could have written a credential,
    // so there is nothing to read and the spawn loop behaves exactly as before.
    ...(deps.dataDir
      ? {
          credentialHome: new DbAgentCredentialHome({ db: deps.db, dataDir: deps.dataDir }),
          gitHubCredentials: new DbGitHubCredentialStore({
            db: deps.db,
            dataDir: deps.dataDir,
            ...(deps.logger ? { logger: deps.logger } : {}),
          }),
          // SC-2: the space rung of D4. Same data-root condition: the sealed
          // key and every per-session home live under it.
          spaceCredentials: spaceCredentialPort(deps.db, deps.dataDir, deps.logger),
        }
      : {}),
    ...(worktrees ? { worktrees } : {}),
    // A `source=node` spawn on a host with no claude/codex login is refused
    // by name instead of hanging at Claude Code's first-run screen. The same
    // probe answers Node admin's "usable login" row. TM8_NODE_AGENT_LOGIN_CHECK=0
    // turns it off for a node whose login the probe cannot see.
    ...(process.env.TM8_NODE_AGENT_LOGIN_CHECK?.trim() === '0'
      ? {}
      : { nodeAgentLoginProbe: probeNodeAgentLogin }),
    // Model routing. `undefined` unless this node has BOTH a policy and a key,
    // and undefined spreads to nothing — so a fleet that sets neither resolves
    // every model exactly as it did before this existed.
    worktreeCap: resolveWorktreeCap(process.env),
  });

  const owner = deps.owner ?? createLoopbackOwnerResolver(deps.db);

  return {
    pty,
    nodeId,
    promptSettlement,
    spawnService,
    graph,
    worktreePool: worktrees?.pool ?? null,
    register: (registry, options) =>
      registerHandlers(registry, spawnService, graph, deps.db, owner, pty, sessionCap, deps.dataDir, {
        ...options,
        nodeId: deps.nodeId ?? `${deps.config.host}:${deps.config.port}`,
      }),
    sweepSecrets: () => sweepSecrets(spawnService, deps.logger),
    reconcileGhosts: async () => {
      // Runs as the loopback OWNER, and `nodeAdmin: o.isNodeAdmin` is
      // LOAD-BEARING: reconciliation reads and writes through the node doors
      // (403), which refuse anyone without the node-admin claim. Through them
      // it retires ghosts in every space, the owner's or not.
      //
      // Wrapped because resolving the owner touches the database, and a node
      // whose graph is briefly unreachable at boot must still start.
      try {
        const o = await owner();
        return await spawnService.reconcileNodeGhosts({
          identityId: o.identityId,
          nodeAdmin: o.isNodeAdmin,
          requestId: 'startup-reconcile',
        });
      } catch (error) {
        // RETURNED, not only logged. `deps.logger` is optional and commonly
        // unwired, and a swallowed failure here is indistinguishable at the call
        // site from a clean boot — both were `0`. The worktree sibling has
        // always returned its errors, which is why its identical refusal
        // ("not a member of this space") printed at startup while this one did
        // not.
        const message = error instanceof Error ? error.message : String(error);
        deps.logger?.warn?.('execution: ghost reconciliation skipped', { error: message });
        return emptySweep([{ message }]);
      }
    },
    closeIdleCompleted: async () => {
      try {
        const o = await owner();
        return await spawnService.closeIdleCompletedSessions(
          { identityId: o.identityId, nodeAdmin: o.isNodeAdmin, requestId: 'completed-auto-close' },
        );
      } catch (error) {
        return emptySweep([{ message: error instanceof Error ? error.message : String(error) }]);
      }
    },
    reclaimSessionArtifacts: async (retention: SessionHomeRetention) => {
      // The loopback owner, as a node admin: the facts doors refuse anyone
      // else, which leaves everything in place.
      try {
        const o = await owner();
        return await spawnService.reclaimSessionArtifacts(
          { identityId: o.identityId, nodeAdmin: o.isNodeAdmin, requestId: 'session-artifact-reclaim' },
          { retention },
        );
      } catch (error) {
        return { reclaimed: 0, errors: [{ message: error instanceof Error ? error.message : String(error) }] };
      }
    },
    reapLost: async (staleAfterMs: number) => {
      // The loopback owner, as a node admin: the node doors (403) refuse anyone
      // else, and they see and write this node's rows in every space.
      try {
        const o = await owner();
        return await spawnService.reapLostSessions(
          { identityId: o.identityId, nodeAdmin: o.isNodeAdmin, requestId: 'lost-session-reaper' },
          { staleAfterMs },
        );
      } catch (error) {
        return emptySweep([{ message: error instanceof Error ? error.message : String(error) }]);
      }
    },
    recordShutdown: async (signal: string) => {
      // The loopback owner is only the FALLBACK identity here: each live
      // session's ending is written under the claims it was launched with
      // (`sessionAuth`), through the member door, because the launcher is a
      // member of its space. Wrapped so a node whose graph is unreachable can
      // still shut down.
      try {
        const o = await owner();
        return await spawnService.recordShutdown(
          { identityId: o.identityId, nodeAdmin: o.isNodeAdmin, requestId: 'shutdown-record' },
          signal,
        );
      } catch (error) {
        deps.logger?.warn?.('execution: shutdown annotation skipped', {
          error: error instanceof Error ? error.message : String(error),
        });
        return 0;
      }
    },
    reconcileWorktrees: async () => {
      // Same identity story as ghost reconciliation and for the same reason:
      // the doors below go through `require_space_member`, which has no
      // node-admin bypass, and the node's owner is the honest actor — they are
      // whose node left the checkouts behind.
      try {
        const o = await owner();
        return await spawnService.reconcileNodeWorktrees({
          identityId: o.identityId,
          nodeAdmin: o.isNodeAdmin,
          requestId: 'startup-reconcile-worktrees',
        });
      } catch (error) {
        deps.logger?.warn?.('execution: worktree reconciliation skipped', {
          error: error instanceof Error ? error.message : String(error),
        });
        return { examined: 0, repaired: [], quarantined: [], errors: [] };
      }
    },
  };
}

/**
 * `<dataDir>/worktrees`, or nothing.
 *
 * Returning null rather than defaulting to a path under `homedir()` is
 * deliberate: a node that was not told where its data lives should not start
 * inventing checkout locations in a user's home directory, and §7.4 would
 * rather the capability be absent than approximate.
 */
function resolveWorktreeManager(dataDir: string | undefined, logger: Logger): WorktreeManager | null {
  if (!dataDir) return null;
  return new WorktreeManager({
    worktreeRoot: resolvePath(dataDir, 'worktrees'),
    // Warm lanes sit beside the lane area, on its filesystem: a claim is a
    // rename into it.
    pool: { root: resolvePath(dataDir, 'worktrees-pool'), size: resolveWorktreePoolSize(), logger },
  });
}

/** Warm lanes per project when TM8_WORKTREE_POOL is unset. */
export const DEFAULT_WORKTREE_POOL = 2;
/** Each one is a full checkout on disk; a typo must not fill the disk with them. */
const MAX_WORKTREE_POOL = 8;

/**
 * How many checked-out lanes this node keeps ready per project
 * (TM8_WORKTREE_POOL). 0 turns the pool off; absent or unparseable is the
 * default; anything larger is capped.
 */
export function resolveWorktreePoolSize(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.TM8_WORKTREE_POOL?.trim();
  if (!raw) return DEFAULT_WORKTREE_POOL;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 0 || String(parsed) !== raw) return DEFAULT_WORKTREE_POOL;
  return Math.min(parsed, MAX_WORKTREE_POOL);
}

/**
 * §5.2's worktree cap. Separate from the session cap because it bounds a
 * different scarce resource — disk and `.git/worktrees` metadata — and one
 * worktree outlives many sessions. Absent or unparseable means unbounded, which
 * matches the shipped posture for the session cap and keeps a typo from
 * silently throttling a node to zero.
 */
function resolveWorktreeCap(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.TM8_WORKTREE_CAP?.trim();
  if (!raw) return 0;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * The signature from the lane brief, kept so main.ts can use either shape.
 *
 * ⚠ It CANNOT wire the exit sink, because the `pty` it is handed was already
 * constructed. Use it only when that host came from `createExecutionRuntime`
 * (or was built with `onSessionStatus` pointing at the returned service);
 * otherwise sessions will never transition off 'running' when their agent
 * exits. Prefer `createExecutionRuntime`.
 *
 * ⚠ SAME GAP, ONE MORE TIME: the returned `promptSettlement` is a freshly
 * constructed, DISCONNECTED `PromptSettlementWaiter` — `deps.pty` was not built
 * with its `resolve` wired as `onPromptSettled` (it could not have been; the
 * pty already existed), so nothing will ever call it and any `awaitOutcome`
 * registered against it hangs forever. Returned rather than omitted only so
 * `ExecutionRuntime`'s shape stays uniform; a caller of THIS function must not
 * wire it into `createW2ExecutionDelivery`.
 */
export function registerExecutionHandlers(
  registry: HandlerRegistry,
  deps: {
    db: Db;
    pty: PtyHostService;
    generalBrowserProvider?: GeneralBrowserLaunchProvider;
    config: ServerConfig;
    logger?: Logger;
    dataDir?: string;
    owner?: () => Promise<LoopbackOwner>;
  },
): ExecutionRuntime {
  const graph = new DbGraphPort(deps.db);
  const nodeId = `${deps.config.host}:${deps.config.port}`;
  const worktrees = resolveWorktreeManager(deps.dataDir, deps.logger ?? createSpawnLogger());
  const mcpBindings = new McpSessionBindings(deps.db);
  const spawnService = new SpawnService({
    generalBrowserProvider: deps.generalBrowserProvider,
    mcpBindings: { bind: (auth, input) => mcpBindings.bind(auth as McpBindingClaims, input) },
    graph,
    pty: deps.pty,
    baseUrl: `http://${deps.config.host}:${deps.config.port}`,
    ...(deps.dataDir ? { dataDir: deps.dataDir } : {}),
    nodeId,
    logger: deps.logger ?? createSpawnLogger(),
    // Same wiring as `createExecutionRuntime` above, deliberately duplicated
    // rather than shared: a node on the legacy shape must not silently lose
    // per-member credentials just because it wires the runtime differently.
    ...(deps.dataDir
      ? {
          credentialHome: new DbAgentCredentialHome({ db: deps.db, dataDir: deps.dataDir }),
          gitHubCredentials: new DbGitHubCredentialStore({
            db: deps.db,
            dataDir: deps.dataDir,
            ...(deps.logger ? { logger: deps.logger } : {}),
          }),
          // SC-2: the space rung of D4. Same data-root condition: the sealed
          // key and every per-session home live under it.
          spaceCredentials: spaceCredentialPort(deps.db, deps.dataDir, deps.logger),
        }
      : {}),
    ...(worktrees ? { worktrees } : {}),
    // A `source=node` spawn on a host with no claude/codex login is refused
    // by name instead of hanging at Claude Code's first-run screen. The same
    // probe answers Node admin's "usable login" row. TM8_NODE_AGENT_LOGIN_CHECK=0
    // turns it off for a node whose login the probe cannot see.
    ...(process.env.TM8_NODE_AGENT_LOGIN_CHECK?.trim() === '0'
      ? {}
      : { nodeAgentLoginProbe: probeNodeAgentLogin }),
    // Model routing. `undefined` unless this node has BOTH a policy and a key,
    // and undefined spreads to nothing — so a fleet that sets neither resolves
    // every model exactly as it did before this existed.
    worktreeCap: resolveWorktreeCap(process.env),
  });
  const owner = deps.owner ?? createLoopbackOwnerResolver(deps.db);
  registerHandlers(registry, spawnService, graph, deps.db, owner, deps.pty, resolveSessionCap(), deps.dataDir, {
    nodeId: `${deps.config.host}:${deps.config.port}`,
  });
  return {
    pty: deps.pty,
    nodeId,
    // See the docblock above this function — disconnected, never resolves.
    promptSettlement: new PromptSettlementWaiter(),
    spawnService,
    graph,
    worktreePool: worktrees?.pool ?? null,
    register: () => {},
    // Same reconciliation as createExecutionRuntime — a node wired through the
    // legacy shape leaves the same ghosts behind and deserves the same cleanup.
    sweepSecrets: () => sweepSecrets(spawnService, deps.logger),
    reconcileGhosts: async () => {
      try {
        const o = await owner();
        return await spawnService.reconcileNodeGhosts({
          identityId: o.identityId,
          nodeAdmin: o.isNodeAdmin,
          requestId: 'startup-reconcile',
        });
      } catch (error) {
        return emptySweep([{ message: error instanceof Error ? error.message : String(error) }]);
      }
    },
    closeIdleCompleted: async () => {
      try {
        const o = await owner();
        return await spawnService.closeIdleCompletedSessions(
          { identityId: o.identityId, nodeAdmin: o.isNodeAdmin, requestId: 'completed-auto-close' },
        );
      } catch (error) {
        return emptySweep([{ message: error instanceof Error ? error.message : String(error) }]);
      }
    },
    reclaimSessionArtifacts: async (retention: SessionHomeRetention) => {
      // The loopback owner, as a node admin: the facts doors refuse anyone
      // else, which leaves everything in place.
      try {
        const o = await owner();
        return await spawnService.reclaimSessionArtifacts(
          { identityId: o.identityId, nodeAdmin: o.isNodeAdmin, requestId: 'session-artifact-reclaim' },
          { retention },
        );
      } catch (error) {
        return { reclaimed: 0, errors: [{ message: error instanceof Error ? error.message : String(error) }] };
      }
    },
    reapLost: async (staleAfterMs: number) => {
      // The loopback owner, as a node admin: the node doors (403) refuse anyone
      // else, and they see and write this node's rows in every space.
      try {
        const o = await owner();
        return await spawnService.reapLostSessions(
          { identityId: o.identityId, nodeAdmin: o.isNodeAdmin, requestId: 'lost-session-reaper' },
          { staleAfterMs },
        );
      } catch (error) {
        return emptySweep([{ message: error instanceof Error ? error.message : String(error) }]);
      }
    },
    recordShutdown: async (signal: string) => {
      // The loopback owner is only the FALLBACK identity here: each live
      // session's ending is written under the claims it was launched with
      // (`sessionAuth`), through the member door, because the launcher is a
      // member of its space. Wrapped so a node whose graph is unreachable can
      // still shut down.
      try {
        const o = await owner();
        return await spawnService.recordShutdown(
          { identityId: o.identityId, nodeAdmin: o.isNodeAdmin, requestId: 'shutdown-record' },
          signal,
        );
      } catch (error) {
        deps.logger?.warn?.('execution: shutdown annotation skipped', {
          error: error instanceof Error ? error.message : String(error),
        });
        return 0;
      }
    },
    reconcileWorktrees: async () => {
      try {
        const o = await owner();
        return await spawnService.reconcileNodeWorktrees({
          identityId: o.identityId,
          nodeAdmin: o.isNodeAdmin,
          requestId: 'startup-reconcile-worktrees',
        });
      } catch {
        return { examined: 0, repaired: [], quarantined: [], errors: [] };
      }
    },
  };
}

// --- handlers ----------------------------------------------------------------

/** SpawnService speaks its own error vocabulary; the wire speaks the taxonomy. */
export function toCollabError(error: unknown): unknown {
  if (error instanceof BudgetExceededError) {
    return fail('payload_too_large', error.message, {
      material: error.material,
      bytes: error.bytes,
      cap: error.cap,
    });
  }
  if (!(error instanceof SpawnError)) return error;
  switch (error.code) {
    case 'invalid_input':
      return fail('invalid_input', error.message, error.detail);
    case 'not_found':
      return fail('not_found', error.message, error.detail);
    case 'forbidden':
      return fail('forbidden', error.message, error.detail);
    case 'conflict':
      return fail('invariant_violation', error.message, error.detail);
    case 'not_implemented':
      return fail('not_implemented', error.message, error.detail);
    default:
      return fail('upstream_unavailable', error.message, error.detail);
  }
}

async function rethrowing<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    throw toCollabError(error);
  }
}

/**
 * The spawn receipt's posture rows (`ExecutionSpawnLaunch`), rebuilt from a
 * recorded manifest by the same `spawnLaunchFacts` the boot reports them with.
 * `execution.spawn` answers at admission (404), before the credentials are
 * resolved, so this is where a caller that waited for `running` reads them.
 * Nothing for a manifest without a launch block, or one written before the
 * access-mode source was recorded: a guessed `default` would misreport it.
 */
function launchReceiptOf(
  manifest: Record<string, unknown> | null,
  parentSessionId: string | null,
): { launch?: ExecutionSpawnLaunch } {
  const launch = manifest?.['launch'];
  if (typeof launch !== 'object' || launch === null) return {};
  const accessModeSource = (launch as { accessModeSource?: unknown }).accessModeSource;
  if (typeof accessModeSource !== 'string') return {};
  return {
    launch: spawnLaunchFacts(
      launch as Tm8Manifest['launch'],
      accessModeSource as SpawnAccessModeSource,
      parentSessionId,
    ),
  };
}

/**
 * Every execution.* command result goes through the SAME assembler the reads
 * use, and this is the whole point of the function.
 *
 * `internal.command_result` hands back the DATABASE's shape: `to_jsonb(e)` on
 * the entities row, so snake_case columns (`space_id`, `created_at`) and none
 * of the derived truth — no title, state, badges, capabilities, connections or
 * hierarchy. Returning that straight to the wire is what made a spawned
 * work_session fail the contract schema on `spaceId` and render as an untitled
 * session that client-side grouping silently dropped.
 *
 * The fix is reuse, not a second mapping. `toCommandResult` also rebuilds
 * `patches` into real EntitySummary DTOs — which the raw jsonb likewise
 * returns snake_case, so fixing only `entity` would have left the same bug one
 * field deeper.
 *
 * It runs in its own transactions AFTER the command rather than inside the
 * RPC's: holding a transaction open across a process spawn is its own
 * problem. For `execution.spawn` that is after ADMISSION (404), so the client
 * sees the session as it then is — `spawning`, its boot phase — and follows
 * the rest of the boot through the ordinary entity events.
 */
/** How a process closed after its work completed is recorded (Spec D1 §4.1). */
const CLOSED_AFTER_COMPLETION: { endedKind: WorkSessionEndedKind; endedReason: string } = {
  endedKind: 'exited_clean',
  endedReason: 'Closed after the session completed its work.',
};

/**
 * How long an agent's own `session complete` waits before its process closes:
 * long enough for the reply to reach its CLI, short enough that the sessions
 * list moves the row within a couple of seconds.
 */
export const SELF_CLOSE_DELAY_MS = 1_000;

async function assembleCommandResult(
  db: Db,
  claims: DbClaims,
  raw: unknown,
  viewerIdentityId: string,
): Promise<unknown> {
  return toCommandResultOnTwoClients(db, claims, (raw ?? {}) as RpcCommandResult, viewerIdentityId);
}

/**
 * Launch accepts ANY entity; a session's assignment anchor is always a task.
 *
 * The UI can now put a Run button on a doc, a teammate, a memory, an artifact,
 * a project, a pull request or a worktree, and every one of them arrives here
 * in the same `taskIds` field. This is the seam that makes that true: each id
 * is mapped through `public.derive_task_for_entity` (064), which returns a task
 * id — the entity itself when it already IS a task (writing nothing, so
 * existing task launches are bit-for-bit unchanged), otherwise an open task
 * derived from it, reused if one exists and created if not.
 *
 * Everything downstream therefore keeps its proven, task-shaped contract:
 * `loadSpawnContext`'s join to `public.tasks`, `execution_spawn`'s
 * `live_entity(task_id,'task')` assertion (048:92), the `working_on` edge whose
 * registry entry permits dst `['task']` only (001:905), and the
 * `<tm8_task_prompt>` envelope. None of them needed to change, and none of them
 * gained a second code path to keep correct.
 *
 * SEQUENTIAL ON PURPOSE. Each call is a write whose reuse branch reads what an
 * earlier call may have just written, so two ids naming the same entity — or
 * the same entity twice in one array — would race under `Promise.all` and mint
 * two tasks for it. The array is a handful of ids; the round trips are cheap
 * next to the process spawn that follows.
 */
async function resolveAssignmentAnchors(
  db: Db,
  claims: DbClaims,
  spaceId: string,
  subjectIds: readonly string[],
  forceNewTask = false,
  /** When given, receives every subject -> task pair, in order (spawn-on-story). */
  pairs?: Array<{ subjectId: string; taskId: string }>,
): Promise<string[]> {
  const anchors: string[] = [];
  for (const subjectId of subjectIds) {
    const derived = await db.rpc<{ taskId?: string } | null>(
      claims,
      'public.derive_task_for_entity',
      // p_actor_id is null: resolve_actor derives it from the claims, the same
      // convention createWorkSession uses. p_force_new mints a fresh derived
      // task past the reuse branch (099) — the "new task in this thread"
      // gesture; a subject that already IS a task ignores it (fast path).
      [spaceId, subjectId, null, forceNewTask],
    );
    const taskId = derived?.taskId;
    if (typeof taskId !== 'string') {
      throw fail(
        'upstream_unavailable',
        `derive_task_for_entity returned no task id for ${subjectId}`,
      );
    }
    // De-duplicate on the ANCHOR, not the subject: two different entities can
    // legitimately resolve to one task, and `execution_spawn` would then try to
    // insert the same `working_on` edge twice.
    pairs?.push({ subjectId, taskId });
    if (!anchors.includes(taskId)) anchors.push(taskId);
  }
  return anchors;
}

// --- execution.journal (read) -----------------------------------------------

const JOURNAL_LIMIT_DEFAULT = 100;
const JOURNAL_LIMIT_MAX = 500;

// --- execution.transcript (read) ---------------------------------------------
// Far smaller than the journal's window because a transcript TURN is prose, not
// a fixed-size record: 500 of them is a wall of text no debug surface renders
// and no coordinator reads. The reader's own tail window bounds the bytes; this
// bounds the turns.
const TRANSCRIPT_LAST_DEFAULT = 20;
const TRANSCRIPT_LAST_MAX = 200;

/**
 * The journal and transcript refusal for a session on someone else's private
 * credential (doc 13 §3h, 257). Says nothing about the credential: no label,
 * hint, login or owner (threat review R16).
 */
function privateCredentialSessionRefusal(): CollabError {
  return new CollabError(
    'forbidden',
    'this session runs on a private credential; only its owner may read it',
  );
}

/**
 * `relative()`-based containment: true iff `candidate` is at or beneath `root`.
 * Copied from `files/w2-blob-store.ts` so the journal path can never escape the
 * journals dir even through a symlink (we realpath before trusting it).
 */
function journalContained(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

const emptyJournalTotals = (): SessionJournalPage['totals'] => ({
  invocations: 0,
  failed: 0,
  agentToCliEst: 0,
  cliToAgentEst: 0,
  estimator: 'chars/4',
  malformed: 0,
});

/**
 * Read one session's journal file and fold it into a `SessionJournalPage`.
 *
 * THE PATH NEVER COMES FROM THE REQUEST: the caller passes a UUID that has
 * already been validated AND authorized (the entity read is the authz gate),
 * and we join it under `<dataDir>/journals/` ourselves. A UUID cannot contain a
 * path separator, but we still realpath-check containment (defence in depth
 * against a symlinked journals dir) before trusting the resolved path.
 *
 * Totals are computed over the WHOLE file; `records` is only the newest window.
 * Lines are read one at a time via `readline` (never the whole file as one
 * string); the parsed records are retained in memory, which is bounded by the
 * per-session invocation count — pragmatic for a per-teammate CLI journal.
 *
 * PAGINATION IS ON LINE INDEX, NOT `seq`. `seq` is a per-process counter that
 * is 0 on almost every record (one invocation = one process = one line), so it
 * is neither unique nor monotonic across the file. The stable cursor is instead
 * the record's 0-based ordinal among the valid records in file (append) order —
 * oldest = 0. `before` returns the window ending just before that ordinal, and
 * `hasMore` is true when ordinal 0 was not reached. The client derives the next
 * cursor without a per-record field: the window's oldest ordinal is
 * `totals.invocations - records.length`.
 */
async function readSessionJournal(
  dataDir: string | undefined,
  sessionId: string,
  limit: number,
  before: number | null,
): Promise<SessionJournalPage> {
  const unavailable = (
    reason: 'no_journal_file' | 'unreadable',
  ): SessionJournalPage => ({
    sessionId,
    available: false,
    unavailableReason: reason,
    totals: emptyJournalTotals(),
    records: [],
    hasMore: false,
  });

  // A node without a data root cannot have written a journal. Treat it as a
  // genuine read failure rather than a missing file — it is a config fault, not
  // a session that simply predates journaling.
  if (!dataDir) return unavailable('unreadable');

  const journalsRoot = resolvePath(dataDir, 'journals');
  const filePath = resolvePath(journalsRoot, `${sessionId}.jsonl`);
  // Pre-open string check — impossible to fail for a UUID, but it keeps the
  // containment invariant local and obvious.
  if (!journalContained(journalsRoot, filePath)) {
    throw new CollabError('not_found', `no journal for session: ${sessionId}`);
  }

  const totals = emptyJournalTotals();
  const records: SessionJournalRecord[] = [];

  try {
    // Symlink defence: the real resolved file must still sit under the real
    // journals dir. realpath throws ENOENT for a missing file, which is the
    // no-journal case handled below.
    const realFile = await realpath(filePath);
    const realRoot = await realpath(journalsRoot);
    if (!journalContained(realRoot, realFile)) {
      throw new CollabError('not_found', `no journal for session: ${sessionId}`);
    }

    const rl = createInterface({
      input: createReadStream(realFile, { encoding: 'utf8' }),
      crlfDelay: Infinity,
    });
    for await (const line of rl) {
      if (line.trim() === '') continue; // blank line, not malformed
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        totals.malformed += 1;
        continue;
      }
      const result = SessionJournalRecordSchema.safeParse(parsed);
      if (!result.success) {
        totals.malformed += 1;
        continue;
      }
      const record = result.data;
      totals.invocations += 1;
      if (record.result.exitCode !== 0) totals.failed += 1;
      totals.agentToCliEst += record.tokens.agentToCli;
      totals.cliToAgentEst += record.tokens.cliToAgent;
      records.push(record);
    }
  } catch (err) {
    if (err instanceof CollabError) throw err;
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENOENT') return unavailable('no_journal_file');
    // Any other error (permissions, I/O) is a genuine read failure — surfaced
    // as an explained empty, never a 500 for a session with no readable journal.
    return unavailable('unreadable');
  }

  // File (append) order IS oldest-first, so a record's array index is its line
  // ordinal. `before` is that ordinal; the window is the newest `limit` records
  // strictly older than it. hasMore means ordinal 0 was not included.
  const qualifying = before === null ? records : records.slice(0, Math.max(0, before));
  const hasMore = qualifying.length > limit;
  const window = hasMore ? qualifying.slice(qualifying.length - limit) : qualifying;

  return {
    sessionId,
    available: true,
    unavailableReason: null,
    totals,
    records: window,
    hasMore,
  };
}

/**
 * How long `execution.dispatch` waits for a dispatcher it just spawned to
 * actually own a PTY before giving up on pushing the envelope at it.
 *
 * Bounded and short. A spawn that has not produced a terminal in this window is
 * not necessarily broken — a cold agent CLI can be slow — but this is an HTTP
 * request, and that request's job is done once the message is durably stored.
 * Timing out here costs the caller a `delivery: 'undelivered'`, not the work.
 */
const DISPATCHER_SETTLE_TIMEOUT_MS = 15_000;

/**
 * IN-FLIGHT RETRIES SHARE THE ATTEMPT THEY RETRY (launch v3, STATUS-1).
 *
 * The command ledger answers a retry of a COMPLETED spawn — `execution_spawn`
 * records it in the same transaction as the session. It cannot answer a retry
 * that lands while the first attempt is still running: before the RPC commits
 * there is no ledger row to find, and a client that timed out (180 s) while the
 * first attempt was still provisioning or booting re-sent the same
 * clientMutationId and got a SECOND session, three times over. The ledger is
 * the durable half; this is the in-flight half. While an attempt with the same
 * principal + clientMutationId is running on this node, a retry awaits it and
 * answers its exact result (or its error). Once it settles, the entry is gone
 * and the ledger takes over. Keyed by principal so one caller can never be
 * handed another's result — the rule `ledger_replay` enforces in SQL (W2.SEC-1).
 * Sessions are node-local PTYs, so a per-process map covers the node that owns them.
 */
const inFlightCommands = new Map<string, Promise<unknown>>();

function inFlightKey(op: string, ctx: RequestContext, clientMutationId: string | undefined): string | null {
  if (!clientMutationId) return null;
  const principal = ctx.identity.kind === 'auto-owner'
    ? 'auto-owner'
    : `${ctx.identity.kind}:${ctx.identity.identityId ?? ''}`;
  return JSON.stringify([op, principal, clientMutationId]);
}

async function singleFlight<T>(key: string | null, run: () => Promise<T>): Promise<T> {
  if (key === null) return run();
  const running = inFlightCommands.get(key);
  if (running) return running as Promise<T>;
  const attempt = run();
  inFlightCommands.set(key, attempt);
  try {
    return await attempt;
  } finally {
    inFlightCommands.delete(key);
  }
}

/** `execution.dispatchers` bound: a drop-up, not a history. */
const DISPATCHERS_LIST_MAX = 50;
const DISPATCHER_SETTLE_POLL_MS = 250;

/**
 * The durable half of a dispatch request — what a human reads on the task, and
 * what the dispatcher re-reads if it wakes without having received the push.
 * Plain prose on purpose: the trusted envelope is the machine-addressed copy.
 */
function dispatchRequestBody(
  subjectId: string,
  taskId: string,
  note: string | null,
  kind: ExecutionDispatchKind | null = null,
): string {
  const lines = [
    `Dispatch requested for this task (subject \`${subjectId}\`, anchor \`${taskId}\`).`,
    '',
    'Pick the teammate, attach the memories they need to this task, spawn them on it, and reply here with who and why.',
  ];
  if (kind) lines.push('', `Start them as a ${kind} session (\`execution.spawn\` mode \`${kind}\`).`);
  if (note) lines.push('', `Requester note: ${note}`);
  return lines.join('\n');
}

export interface DispatchRequestSend {
  db: Db;
  claims: DbClaims;
  seam?: DispatchDelivery;
  taskId: string;
  subjectId: string;
  dispatcherSessionId: string;
  note: string | null;
  /**
   * The session kind the dispatcher should start (`execution.dispatch.kind`,
   * launch v3 gap 5). Null carries none — the loop executor's requests.
   */
  kind?: ExecutionDispatchKind | null;
  requesterActorId: string | null;
  requesterActorKind: string;
  requestId: string;
  clientMutationId: string;
}

/**
 * Store a dispatch request on the task AND push it at the dispatcher's terminal.
 *
 * ONE implementation, two callers — `execution.dispatch` and the loop executor.
 * They were briefly two, and the loop one simply forgot the second half: it
 * resolved a dispatcher and told it nothing, so a null-runner loop fired
 * silently forever. Two copies of "how do you ask a dispatcher for something"
 * is exactly the drift this collapses.
 *
 * Order is failure-cost order: STORE first, push second. A stored request that
 * was never delivered is recoverable — the dispatcher reads its anchor when it
 * next wakes — while a delivered request with no durable row is not. Delivery
 * is therefore REPORTED, never thrown on.
 */
async function sendDispatchRequest(
  args: DispatchRequestSend,
): Promise<{ requestMessageId: string | undefined; delivered: boolean }> {
  const { db, claims, seam, taskId, subjectId, dispatcherSessionId, note } = args;

  const posted = await db.tx(claims, async (q) =>
    q.rpc<{ messageIds: string[] }>('w2_post_message_batch', [
      [taskId],
      dispatchRequestBody(subjectId, taskId, note, args.kind ?? null),
      null,
      [],
      [],
      null,
      args.requesterActorId,
      args.clientMutationId,
    ]),
  );
  const requestMessageId = posted.messageIds[0];
  if (!seam || !requestMessageId) return { requestMessageId, delivered: false };

  const content = dispatchRequestInjection({
    messageId: requestMessageId,
    taskId,
    subjectId,
    requesterActorId: args.requesterActorId,
    requesterActorKind: args.requesterActorKind,
    destinationSessionId: dispatcherSessionId,
    note,
    ...(args.kind ? { kind: args.kind } : {}),
  });
  try {
    const reservation = await seam.reserve({
      messageId: requestMessageId,
      targetWorkSessionId: dispatcherSessionId,
      content,
      mode: 'send',
      requestId: args.requestId,
    });
    if (!reservation) return { requestMessageId, delivered: false };
    await seam.adapter.dispatch({
      ...reservation,
      content,
      requestId: args.requestId,
      principal: seam.principalFor(reservation),
    });
    return { requestMessageId, delivered: true };
  } catch {
    // The durable row already exists; an adapter failure downgrades the report,
    // it does not roll back the dispatch.
    return { requestMessageId, delivered: false };
  }
}

/**
 * The live dispatcher session for a space, or null.
 *
 * PROBES; never reads `work_sessions.status`, which is the column this function
 * exists to distrust. A session that died with its node keeps whatever status
 * it had forever — nothing is left running to write a new one — and `idle` is a
 * perfectly legal status for a session that IS alive and simply waiting for
 * input. So neither `running` nor `idle` nor their absence answers the
 * question. The PTY map does, because it IS the terminals.
 *
 * Scoped under the caller's claims, so a live dispatcher the caller cannot read
 * is invisible rather than leaked — the posture `execution.liveness` takes.
 */
async function findLiveDispatcherSession(
  db: Db,
  claims: DbClaims,
  spaceId: string,
  pty: PtyHostService,
): Promise<string | null> {
  const live = pty.liveSessionIds();
  if (live.length === 0) return null;
  const rows = await db.query<{ id: string }>(
    claims,
    `select ws.entity_id::text id
       from public.work_sessions ws
       join public.entities e on e.id = ws.entity_id
      where e.space_id = $1
        and e.deleted_at is null
        and ws.mode = 'dispatcher'
        and ws.entity_id = any($2::uuid[])
      order by ws.created_at desc
      limit 1`,
    [spaceId, live],
  );
  return rows[0]?.id ?? null;
}

/** Wait for a freshly spawned session to actually own a terminal. */
async function awaitDispatcherSettlement(pty: PtyHostService, sessionId: string): Promise<boolean> {
  const deadline = Date.now() + DISPATCHER_SETTLE_TIMEOUT_MS;
  for (;;) {
    if (pty.liveSessionIds().includes(sessionId)) return true;
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, DISPATCHER_SETTLE_POLL_MS));
  }
}

/**
 * The delivery seam `execution.dispatch` pushes its envelope through.
 *
 * Structurally the messages seam's `messageDelivery`, and optional for the same
 * reason: it carries the second database identity (`tm8_delivery_worker`) that
 * `tm8_app` provably cannot assume, so a node without that role configured must
 * still be able to dispatch. Without it the request message is still stored on
 * the task and the result says `undelivered` — a degraded mode the caller can
 * SEE, rather than a silent one.
 */
export type DispatchDelivery = NonNullable<
  W2MessagesHandoffsServiceOptions['messageDelivery']
>;

export interface RegisterHandlersOptions {
  readonly dispatchDelivery?: DispatchDelivery;
  /** This node's id, for the capacity read's `ghosts` count (403). */
  readonly nodeId?: string;
  /**
   * The lost-session reaper's stale window (`lostAfterMsFromEnv`). `ghosts`
   * counts only rows unchanged for this long, so it names what the reaper
   * would retire, not a launch whose PTY is a second away. Default 10 min.
   */
  readonly ghostStaleAfterMs?: number;
}

/**
 * `execution.dispatch.dispatcherSessionId` must name a dispatcher session of
 * THIS space. Read under the caller's claims, so a session the caller cannot
 * read is refused exactly like one in another space — nothing about it leaks.
 * Liveness is NOT checked here: a dead target falls back, it is not refused.
 */
async function assertDispatcherTarget(
  db: Db,
  claims: DbClaims,
  spaceId: string,
  sessionId: string,
): Promise<void> {
  const rows = await db.query<{ mode: string | null; space_id: string }>(
    claims,
    `select ws.mode, e.space_id::text space_id
       from public.work_sessions ws
       join public.entities e on e.id = ws.entity_id
      where ws.entity_id = $1 and e.deleted_at is null`,
    [sessionId],
  );
  const row = rows[0];
  if (!row || row.mode !== 'dispatcher' || row.space_id !== spaceId) {
    throw fail('invalid_input', `${sessionId} is not a dispatcher session in this space`, {
      reason: 'not_a_dispatcher',
    });
  }
}

/**
 * Find the space's live dispatcher session, or spawn one and wait for it.
 *
 * Shared by `execution.dispatch` and the loop executor rather than written
 * twice: two copies of "is there a dispatcher" would eventually disagree about
 * the liveness rule, and the whole reason this is server-side is that the
 * liveness rule is the part everyone gets wrong.
 */
async function resolveDispatcherSession(
  db: Db,
  claims: DbClaims,
  pty: PtyHostService,
  spawnService: SpawnService,
  spaceId: string,
  clientMutationId: string,
  preferredSessionId: string | null = null,
): Promise<{ sessionId: string; spawned: boolean }> {
  // Launch v3 gap 5: a named dispatcher (already checked by
  // `assertDispatcherTarget`) wins while it is live. One that died after the
  // caller's preview falls through to the rule below, and the result says so.
  if (preferredSessionId && pty.liveSessionIds().includes(preferredSessionId)) {
    return { sessionId: preferredSessionId, spawned: false };
  }
  const live = await findLiveDispatcherSession(db, claims, spaceId, pty);
  if (live) return { sessionId: live, spawned: false };

  // Agents can never seed teammates (that is boot's job), so a space with no
  // dispatcher teammate is a configuration fact to report, not a thing to fix
  // by inventing a persona.
  const teammates = await db.query<{ id: string }>(
    claims,
    `select tm.entity_id::text id
       from public.team_members tm
       join public.entities e on e.id = tm.entity_id
      where e.space_id = $1 and e.deleted_at is null and tm.mode = 'dispatcher'
      order by tm.created_at
      limit 1`,
    [spaceId],
  );
  const teammateId = teammates[0]?.id;
  if (!teammateId) {
    throw fail(
      'not_found',
      'this space has no dispatcher teammate; it is seeded at boot and cannot be created at runtime',
    );
  }
  const spawned = await rethrowing(() =>
    spawnService.spawn(claims, {
      spaceId,
      teamMemberId: teammateId,
      parentSessionId: null,
      projectId: null,
      mode: 'dispatcher',
      model: null,
      agentTool: null,
      reasoningEffort: null,
      accessMode: null,
      title: 'Dispatcher',
      promptExtra: null,
      clientMutationId,
    }),
  );
  await awaitDispatcherSettlement(pty, spawned.sessionId);
  return { sessionId: spawned.sessionId, spawned: true };
}

/**
 * The live `LoopExecutorPort` (dreamer-dispatcher §4.4).
 *
 * This is the seam that keeps `scheduler/jobs/loops.ts` testable: the job
 * itself imports no PTY host and no SpawnService, so it can be exercised
 * against fakes. This factory is where the real ones get attached, and it lives
 * in this file because this file is already the ONLY place that knows both
 * `Db` and `PtyHostService`.
 *
 * A firing does three things, in an order chosen so a crash between any two
 * leaves the graph honest rather than lying:
 *   1. derive the task (064) — idempotent, reused if one already exists;
 *   2. `triggered_by` from that task to the loop, BEFORE spawning, so a firing
 *      that dies mid-spawn still shows in the loop's run history;
 *   3. spawn (or route to the dispatcher), then `triggered_by` from the
 *      session too.
 */
export function createLoopExecutorPort(deps: {
  db: Db;
  pty: PtyHostService;
  spawnService: SpawnService;
  resolveOwner: () => Promise<LoopbackOwner>;
  /** Same seam `execution.dispatch` uses; absent ⇒ stored-but-undelivered. */
  dispatchDelivery?: DispatchDelivery;
  /** The execution runtime's `nodeId`: the node whose sessions `pty` speaks for. */
  nodeId?: string;
  /**
   * Tools v2 PR-C: how a firing runs a tool (docs/features/tools/SCHEDULED-RUNS.md).
   * Called with `claimsForLoop`; absent on a node with no execution block.
   */
  tools?: Pick<ToolRuntime, 'runScheduled'>;
}): LoopExecutorPort {
  const { db, pty, spawnService, resolveOwner } = deps;

  /**
   * The cross-space DUE READ only (375).
   *
   * Still the node's loopback owner — a scheduled firing has no HTTP request
   * and therefore no caller identity — but now carrying the job claim that
   * opens `loops_due_for_executor`. Without it this read is filtered to the
   * owner's own member spaces, which is exactly the bug: `require_space_member`
   * has no node-admin bypass and neither does `member_space_ids()`, so a loop
   * in a space a human created was invisible, not merely unauthorised.
   */
  const dueReadClaims = async (): Promise<DbClaims> => {
    const owner = await resolveOwner();
    return {
      identityId: owner.identityId,
      nodeAdmin: owner.isNodeAdmin,
      requestId: 'loop-executor',
      backgroundJob: 'loops.execute-due',
    };
  };

  return {
    dueReadClaims,
    /**
     * One firing's claims: the identity the due read resolved for THIS loop —
     * the human `armed_by_identity_id` names (343), while they are still an
     * active member of the loop's space.
     *
     * Deliberately carries no `backgroundJob` and no `nodeAdmin`: the firing
     * needs neither, and `resolve_actor` will name this identity's own member
     * row, so the derived task and the spawned session are attributed to the
     * human who armed the schedule rather than to the node. That is the same
     * person 343 already made the provenance root of every firing.
     */
    claimsForLoop: (loop, actAsIdentity) => ({
      identityId: actAsIdentity,
      nodeAdmin: false,
      requestId: `loop-executor:${loop.entityId}`,
    }),
    liveSessionIds: () => pty.liveSessionIds(),
    away: () => spawnService.mayNotStart(),
    comingBack: async () => db.rpc(await dueReadClaims(), 'sessions_coming_back', [deps.nodeId ?? null]),
    nodeId: deps.nodeId ?? null,
    async fire(loop, claims, firedAt, runId) {
      // Until the tool action exists (loops PR3) a tool loop is refused here, the
      // one place both the scheduled job and Run now fire through, rather than
      // run as a spawn (its persona) or a dispatch. The run records the reason.
      if (loop.action === 'tool') throw new CollabError('not_implemented', TOOL_LOOP_NOT_RUNNABLE);
      // Bridges L (D26): a post loop starts no session and derives no task. Each
      // target's text goes through the outbox; paused, held and refused groups
      // are recorded on the run, and the run settles at delivery.
      if (loop.action === 'post') {
        if (!runId) throw new CollabError('invalid_input', 'a post loop fires only as a claimed run');
        await db.tx(claims, q => q.rpc('loop_post_targets', [loop.entityId, runId]));
        return { taskId: null, sessionId: null };
      }
      // §3.4: the ACTION picks the branch, never the runner, so the port agrees
      // with the job, Run now and the projection by construction. A spawn loop
      // that lost its runner (team_member_id is `on delete set null`) is
      // refused, never routed to the space's shared dispatcher.
      const runner = loop.action === 'spawn' ? loop.teamMemberId : null;
      if (loop.action === 'spawn' && !runner) {
        throw new CollabError('invalid_input', `spawn loop ${loop.entityId} names no runner: choose the teammate it runs as`);
      }
      // The loop is its OWN launchable subject when it names none (§4.4), so
      // there is always something to derive a task from.
      const [taskId] = await resolveAssignmentAnchors(
        db, claims, loop.spaceId, [loop.subjectId ?? loop.entityId],
      );
      if (!taskId) {
        throw new Error(`derive_task_for_entity returned no task for loop ${loop.entityId}`);
      }

      /**
       * THE firing key, and the reason it carries the instant.
       *
       * `derive_task_for_entity` REUSES an open derived task, so `taskId` is
       * stable across every firing of a loop whose task nobody closed. A
       * mutation id built from (loop, task) is therefore also stable — and
       * `execution_spawn` opens with `internal.ledger_replay(cmid,
       * 'execution.spawn')` (043) unconditionally, gated only by
       * `internal.idempotency_enabled()`, which DEFAULTS ON (046; the server
       * pool sends `tm8.idempotency_enabled=on` unless
       * `TM8_IDEMPOTENCY_ENABLED=0`). On a replay hit SpawnService takes its
       * `replayed` branch, returns the ORIGINAL session id with `reused: true`
       * and boots no PTY at all.
       *
       * So a stable id makes every firing after the first a silent no-op that
       * looks like a success: the seeded Dreamer daily loop would spawn once
       * and then quietly never again. And the command ledger is not pruned on
       * this node — `retention.command-ledger` is registered as an inert stub —
       * so the poisoning is permanent, not a 24h window.
       *
       * A firing is a DISTINCT INTENT, so it gets a distinct id. Idempotency is
       * not what stops a pile-up here; the overlap guard is, and that is
       * precisely what it is for.
       */
      const firingKey = firingKeyFor(loop, firedAt, runId);

      // STABLE on purpose, and the contrast with `firingKey` is the point: this
      // edge asserts "this task belongs to this loop", which is one fact no
      // matter how many times it fires. A replay here is the correct outcome.
      await writeTriggeredBy(db, claims, taskId, loop.entityId, `loop-task:${loop.entityId}:${taskId}`);

      let sessionId: string;
      let leftOut: string[] = [];
      if (runner) {
        // Every setting the loop's form offers. One that cannot be met stops no
        // run: it is left out, and the run says so (loops/settings.ts).
        const settings = await settingsForRun(loop.config, {
          unmet: (config) => spawnService.unmetSetting(claims, { spaceId: loop.spaceId, teamMemberId: runner, ...startSettings(config) }),
          memories: async (ids) => (await db.query<{ id: string }>(claims,
            `select m.entity_id::text as id from public.memories m join public.entities e on e.id = m.entity_id
              where e.space_id = $1 and e.deleted_at is null and m.entity_id = any($2::uuid[])`, [loop.spaceId, ids])).map((row) => row.id),
        });
        leftOut = settings.leftOut;
        // The loop's instruction is launch-manifest context, not a runtime
        // prompt — the same channel `--context` uses. A bridge loop's targets
        // (D26) ride with it: each group's instruction, state and recent log.
        const promptExtra = loopLaunchContext(loop.prompt, await loadLoopTargets(db, claims, loop.entityId, runId ?? null));
        let agentBegan = false;
        const start = async (config: LoopSpawnConfig, key: string): Promise<string> => (await spawnService.spawn(claims, {
          spaceId: loop.spaceId,
          teamMemberId: runner,
          parentSessionId: null,
          taskIds: [taskId],
          ...startSettings(config),
          title: loop.title,
          promptExtra,
          clientMutationId: `loop-fire:${key}`,
        }, {
          /*
           * 348, ac1/ac2. THE FIRING'S PROVENANCE ROOT, handed over as a SERVER
           * FACT and written inside `execution_spawn`'s own transaction.
           *
           * It travels in the second argument, not in the SpawnRequest above,
           * because `SpawnRequest` is what the public `execution.spawn` handler
           * builds from wire input — a loop id there would be a client naming
           * the human whose connections its session launches with.
           *
           * This REPLACES the post-spawn `writeTriggeredBy` for this branch,
           * and the ordering is the whole point: the MCP bind runs INSIDE
           * `spawn`, and `internal.mcp_provenance` (343) reads the schedule
           * root off this very edge. Written afterwards, as it was, the edge
           * did not exist yet at bind time and every firing was lent no
           * connector that needs an account.
           *
           * It is also no longer best-effort: `execution_spawn` aborts if it
           * cannot write the edge, so a firing either has its provenance or
           * does not happen. 343's decision to give a schedule NO second
           * rooting tier (B21) depends on that.
           */
          triggeredByLoopId: loop.entityId,
        }, { agentBegins: () => { agentBegan = true; } })).sessionId;
        try {
          sessionId = await start(settings.config, firingKey);
        } catch (error) {
          // Nothing was wrong with them, and still the start was refused. Once
          // more as it ran before 480, unless it asks for no more than that. But
          // not beside an agent that may have done the work, not when somebody
          // stopped it, and not for trouble that passes: then this run has
          // failed, and the next one gets its settings.
          const before = asBefore(settings.config);
          const stopped = error instanceof SpawnError && error.detail?.reason === 'boot_cancelled';
          if (before === null || agentBegan || stopped || !isLasting(toCollabError(error))) throw error;
          leftOut.push(`It ran without its own settings, because the start with them failed: ${errorText(error).replace(/\.?$/, '.')}`);
          sessionId = await start(before, `${firingKey}:as-before`);
        }
      } else {
        // A null runner means "route through the dispatcher" (§4.4). Resolving
        // one is only half of it: a dispatcher that is never TOLD anything sits
        // idle while the loop records a successful firing. It goes through the
        // same `sendDispatchRequest` the HTTP op uses, so the two callers
        // cannot drift.
        const resolved = await resolveDispatcherSession(
          db, claims, pty, spawnService, loop.spaceId,
          `loop-dispatcher-spawn:${firingKey}`,
        );
        sessionId = resolved.sessionId;
        await sendDispatchRequest({
          db,
          claims,
          ...(deps.dispatchDelivery ? { seam: deps.dispatchDelivery } : {}),
          taskId,
          subjectId: loop.subjectId ?? loop.entityId,
          dispatcherSessionId: sessionId,
          note: loop.prompt === '' ? null : loop.prompt,
          requesterActorId: null,
          requesterActorKind: 'work_session',
          requestId: `loop-fire:${loop.entityId}`,
          clientMutationId: `loop-dispatch-request:${firingKey}`,
        });
        /*
         * 348: the session edge is still written HERE, best-effort, for the
         * dispatcher branch ONLY — and it stays run history rather than
         * becoming provenance.
         *
         * Two reasons a dispatcher must not be handed the loop id the way a
         * direct firing is. `resolveDispatcherSession` usually REUSES a live
         * dispatcher that serves the whole Space across every loop and every
         * caller, so rooting it at one loop's armer would lend that human's
         * connections to all of its other work. And when it does spawn one, the
         * dispatcher is launched to ROUTE the task, not to be the firing.
         *
         * A dispatcher-routed firing therefore still gets no connector that
         * needs an account. That is #1316's behaviour and it fails closed; the
         * worker the dispatcher goes on to spawn is an ordinary delegated
         * launch with its own bearer chain.
         */
        await writeTriggeredBy(db, claims, sessionId, loop.entityId, `loop-session:${firingKey}:${sessionId}`);
      }

      return { taskId, sessionId, leftOut: leftOut.length === 0 ? null : leftOut.join(' ') };
    },
    /** PR2 (§3.3): the max-runtime sweep and `loops.runs.stop` share one path, and it is the one a person takes. */
    async stopSession(claims, sessionId, { reason, endedReason, clientMutationId }) {
      await endSession(db, spawnService, claims, sessionId, { because: { reason, endedReason }, clientMutationId });
    },
  };
}

async function sessionOutcome(db: Db, claims: DbClaims, sessionId: string): Promise<'open' | 'completed' | 'stopped'> {
  const rows = await db.query<{ outcome: string }>(
    claims,
    `select ws.outcome from public.work_sessions ws where ws.entity_id = $1`,
    [sessionId],
  );
  const value = rows[0]?.outcome;
  if (value === undefined) throw new CollabError('not_found', 'work session not found', { details: { sessionId } });
  return value === 'completed' || value === 'stopped' ? value : 'open';
}

async function sessionProcessLive(db: Db, claims: DbClaims, sessionId: string): Promise<boolean> {
  const rows = await db.query<{ status: string }>(
    claims,
    `select ws.status from public.work_sessions ws where ws.entity_id = $1`,
    [sessionId],
  );
  const status = rows[0]?.status;
  return status === 'spawning' || status === 'running' || status === 'idle';
}

/**
 * Ends a session: its work, where that is still open (claims released, outcome
 * written), and then its process, with 171's ending facts. THE ONE WAY a person
 * (`execution.terminate`), a loop and a bridge (`/stop`) do it, so the graph
 * cannot tell them apart. A completed session that is merely still open closes
 * as `exited_clean`.
 *
 * One without a process has its ending already, by itself or with the server, and
 * may be waiting to come back (480). A second ending over it is refused, so the
 * word about its work is all that is written. The answer is the last write's.
 */
async function endSession(
  db: Db,
  spawnService: SpawnService,
  claims: DbClaims,
  sessionId: string,
  input: {
    /** The work is done: complete it rather than stop it. */
    completes?: { receiptMessageId: string | null };
    note?: string | null;
    actorId?: string | null;
    force?: boolean;
    /** Who stops it when no person does: the technical text, and the sentence a person reads. */
    because?: { reason: string; endedReason: string };
    clientMutationId: string | null;
  },
): Promise<unknown> {
  const { completes, because } = input;
  // One that tm8 cannot reach goes on, and so does its work. So that is asked before anything is written.
  const away = await spawnService.outOfReach(sessionId);
  if (away !== null && await sessionProcessLive(db, claims, sessionId)) throw fail('upstream_unavailable', away, { reason: 'host_away' });
  const outcome = await sessionOutcome(db, claims, sessionId);
  let written: unknown = { entity: { id: sessionId } };
  if (outcome === 'open') {
    written = completes
      ? await db.rpc(claims, 'complete_work_session', [sessionId, completes.receiptMessageId, input.actorId ?? null, null])
      : await db.rpc(claims, 'stop_work_session', [sessionId, because?.endedReason ?? input.note ?? null, input.actorId ?? null, null]);
  }
  if (!(await sessionProcessLive(db, claims, sessionId)) && !(await spawnService.awaitTerminal(sessionId)).live) return written;
  const finished = outcome === 'completed' || (outcome === 'open' && completes !== undefined);
  const { commandResult } = await rethrowing(() =>
    spawnService.terminate(claims, sessionId, {
      force: input.force ?? false,
      clientMutationId: input.clientMutationId,
      ...(because ? { reason: because.reason } : {}),
      ...(finished
        ? CLOSED_AFTER_COMPLETION
        : because ? { endedKind: 'stopped_by_operator' as const, endedReason: because.endedReason } : {}),
    }),
  );
  return commandResult;
}

/**
 * Bridges B1b-4: the command executor's worker seam (v2 §4.3). A `/work`
 * worker is spawned as the linked member, on its task, with the bridge
 * origins handed over as a SERVER fact (B1b-3: written with the session in
 * the spawn's own transaction, so the worker never runs without them).
 */
export function createBridgeWorkerPort(deps: { db: Db; spawnService: SpawnService }): {
  spawnWorker: BridgeCommandPorts['spawnWorker'];
  stopWorker: BridgeCommandPorts['stopWorker'];
  resumeWorker: BridgeCommandPorts['resumeWorker'];
} {
  const { db, spawnService } = deps;
  return {
    async spawnWorker(claims, request) {
      // 444 (coordinator ruling, security): a Slack thread session hangs under
      // the bridge's target session, but launches EXACTLY as a /work worker from
      // the same bridge would. The parent's posture (access mode, credential
      // sources) is not inherited (inheritPosture null), and its mode is 'worker',
      // never a coordinated worker reporting to the target. Without a parent this
      // is the /work launch unchanged.
      const grouped = request.parentSessionId ? { parentSessionId: request.parentSessionId, inheritPosture: null } : { parentSessionId: null };
      const spawned = await rethrowing(() => spawnService.spawn(claims, {
        spaceId: request.spaceId,
        teamMemberId: request.teamMemberId,
        ...grouped,
        taskIds: request.taskId ? [request.taskId] : [],
        projectId: request.projectId,
        mode: request.parentSessionId ? 'worker' : null,
        model: null,
        agentTool: null,
        reasoningEffort: request.effort,
        accessMode: null,
        title: request.title,
        promptExtra: request.promptExtra ?? null,
        clientMutationId: request.clientMutationId,
      }, { bridgeOrigins: request.origins }));
      return { sessionId: spawned.sessionId };
    },
    async resumeWorker(claims, sessionId, input) {
      const resumed = await rethrowing(() => spawnService.resume(claims, { sessionId, clientMutationId: input.clientMutationId }));
      return { sessionId: resumed.sessionId };
    },
    async stopWorker(claims, sessionId, { reason, clientMutationId }) {
      await endSession(db, spawnService, claims, sessionId, { because: { reason, endedReason: reason }, clientMutationId });
    },
  };
}

/** One target of a bridge loop as its worker sees it at launch (406's loop_fire_targets). */
export interface LoopTargetContext {
  bridgeId: string;
  name: string;
  purpose: string | null;
  instruction: string | null;
  state: 'live' | 'paused' | 'quiet' | 'ended';
  recent: Array<{ messageId: string; at: string; from: string; text: string }>;
}

/** The targets, and for a claimed run the `paused`/`pending` result per group. */
async function loadLoopTargets(db: Db, claims: DbClaims, loopId: string, runId: string | null): Promise<LoopTargetContext[]> {
  return db.tx(claims, q => q.rpc<LoopTargetContext[]>('loop_fire_targets', [loopId, runId, 15]));
}

const TARGET_STATE_NOTE: Record<LoopTargetContext['state'], string> = {
  live: 'post here',
  paused: 'PAUSED: do not post here this run',
  quiet: 'in quiet hours: an unprompted post is held and only your newest is sent when they end; replies go at once',
  ended: 'REMOVED: do not post here',
};

/**
 * The launch context of a bridge loop's worker (v2 §2.2): the loop's own
 * instruction, then each target group with its own instruction, its state and
 * its recent log, and how to post (`tm8 message send --to <bridge>`). Null
 * when there is neither a prompt nor a target.
 */
export function loopLaunchContext(prompt: string, targets: readonly LoopTargetContext[]): string | null {
  if (targets.length === 0) return prompt === '' ? null : prompt;
  const lines: string[] = [];
  if (prompt !== '') lines.push(prompt, '');
  lines.push('Groups this loop updates (post with `tm8 message send --to <bridge-id> "<text>"`; it is signed with your handle):');
  for (const t of targets) {
    lines.push('', `## ${t.name || 'group'} — bridge ${t.bridgeId} (${TARGET_STATE_NOTE[t.state]})`);
    if (t.purpose) lines.push(`Purpose: ${t.purpose}`);
    if (t.instruction) lines.push(`Instruction for this group: ${t.instruction}`);
    if (t.recent.length) {
      lines.push('Recent messages:');
      for (const m of t.recent) lines.push(`- [${m.at}] ${m.from}: ${m.text.replace(/\s+/g, ' ')}`);
    }
  }
  return lines.join('\n');
}

/** Run history is the loop's inbound edge set; best-effort, never fatal. */
async function writeTriggeredBy(
  db: Db,
  claims: DbClaims,
  srcId: string,
  loopId: string,
  clientMutationId: string,
): Promise<void> {
  try {
    await db.tx(claims, async (q) => {
      await q.rpc('write_edge', [
        srcId, loopId, 'triggered_by',
        JSON.stringify({ firedAt: new Date().toISOString() }),
        null, clientMutationId,
      ]);
    });
  } catch {
    // A duplicate edge (a re-derived task firing twice) is not a failure, and
    // provenance is never worth failing a live firing for.
  }
}

function registerHandlers(
  registry: HandlerRegistry,
  spawnService: SpawnService,
  graph: DbGraphPort,
  db: Db,
  resolveOwner: () => Promise<LoopbackOwner>,
  pty: PtyHostService,
  sessionCap: number,
  dataDir: string | undefined,
  options: RegisterHandlersOptions = {},
): void {
  /**
   * A21 — execution.liveness (C-1). The ONE authority on "is there a live
   * terminal" is this process's PTY map; recorded work_sessions.status can be
   * stale between boots (ghost reconciliation runs at startup only). Answered
   * point-in-time, never cached.
   */
  registry.register('execution.liveness', async (ctx) => {
    const owner = await resolveOwner();
    const claims = claimsFor(owner, ctx);
    const spaceId = requireUuidParam(ctx, 'spaceId');
    // Authorization IS the space read under the caller's claims: RLS answers
    // membership, and an unreadable space is indistinguishable from a missing
    // one — the spaces.get precedent, leaking nothing about foreign spaces.
    const spaces = await db.query<{ id: string }>(
      claims,
      'select s.id from public.spaces s where s.id = $1',
      [spaceId],
    );
    if (!spaces[0]) throw new CollabError('not_found', `no such space: ${spaceId}`);
    // Scope the process-wide PTY map to THIS space's work_sessions, still
    // under the caller's claims — a live id the caller cannot read stays
    // invisible rather than leaking another space's session id.
    const live = pty.liveSessionIds();
    if (spawnService.away() !== null && options.nodeId !== undefined) {
      // A session host does not answer (490). Until it does, nobody knows better than the record, and an agent that
      // goes on there must not read as gone.
      const recorded = await db.query<{ id: string }>(claims,
        `select entity_id as id from public.work_sessions where node_id = $1 and status in ('spawning', 'running', 'idle')`, [options.nodeId]);
      for (const { id } of recorded) if (!live.includes(id)) live.push(id);
    }
    // `recorded_live` rides the same read for `liveSessionCount`: a PTY-map
    // entry whose record says the session ended is NOT a live session (the
    // map can outlive the process it names), so the count needs both truths.
    // `liveEntityIds` stays the PTY map verbatim — the UI's `statusOf` already
    // intersects it with the recorded status per session.
    const rows = live.length === 0
      ? []
      : await db.query<{ id: string; recorded_live: boolean | null }>(
          claims,
          `select e.id, ws.status in ('spawning', 'running', 'idle') as recorded_live
             from public.entities e
             left join public.work_sessions ws on ws.entity_id = e.id
            where e.space_id = $1 and e.kind = 'work_session'
              and e.deleted_at is null and e.id = any($2::uuid[])`,
          [spaceId, live],
        );
    // 403: `used` and `ghosts` in ONE read of ONE population, node-wide as the
    // spawn gate counts it (`session_capacity` is a definer; the plain-SQL
    // count under the caller's RLS saw only the caller's spaces). `ghosts` is
    // the share of `used` the reaper would retire: on THIS node, no PTY here,
    // unchanged for its stale window.
    // OPT-IN (`?ghosts=1`): `capacity` is `.strict()` in the contract, so a
    // client that does not ask gets exactly the bytes it got before.
    const wantGhosts = options.nodeId !== undefined && ctx.query.get('ghosts') === '1';
    const capacityRows = await db.query<{ used: number | string; ghosts: number | string | null }>(
      claims,
      'select used, ghosts from public.session_capacity($1, $2::uuid[], make_interval(secs => $3))',
      [wantGhosts ? options.nodeId : null, live, (options.ghostStaleAfterMs ?? 10 * 60_000) / 1000],
    );
    const capacity = capacityRows?.[0];
    const ghosts = wantGhosts && capacity?.ghosts != null ? Number(capacity.ghosts) : undefined;
    // Live chats ride the same read as live sessions (status strip) — see
    // `live-counts.ts` for what "live" and "working" mean for a chat.
    const chatRows = await db.query<LiveChatCountRow>(claims, LIVE_CHAT_COUNTS_SQL, [spaceId]);
    const chats = chatRows?.[0];
    // The durable event high-water mark, read AS THE CALLER — the same bound
    // read the WS `subscribe` path already does (main.ts's `highWaterMark`),
    // through the same class, so there is exactly one implementation of "no
    // row is not zero". It rides this response because a client that is
    // opening a space needs the mark and `nodeBootId` together and already
    // awaits this read: carrying it costs no extra round trip, and without it
    // the client's only way to find the end of the log is to page all of it.
    const eventHwm = await db.tx(claims, (q) => new PgDurableSeqSource(q).latest(spaceId));
    const result: ExecutionLiveness = {
      liveEntityIds: rows.map((r) => r.id),
      liveSessionCount: rows.filter((r) => r.recorded_live === true).length,
      ...(chats
        ? { liveChatCount: Number(chats.live), workingChatCount: Number(chats.working) }
        : {}),
      nodeBootId: NODE_BOOT_ID,
      checkedAt: new Date().toISOString(),
      capacity: {
        used: Number(capacity?.used ?? 0),
        total: sessionCap,
        ...(ghosts !== undefined && Number.isFinite(ghosts) ? { ghosts } : {}),
      },
      eventHwm,
    };
    return json(result);
  });
  /**
   * execution.dispatchers (launch v3 gap 5) — the space's dispatcher sessions
   * for the launch card's dispatch-target drop-up, newest first. Stopped ones
   * are listed with `live: false`.
   *
   * Membership-gated exactly as `execution.liveness` is: the space is read
   * under the caller's claims and an unreadable one is `not_found`. Liveness is
   * the PTY map, never `work_sessions.status` (see `findLiveDispatcherSession`).
   * `queuedCount` is null: what a dispatcher has not yet routed is not a column
   * anywhere, and a pending-delivery count would answer a different question.
   * `title` and `purpose` (the teammate's role) are untrusted display text.
   */
  registry.register('execution.dispatchers', async (ctx) => {
    const owner = await resolveOwner();
    const claims = claimsFor(owner, ctx);
    const spaceId = requireUuidParam(ctx, 'spaceId');
    const spaces = await db.query<{ id: string }>(
      claims,
      'select s.id from public.spaces s where s.id = $1',
      [spaceId],
    );
    if (!spaces[0]) throw new CollabError('not_found', `no such space: ${spaceId}`);
    const rows = await db.query<{
      session_id: string;
      team_member_id: string | null;
      teammate_name: string | null;
      title: string | null;
      purpose: string | null;
    }>(
      claims,
      `select ws.entity_id::text session_id,
              tm.entity_id::text team_member_id,
              tm.name teammate_name,
              ws.title,
              nullif(btrim(tm.role), '') purpose
         from public.work_sessions ws
         join public.entities e on e.id = ws.entity_id
         left join lateral (
           select m.entity_id, m.name, m.role
             from public.edges r
             join public.team_members m on m.entity_id = r.src_id
             join public.entities me on me.id = m.entity_id and me.deleted_at is null
            where r.dst_id = ws.entity_id and r.type = 'participates_in'
            order by r.created_at
            limit 1
         ) tm on true
        where e.space_id = $1 and e.deleted_at is null and ws.mode = 'dispatcher'
        order by ws.created_at desc, ws.entity_id desc
        limit ${DISPATCHERS_LIST_MAX}`,
      [spaceId],
    );
    const live = new Set(pty.liveSessionIds());
    const result: ExecutionDispatchers = {
      // A session whose teammate is gone (or unreadable) has no one to name.
      dispatchers: rows.flatMap((row) =>
        row.team_member_id === null
          ? []
          : [{
              sessionId: row.session_id,
              teamMemberId: row.team_member_id,
              teammateName: row.teammate_name ?? '',
              title: row.title ?? '',
              purpose: row.purpose,
              live: live.has(row.session_id),
              queuedCount: null,
            }],
      ),
    };
    return json(result);
  });
  /**
   * execution.journal — the ONLY path from a teammate's on-disk CLI journal
   * (`<dataDir>/journals/<sessionId>.jsonl`) to a browser. The session id is
   * validated as a uuid and resolved as a `work_session` entity under the
   * caller's claims — that entity read IS the authorization gate (RLS answers
   * membership; an unreadable session is indistinguishable from a missing one,
   * exactly as `execution.liveness` treats a foreign space). The file path is
   * then constructed server-side; it never comes from the request.
   */
  registry.register('execution.journal', async (ctx) => {
    const owner = await resolveOwner();
    const claims = claimsFor(owner, ctx);
    const sessionId = requireUuidParam(ctx, 'workSessionId');
    const sessions = await db.query<{ id: string; credential_allowed: boolean }>(
      claims,
      `select e.id, public.session_stream_credential_allowed(e.id) as credential_allowed
         from public.entities e
        where e.id = $1 and e.kind = 'work_session' and e.deleted_at is null`,
      [sessionId],
    );
    if (!sessions[0]) {
      throw new CollabError('not_found', `no such work session: ${sessionId}`);
    }
    // Doc 13 §3h (257): the journal is a VIEW path like the PTY. A session on a
    // private credential is readable by that credential's owner only.
    if (!sessions[0].credential_allowed) throw privateCredentialSessionRefusal();

    const rawLimit = ctx.query.get('limit');
    let limit = JOURNAL_LIMIT_DEFAULT;
    if (rawLimit !== null && rawLimit !== '') {
      const parsed = Number.parseInt(rawLimit, 10);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new CollabError('invalid_input', `limit must be a positive integer, got ${rawLimit}`);
      }
      limit = Math.min(parsed, JOURNAL_LIMIT_MAX);
    }

    const rawBefore = ctx.query.get('before');
    let before: number | null = null;
    if (rawBefore !== null && rawBefore !== '') {
      const parsed = Number.parseInt(rawBefore, 10);
      // `before` is a 0-based line ordinal (see readSessionJournal), not a seq.
      if (!Number.isInteger(parsed) || parsed < 0) {
        throw new CollabError('invalid_input', `before must be a non-negative integer, got ${rawBefore}`);
      }
      before = parsed;
    }

    return json(await readSessionJournal(dataDir, sessionId, limit, before));
  });
  /**
   * execution.launch — the session's stored spawn configuration.
   *
   * NO ENTITY PRE-CHECK, unlike `execution.journal` above, and that is not an
   * oversight. The journal handler has to resolve the entity first because its
   * payload comes from the FILESYSTEM, where RLS cannot reach; here the payload
   * IS a row, and `session_manifests_select` already requires
   * `entity_readable(work_session_id)`. A second read would only re-answer the
   * question the policy is about to answer anyway, and would introduce a
   * difference between "no such session" and "no manifest for it" that this
   * surface must not expose: a session the caller cannot read must look exactly
   * like a session that has no manifest.
   *
   * The prompts are returned VERBATIM and are NOT recomposed when absent. A
   * pre-073 session has no recorded prompt and says so; the alternative —
   * running `composePrompt` over the stored manifest — would render today's
   * build's output as though it were the text that agent received.
   */
  /**
   * execution.bootState (404) — a session's boot from its row: status, boot
   * phase, ended reason. Read under the caller's claims, so an unreadable
   * session is a not_found like a missing one. `tm8 session spawn` polls this
   * while it waits, instead of the full entity detail.
   */
  registry.register('execution.bootState', async (ctx) => {
    const owner = await resolveOwner();
    const claims = claimsFor(owner, ctx);
    const sessionId = requireUuidParam(ctx, 'workSessionId');
    const rows = await db.query<{
      status: WorkSessionStatus;
      boot_phase: string | null;
      boot_phase_at: Date | string | null;
      ended_reason: string | null;
    }>(
      claims,
      `select ws.status, ws.boot_phase, ws.boot_phase_at, ws.ended_reason
         from public.work_sessions ws
         join public.entities e on e.id = ws.entity_id
        where ws.entity_id = $1 and e.deleted_at is null`,
      [sessionId],
    );
    const row = rows[0];
    if (!row) throw new CollabError('not_found', `no such work session: ${sessionId}`);
    const state: WorkSessionBootState = {
      sessionId,
      status: row.status,
      ...bootPhaseFacts({ ws_boot_phase: row.boot_phase, ws_boot_phase_at: row.boot_phase_at }),
      endedReason: row.ended_reason,
    };
    return json(state);
  });
  registry.register('execution.launch', async (ctx) => {
    const owner = await resolveOwner();
    const claims = claimsFor(owner, ctx);
    const sessionId = requireUuidParam(ctx, 'workSessionId');

    const rows = await db.query<{
      manifest: unknown;
      env_var_names: string[] | null;
      system_prompt: string | null;
      task_prompt: string | null;
      created_at: Date | string;
      launched_by: string | null;
    }>(
      claims,
      // `launched_by` (330) is the parent the spawn resolved — what the
      // receipt's `parent` row reports, read the way entity-read reads it.
      `select sm.manifest, sm.env_var_names, sm.system_prompt, sm.task_prompt, sm.created_at,
              (select lb.dst_id::text from public.edges lb
                where lb.src_id = sm.work_session_id and lb.type = 'launched_by' limit 1) as launched_by
         from public.session_manifests sm
        where sm.work_session_id = $1`,
      [sessionId],
    );

    const row = rows[0];
    if (!row) {
      const empty: SessionLaunchRecord = {
        sessionId,
        available: false,
        unavailableReason: 'no_manifest_row',
        manifest: null,
        envVarNames: [],
        prompts: { system: null, task: null, unavailableReason: 'not_recorded' },
        recordedAt: null,
        launchContext: null,
      };
      return json(empty);
    }

    // `manifest` is jsonb and arrives parsed. It is passed through UNVALIDATED
    // on purpose (see SessionLaunchRecord) — but it must still be an object,
    // because the DB CHECK guarantees that and a reader is entitled to rely on
    // it rather than defending against a bare scalar.
    const manifest =
      typeof row.manifest === 'object' && row.manifest !== null && !Array.isArray(row.manifest)
        ? (row.manifest as Record<string, unknown>)
        : null;

    const result: SessionLaunchRecord = {
      sessionId,
      available: true,
      unavailableReason: null,
      manifest,
      envVarNames: row.env_var_names ?? [],
      prompts: {
        system: row.system_prompt,
        task: row.task_prompt,
        // One reason for both, because they are recorded together: either this
        // launch was captured or it predates capture. A launch that genuinely
        // sent no system prompt still has a recorded (empty-trimmed → null)
        // value, which is indistinguishable here — and is the reason the UI
        // labels this "not recorded" rather than "no prompt was sent".
        unavailableReason:
          row.system_prompt === null && row.task_prompt === null ? 'not_recorded' : null,
      },
      recordedAt:
        row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      launchContext: manifest ? await projectLaunchContext(db, claims, manifest) : null,
      connectorAccounts: await projectConnectorAccounts(db, claims, sessionId),
      ...launchReceiptOf(manifest, row.launched_by),
    };
    return json(result);
  });
  /**
   * execution.transcript — what the agent SAID, completing told/did/said beside
   * `execution.launch` and `execution.journal`.
   *
   * Authorized exactly like `execution.journal`, and for the same reason: the
   * payload comes from the FILESYSTEM, where RLS cannot reach, so the
   * work_session entity read under the caller's claims IS the gate. Every
   * component of the path is then derived from that row's own columns
   * (`recordPlaceOf`) — the request contributes nothing but a uuid.
   */
  registry.register('execution.transcript', async (ctx) => {
    const owner = await resolveOwner();
    const claims = claimsFor(owner, ctx);
    const sessionId = requireUuidParam(ctx, 'workSessionId');

    const rows = await db.query<{
      native_session_id: string | null;
      workdir_path: string | null;
      workdir_mode: string | null;
      agent_tool: string | null;
      agent_config_dir: string | null;
      model: string | null;
      words_open: boolean;
    }>(
      claims,
      `select ws.native_session_id, ws.workdir_path, ws.workdir_mode, ws.agent_tool,
              ws.agent_config_dir, ws.model, public.session_words_open(e.id) as words_open
         from public.entities e
         join public.work_sessions ws on ws.entity_id = e.id
        where e.id = $1 and e.kind = 'work_session' and e.deleted_at is null`,
      [sessionId],
    );
    const session = rows[0];
    if (!session) {
      throw new CollabError('not_found', `no such work session: ${sessionId}`);
    }
    // 489: the one rule for the words of a session, here and in Talk. The row
    // was readable, so what is left of it is 257: owner-only on a private
    // credential, as for the journal.
    if (!session.words_open) throw privateCredentialSessionRefusal();

    const rawLast = ctx.query.get('last');
    let last = TRANSCRIPT_LAST_DEFAULT;
    if (rawLast !== null && rawLast !== '') {
      const parsed = Number.parseInt(rawLast, 10);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new CollabError('invalid_input', `last must be a positive integer, got ${rawLast}`);
      }
      last = Math.min(parsed, TRANSCRIPT_LAST_MAX);
    }

    /*
     * THE PAGE-BACK CURSOR — a byte offset taken from a previous page's
     * `windowStart`, and the only thing a request may ever say about the file.
     * It names a POSITION INSIDE the file the session's own row already chose;
     * it cannot name a file. The authorization story above is unchanged: the
     * work_session entity read under the caller's claims is still the gate,
     * and every path component still comes from that row.
     *
     * Positive, like `last`. 0 is the start of the file, where `hasOlder` is
     * already false, so a client that reads its own cursor never sends it.
     */
    const rawBefore = ctx.query.get('before');
    let before: number | undefined;
    if (rawBefore !== null && rawBefore !== '') {
      const parsed = Number.parseInt(rawBefore, 10);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new CollabError(
          'invalid_input',
          `before must be a positive integer, got ${rawBefore}`,
        );
      }
      before = parsed;
    }

    // `files=1` also scans the WHOLE transcript for Edit/Write tool calls —
    // "what did this session change", answerable without a worktree, labelled
    // source:'transcript' (observed tool calls, not git).
    const includeFileChanges = ctx.query.get('files') === '1';

    return json(
      await readSessionTranscript({
        ...await recordPlaceOf({
          sessionId, agentTool: session.agent_tool, nativeSessionId: session.native_session_id, workdirMode: session.workdir_mode,
          workdirPath: session.workdir_path, agentConfigDir: session.agent_config_dir,
        }, dataDir),
        last,
        ...(before === undefined ? {} : { before }),
        includeFileChanges,
        // The launch model, for the context reading's capacity — a column of
        // the same authorized row, never a request parameter.
        runtimeModel: session.model,
      }),
    );
  });
  // The worktree-less half of the Changes rail — beside the transcript, whose
  // authorization (session row under the caller's claims) it shares.
  const checkouts = sessionCheckoutHandlers({ db, resolveOwner, ...(dataDir === undefined ? {} : { dataDir }) });
  registry.register('execution.gitCheckouts', checkouts.gitCheckouts);
  registry.register('execution.gitCheckoutDiff', checkouts.gitCheckoutDiff);
  registry.registerAll({
    'launch.claudeConnectors': requireHumanSession(claudeConnectorsHandler({ spawnService, owner: resolveOwner }),
      'your Claude connectors are shown to you only, in a session you signed in to'),
  });
  registry.register('execution.spawn', (ctx) =>
    singleFlight(inFlightKey('execution.spawn', ctx, commandEnvelope(ctx).clientMutationId), () =>
      executionSpawn(ctx)));
  const executionSpawn = async (ctx: RequestContext) => {
    const input = ctx.body as ExecutionSpawnInput;
    // The handler's own reads and writes, around SpawnService's: together they
    // are the request's whole server-side time (`timings` on the result).
    const timer = new SpawnPhaseTimer();

    const owner = await timer.time('handler.resolveOwner', () => resolveOwner());
    const envelope = commandEnvelope(ctx);
    const claims = claimsFor(owner, ctx, envelope);
    // 256 (W7p, ruling A') and W7b: a link session launches only through
    // spaceLinks.invoke under its link (allow_spawn on), before anything is
    // read or written. See identity/link-bearer.ts.
    refuseLinkBearerSpawn(ctx, claims);

    // 321 (Craft doc §4): an about edge written at spawn lets the session's agent
    // command the caller's craft workspace, so only a person names it, or a chat
    // runtime for its own sessions (work_session_about re-checks both). Refused
    // here, before a worktree is provisioned for a spawn that cannot finish. A
    // runtime bearer whose row names no chat has no sessions of its own to bind.
    if (input.aboutEntityId !== undefined && ctx.identity.kind === 'bearer'
      && !isHumanAuthKind(ctx.identity.authKind) && runtimeChatIdOf(ctx) === null) {
      throw fail('forbidden', 'only a person, or a chat for its own sessions, sets aboutEntityId', { reason: 'about_not_allowed' });
    }
    // The agent acts with the person's own mail and files, so a person says so.
    // An agent's bearer carries its launcher's identity and must not decide it.
    if (input.claudeConnectors?.length) {
      if (ctx.identity.kind === 'bearer' && !isHumanAuthKind(ctx.identity.authKind)) {
        throw fail('forbidden', 'only a person can give a session connectors from their own Claude account', { reason: 'claude_connectors_not_allowed' });
      }
      const odd = input.claudeConnectors.find((pick) => !isConnectorPick(pick));
      if (odd) throw fail('invalid_input', `claudeConnectors names something that is not a connector of a claude.ai account: ${odd.name}`, { reason: 'claude_connectors_invalid' });
    }
    if (input.storyId !== undefined && (input.taskIds !== undefined || input.newTask !== undefined || input.forceNewTask !== undefined)) {
      throw fail('invalid_input', 'storyId cannot be combined with taskIds, newTask or forceNewTask', { reason: 'story_spawn_conflict' });
    }
    // Launch v3 gap 4: `newTask` IS the session's task, so naming others (or
    // asking for one to be derived) beside it is refused by name, first.
    if (input.newTask && ((input.taskIds?.length ?? 0) > 0 || input.forceNewTask === true)) {
      throw fail('invalid_input', 'newTask cannot be combined with taskIds or forceNewTask', {
        reason: 'new_task_conflict',
      });
    }

    // `selection` names exact memories, skills and references (design 01a0d348 §5.1).
    // Refused by name BEFORE anything is written — resolving the anchors
    // below may mint a derived task, and a launch that is going to be refused
    // must not leave one behind. loadSpawnContext re-checks inside its own
    // transaction, for an id deleted in between.
    if (input.selection) {
      const selection = input.selection;
      await timer.time('handler.assertSelectionIds', () =>
        db.tx(claims, (q) => assertSelectionIds(q, input.spaceId, selection)));
    }

    // taskIds accepts any entity and resolves it to a task assignment.
    // Direct storyId bypasses derivation and is persisted by execution_spawn.
    const anchorPairs: Array<{ subjectId: string; taskId: string }> = [];
    const taskIds = input.taskIds?.length
      ? await timer.time('handler.resolveAssignmentAnchors', () => rethrowing(() =>
          resolveAssignmentAnchors(
            db, claims, input.spaceId, input.taskIds ?? [], input.forceNewTask ?? false, anchorPairs,
          ),
        ))
      : undefined;

    // Spawn-on-story: a launch ON a story runs on the task derived from it.
    // Put that task in the story (a `contains` root) unless the story's trail
    // already reaches it, so the session's `working_on` edge shows in the
    // story and the prompt's story read below finds it. Before the spawn, so
    // the hand-over sees it; best-effort, so a story never refuses a launch.
    try {
      for (const r of await timer.time('handler.putDerivedTasksInStories', () => putDerivedTasksInStories(db, claims, anchorPairs))) {
        if (r.outcome === 'failed') {
          console.warn(`[tm8:spawn] derived task ${r.taskId} not put in story ${r.storyId}: ${r.error ?? 'unknown'}`);
        }
      }
    } catch (error) {
      console.warn(`[tm8:spawn] story membership for derived tasks skipped: ${error instanceof Error ? error.message : String(error)}`);
    }

    // 176 — A CHAT IS THE PARENT OF WHAT IT SPAWNS.
    //
    // `tm8_delegate` reaches here on an `agent_runtime` bearer and has never
    // been able to name a parent: a chat had no entity id to name, so every
    // worker a chat dispatched was born an orphan and its `<reply_address>`
    // pointed at nothing. The bearer's own `runtime_chat_id` is that id, and it
    // is a server fact off the session row, so it is safe to use as provenance.
    //
    // An EXPLICIT `parentSessionId` still wins. A human driving `execution.spawn`
    // through a chat's credential may legitimately parent the worker elsewhere,
    // and silently overriding a stated parent with an ambient one would make the
    // argument a lie.
    /**
     * B10 — and the paragraph above is still exactly true for a HUMAN
     * credential. `resolveSpawnParentId` is where the whole decision now lives,
     * including its one new rule: a chat runtime may only parent what it spawns
     * on ITSELF. That file carries the reasoning and the enumeration of what
     * else the credential can reach; this is deliberately one call, because a
     * default expression here plus a guard beside it is two statements about
     * one question that can disagree.
     */
    const sourceWorkSessionId = ctx.identity.kind === 'bearer' ? ctx.identity.workSessionId : undefined;
    const parentSessionId = resolveSpawnParentId(ctx, input.parentSessionId ?? sourceWorkSessionId);
    // An agent that names no project works where its chat or session does.
    const inheritedProjectId = await timer.time('handler.inheritedSpawnProjectId', () => inheritedSpawnProjectId(db, claims, {
      input,
      agentCaller: isChatRuntimeBearer(ctx) || sourceWorkSessionId !== undefined,
      parentId: parentSessionId,
    }));
    const request: SpawnRequest = {
      spaceId: input.spaceId,
      teamMemberId: input.teamMemberId,
      parentSessionId,
      ...(taskIds ? { taskIds } : {}),
      ...(input.storyId ? { storyId: input.storyId } : {}),
      ...(input.aboutEntityId ? { aboutEntityId: input.aboutEntityId } : {}),
      // A chat runtime spawns under its own chat (resolveSpawnParentId); its
      // sessions inherit what the chat is about (321 work_session_about).
      ...(isChatRuntimeBearer(ctx) && runtimeChatIdOf(ctx) ? { aboutFromChatId: runtimeChatIdOf(ctx)! } : {}),
      ...(sourceWorkSessionId ? { sourceWorkSessionId } : {}),
      ...(input.newTask ? { newTask: { title: input.newTask.title } } : {}),
      projectId: input.projectId ?? inheritedProjectId,
      ...(input.workdir ? { workdir: input.workdir } : {}),
      ...(input.interactionProfileId ? { interactionProfileId: input.interactionProfileId } : {}),
      ...(input.confirmUntrusted ? { confirmUntrusted: true } : {}),
      mode: input.mode ?? null,
      model: input.model ?? null,
      agentTool: input.agentTool ?? null,
      reasoningEffort: input.reasoningEffort ?? null,
      accessMode: input.accessMode ?? null,
      credentialSources: input.credentialSources ?? null,
      credentialSource: input.credentialSource ?? null,
      // A space credential id only — never an account id (I1). Membership and
      // the credential's space are re-checked at spawn (206).
      spaceCredentialIds: input.spaceCredentialIds ?? null,
      title: input.title ?? null,
      promptExtra: input.promptExtra ?? null,
      ...(input.memoryIds?.length ? { memoryIds: input.memoryIds } : {}),
      ...(input.selection ? { selection: input.selection } : {}),
      ...(input.mcpSelections !== undefined ? { mcpSelections: input.mcpSelections } : {}),
      ...(input.selectionReasons ? { selectionReasons: input.selectionReasons } : {}),
      ...(input.contextBudgets ? { contextBudgets: input.contextBudgets } : {}),
      ...(input.jevRunId ? { jevRunId: input.jevRunId } : {}),
      ...(input.harnessSurface ? { harnessSurface: input.harnessSurface } : {}),
      ...(input.plugins ? { plugins: input.plugins } : {}),
      ...(input.claudeConnectors?.length && claims.identityId
        ? { claudeConnectors: { by: claims.identityId, picks: input.claudeConnectors } } : {}),
      // Spread rather than `?? undefined` so an absent geometry stays ABSENT:
      // PtyHostService's clampDim falls back to 80x24 on any falsy value, and
      // an explicit `cols: undefined` would read the same way — but only the
      // omitted form survives the exactOptionalPropertyTypes contract
      // SpawnRequest is written under.
      ...(input.cols === undefined ? {} : { cols: input.cols }),
      ...(input.rows === undefined ? {} : { rows: input.rows }),
      clientMutationId: envelope.clientMutationId ?? null,
    };

    // ANSWERED AT ADMISSION: the row exists (`spawning`, boot phase
    // `admitted`) and the boot runs on in this process, recording each phase
    // on the row, which is how the caller follows it from here (404). A boot
    // that fails says so on the row, not in this response.
    // The boot starts once this answer is assembled (`answered`, settled in
    // the finally below), so the two do not compete for the pool.
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => { answer = resolve; });
    try {
      const { admission, boot } = await rethrowing(() => spawnService.admit({ ...claims, mcpSource: {
        authSessionId: ctx.identity.sessionId,
        sessionId: ctx.identity.workSessionId ?? ctx.identity.runtimeChatId,
      } }, request, undefined, { bootAfter: answered, keep: true }));
      for (const [phase, ms] of Object.entries(admission.timings.phases)) timer.record(phase, ms);
      const { sessionId } = admission;

      // 327: a session records the chat or session that launched it (its
      // `launched_by`, 330) as `authored_from`, like every other entity a session or chat makes, so
      // "created here" is one edge for every kind. Never at the spawn's expense.
      // A fact about the launch, so it is true from admission.
      const spawnOrigin = ctx.identity.workSessionId ?? ctx.identity.runtimeChatId;
      if (spawnOrigin && parentSessionId === spawnOrigin) {
        try {
          await timer.time('handler.recordAuthoredFrom', () =>
            db.tx(claims, (q) => q.rpc('record_authored_from', [sessionId, spawnOrigin])));
        } catch (error) {
          console.warn(`[tm8:spawn] authored_from not recorded for ${sessionId}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }

      // The Ask Jev run this launch came from (§6: per-launch cost). Linked once
      // the launch is admitted — the cost is the launch's whether or not its boot
      // succeeds — and never at its expense: a run that is absent, in another
      // space or someone else's is logged, not turned into a failed launch.
      if (input.jevRunId) {
        const runId = input.jevRunId;
        try {
          const linked = await timer.time('handler.linkJevRun', () =>
            db.tx(claims, (q) => linkSession(q, runId, sessionId, input.spaceId)));
          if (!linked) {
            console.warn(`[tm8:jev] run ${runId} not linked to session ${sessionId}: no such run of this caller in space ${input.spaceId}`);
          }
        } catch (error) {
          console.warn(`[tm8:jev] run ${runId} not linked to session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }

      // Launched-by is the `launched_by` edge execution_spawn writes (330) from
      // the parent resolved above (it defaults to the calling session or chat).
      // The session gets no parentId: a chat is not a session's parent.

      // A dispatcher launched on tasks was told to route them in its first
      // turn; the durable request is stored on each task once the boot has
      // delivered that turn (store only — the turn carries the request), so a
      // dispatcher whose boot failed is never named on a task. This continuation
      // cannot reject — `boot` never does, and each store is caught — so it needs
      // no handler of its own; the boot's own failures are on the row already.
      const routedTaskIds = admission.routedTaskIds ?? [];
      if (routedTaskIds.length > 0) {
        void boot.then(async (outcome) => {
          if (!outcome.ok) return;
          for (const routedTaskId of routedTaskIds) {
            try {
              await sendDispatchRequest({
                db,
                claims,
                taskId: routedTaskId,
                subjectId: routedTaskId,
                dispatcherSessionId: sessionId,
                note: null,
                requesterActorId: envelope.actorId ?? null,
                requesterActorKind: ctx.identity.kind === 'bearer' ? 'team_member' : 'member',
                requestId: ctx.requestId,
                clientMutationId: `${envelope.clientMutationId ?? sessionId}:route:${routedTaskId}`,
              });
            } catch (error) {
              console.warn(`[tm8:dispatch] routing request not stored on ${routedTaskId}: ${error instanceof Error ? error.message : String(error)}`);
            }
          }
        });
      }

      // 201: a spawn creates a work_session. The entity is read as it stands at
      // admission — `spawning`, its boot phase — not as it will be once running.
      const commandResult = await timer.time('handler.assembleCommandResult', () =>
        assembleCommandResult(db, claims, admission.commandResult, owner.identityId));
      const spawnResult: ExecutionSpawnResult = {
        ...(commandResult as CommandResult),
        ...(admission.createdTaskId ? { createdTaskId: admission.createdTaskId } : {}),
        // `launch` — the resolved posture receipt — exists only once the boot has
        // resolved the credentials, so an admitted answer carries none; a caller
        // reads it from the session's launch record once it is running.
        timings: timer.snapshot(),
      };
      return json(spawnResult, { status: 201 });
    } finally {
      answer();
    }
  };

  /**
   * execution.terminal.start (101) — a VANILLA TERMINAL.
   *
   * Compare this handler with `execution.spawn` above. Spawn resolves
   * assignment anchors and threads twelve launch fields into a `SpawnRequest`,
   * with the calling session as the parent. None of that has a meaning
   * here: there is no persona, no launch configuration, and no dispatcher
   * lineage, because a human pressed a button.
   *
   * THE BODY IS `.strict()`-PARSED and carries no command field — see
   * `ExecutionTerminalStartInputSchema`. Nothing in this handler builds an
   * argv; `ShellSessionLauncher` owns the only one, and it is closed.
   *
   * 201, same as spawn: this creates a work_session.
   */
  registry.register('execution.terminal.start', async (ctx) => {
    const input = ctx.body as ExecutionTerminalStartInput;
    const owner = await resolveOwner();
    const envelope = commandEnvelope(ctx);
    const claims = claimsFor(owner, ctx, envelope);

    const result = await rethrowing(() =>
      spawnService.startShell(claims, {
        spaceId: input.spaceId,
        projectId: input.projectId ?? null,
        ...(input.confirmUntrusted ? { confirmUntrusted: true } : {}),
        title: input.title ?? null,
        clientMutationId: envelope.clientMutationId ?? null,
        ...(input.cols ? { cols: input.cols } : {}),
        ...(input.rows ? { rows: input.rows } : {}),
      }),
    );

    return json(
      await assembleCommandResult(db, claims, result.commandResult, owner.identityId),
      { status: 201 },
    );
  });

  /**
   * execution.dispatch (§4.3, D2/D4) — "someone should do this; you work out
   * who".
   *
   * Resolution is server-side for one reason: a client doing it would have to
   * reimplement the liveness rule, and every client that has tried has reached
   * for `work_sessions.status` and been wrong. See `findLiveDispatcherSession`.
   *
   * The order below is the failure-cost order, not a narrative one. The task is
   * derived and the request STORED before anything is pushed at a terminal,
   * because a stored request with no delivery is recoverable (the dispatcher
   * reads its anchor when it next wakes) while a delivered request with no
   * durable row is not. `delivery` is reported, never thrown on.
   */
  registry.register('execution.dispatch', (ctx) =>
    singleFlight(inFlightKey('execution.dispatch', ctx, commandEnvelope(ctx).clientMutationId), () =>
      executionDispatch(ctx)));
  const executionDispatch = async (ctx: RequestContext) => {
    const input = ctx.body as ExecutionDispatchInput;
    const owner = await resolveOwner();
    const envelope = commandEnvelope(ctx);
    const claims = claimsFor(owner, ctx, envelope);
    // 256 (W7p, ruling A', layer (iii)) and W7b: nor dispatches, except
    // through spaceLinks.invoke under its link — a dispatch derives a task and
    // may spawn the dispatcher, both before any credential read would refuse
    // it. Defence in depth behind the wire and registry refusals; see
    // identity/link-bearer.ts.
    refuseLinkBearerSpawn(ctx, claims);

    // Launch v3 gap 4: exactly one of subjectId / newTask. `forceNewTask`
    // re-derives a subject, so it has no meaning beside a task being created.
    if ((input.subjectId === undefined) === (input.newTask === undefined)
        || (input.newTask !== undefined && input.forceNewTask === true)) {
      throw fail(
        'invalid_input',
        'send exactly one of subjectId or newTask (and forceNewTask only with subjectId)',
        { reason: 'new_task_conflict' },
      );
    }
    const cmid = envelope.clientMutationId ?? input.clientMutationId;
    // Refused BEFORE anything is written: a wrong target must not leave a task.
    if (input.dispatcherSessionId) {
      await assertDispatcherTarget(db, claims, input.spaceId, input.dispatcherSessionId);
    }

    let taskId: string | undefined;
    let subjectId: string;
    if (input.newTask) {
      // Its own ledger row (`<cmid>:new-task`), so a retried dispatch replays
      // the same task, and the steps below replay on theirs.
      const created = await rethrowing(() =>
        db.rpc<{ taskId?: string } | null>(claims, 'public.execution_dispatch_new_task', [
          input.spaceId,
          input.newTask?.title,
          input.newTask?.projectId ?? null,
          envelope.actorId ?? null,
          `${cmid}:new-task`,
        ]),
      );
      taskId = created?.taskId;
      subjectId = taskId ?? '';
    } else {
      // Any launchable entity, exactly as execution.spawn treats taskIds — a
      // task passes through untouched.
      subjectId = input.subjectId ?? '';
      [taskId] = await rethrowing(() =>
        resolveAssignmentAnchors(
          db, claims, input.spaceId, [subjectId], input.forceNewTask ?? false,
        ),
      );
      // Spawn-on-story, as on execution.spawn: a dispatch on a story puts the
      // derived task in it. Best-effort.
      if (taskId) {
        try {
          for (const r of await putDerivedTasksInStories(db, claims, [{ subjectId, taskId }])) {
            if (r.outcome === 'failed') {
              console.warn(`[tm8:dispatch] derived task ${r.taskId} not put in story ${r.storyId}: ${r.error ?? 'unknown'}`);
            }
          }
        } catch (error) {
          console.warn(`[tm8:dispatch] story membership skipped: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
    if (!taskId) {
      throw fail('upstream_unavailable', `could not derive a task for ${subjectId || 'newTask'}`);
    }

    const resolved = await resolveDispatcherSession(
      db, claims, pty, spawnService, input.spaceId,
      `${cmid}:dispatcher-spawn`,
      input.dispatcherSessionId ?? null,
    );
    const dispatcherSessionId = resolved.sessionId;
    const dispatcherSpawned = resolved.spawned;

    const sent = await sendDispatchRequest({
      db,
      claims,
      ...(options.dispatchDelivery ? { seam: options.dispatchDelivery } : {}),
      taskId,
      subjectId,
      dispatcherSessionId,
      note: input.note ?? null,
      kind: input.kind ?? 'worker',
      // NULL, never the owner's `identityId`. This reaches SQL as
      // `w2_post_message_batch(p_actor_id uuid)`, and an identity id is
      // deliberately NOT a uuid (`identity/ids.ts`: `id_` + random) — the
      // fallback raised 22P02 `invalid input syntax for type uuid` on every
      // dispatch whose caller did not name an actor, which is every dispatch
      // from the UI. Null is also the RIGHT value, not merely a safe one:
      // `internal.resolve_actor(null, space)` (002:277) falls back to the
      // caller's own actor claim and then to their member row in this space,
      // so the request message is authored by the requester either way.
      requesterActorId: envelope.actorId ?? null,
      requesterActorKind: ctx.identity.kind === 'bearer' ? 'team_member' : 'member',
      requestId: ctx.requestId,
      clientMutationId: `${cmid}:dispatch-request`,
    });

    const result: ExecutionDispatchResult = {
      taskId,
      taskCreated: input.newTask !== undefined,
      dispatcherSessionId,
      dispatcherSpawned,
      ...(sent.requestMessageId ? { requestMessageId: sent.requestMessageId } : {}),
      delivery: sent.delivered ? 'delivered' : 'undelivered',
    };
    return json(result, { status: 202 });
  };

  /**
   * B1 — `execution.prompt` is Server-internal-only, so the PUBLIC route is a
   * refusal and nothing else.
   *
   * Read what is NOT here, because that is the assertion. No `resolveOwner()`
   * (a database round trip), no `commandEnvelope`, no `requireUuidParam`, no
   * `ctx.body`. The refusal is the first and only statement, so there is no
   * early return, no branch and no ordering for a later edit to get wrong —
   * the failure this program keeps finding is an authorization check that some
   * other path steps around, and a handler with one statement has no other
   * path. Zero queue (no `record_execution_command`) and zero bytes (no
   * `deliverPrompt`) are consequences of that, not extra guards.
   *
   * It stays REGISTERED. `execution.prompt` is a v1 catalog operation; leaving
   * it unregistered would answer 501 and tell the client the node has not built
   * an operation it has in fact closed on purpose.
   *
   * The real write lives in `promptInternal` (facade/services/w2/execution.ts),
   * reachable only with an object `mintSystemDeliveryPrincipal` produced — a
   * thing no request body can be.
   */
  registry.register('execution.prompt', async () => refusePublicExecutionPrompt());

  /**
   * execution.resume — maestro-style same-session resume. All the semantics
   * live in SpawnService.resume (fail-closed native-id resolution, the
   * execution_resume resurrection RPC, provider resume flags); this handler is
   * the same thin claims-and-assembly shell every execution.* command uses.
   */
  registry.register('execution.resume', async (ctx) => {
    const owner = await resolveOwner();
    const envelope = commandEnvelope(ctx);
    const claims = claimsFor(owner, ctx, envelope);
    // 256 (W7p, ruling A') and W7b: nor resumes anything, except through
    // spaceLinks.invoke under its link. See identity/link-bearer.ts.
    refuseLinkBearerSpawn(ctx, claims);
    const resumeInput = ctx.body as ExecutionResumeInput;
    const result = await rethrowing(() =>
      spawnService.resume({ ...claims, mcpSource: {
        authSessionId: ctx.identity.sessionId,
        sessionId: ctx.identity.workSessionId ?? ctx.identity.runtimeChatId,
      } }, {
        sessionId: requireUuidParam(ctx, 'id'),
        clientMutationId: envelope.clientMutationId ?? null,
        // A resume re-spawns the PTY, so it needs the browser's geometry for
        // the same reason spawn does — see ExecutionSpawnInput.cols.
        ...(resumeInput?.cols === undefined ? {} : { cols: resumeInput.cols }),
        ...(resumeInput?.rows === undefined ? {} : { rows: resumeInput.rows }),
      }),
    );
    return json(await assembleCommandResult(db, claims, result.commandResult, owner.identityId));
  });

  /**
   * execution.terminate (Spec D1 §4.2). Terminate closes a PROCESS; while the
   * outcome is open the caller may say what happens to the WORK — `complete`
   * (the §4.1 door first) or `stop` (outcome stopped, claims end), which is
   * also what an omitted outcome means. On a completed session it only closes the process, recorded as
   * `exited_clean`; on a stopped one it retries the kill. System terminations
   * (containment, shutdown, ghost reconciliation) call SpawnService directly
   * and never reach this rule: they write process facts only.
   */
  registry.register('execution.terminate', async (ctx) => {
    const owner = await resolveOwner();
    const envelope = commandEnvelope(ctx);
    const claims = claimsFor(owner, ctx, envelope);
    const input = ctx.body as ExecutionTerminateInput;
    const sessionId = requireUuidParam(ctx, 'id');
    if (input.markLost === true) {
      const lost = await rethrowing(() => spawnService.markLost(claims, sessionId));
      return json(await assembleCommandResult(db, claims, lost.commandResult, owner.identityId));
    }
    const written = await endSession(db, spawnService, claims, sessionId, {
      ...(input.outcome === 'complete' ? { completes: { receiptMessageId: input.receiptMessageId ?? null } } : {}),
      note: input.note ?? null,
      actorId: envelope.actorId ?? null,
      force: input.force ?? false,
      clientMutationId: envelope.clientMutationId ?? null,
    });
    return json(await assembleCommandResult(db, claims, written, owner.identityId));
  });

  /**
   * execution.complete (Spec D1 §4.1). All the rules — claim check, receipt,
   * claim ends, the outcome event — are `public.complete_work_session`'s, so
   * the CLI, the row tick and any later caller cannot disagree. Then the
   * still-live process closes as `exited_clean`: the work is done.
   *
   * CLOSED AT ONCE (task 01a14b35). The process used to stay open until the
   * auto-close job's window (30 min by default), so a finished agent sat in
   * Running as "Finished, still open". Now it closes here unless the caller
   * says `closeProcess: false`, or the session still has live sessions it
   * launched (their reports land in its terminal — the auto-close job's own
   * rule, which then closes it later). An agent completing ITSELF gets its
   * reply first: the close follows `SELF_CLOSE_DELAY_MS` later, so its CLI
   * prints the receipt instead of dying mid-call.
   */
  registry.register('execution.complete', async (ctx) => {
    const owner = await resolveOwner();
    const envelope = commandEnvelope(ctx);
    const claims = claimsFor(owner, ctx, envelope);
    const input = (ctx.body ?? {}) as ExecutionCompleteInput;
    const sessionId = requireUuidParam(ctx, 'id');
    const raw = await db.rpc<RpcCommandResult & { outcome?: unknown }>(claims, 'complete_work_session', [
      sessionId, input.receiptMessageId ?? null, envelope.actorId ?? null, envelope.clientMutationId ?? null,
    ]);
    if (await closesOnCompletion(claims, sessionId, input.closeProcess)) {
      if (claims.workSessionId === sessionId) {
        scheduleSelfClose(claims, sessionId);
      } else {
        await spawnService.terminate(claims, sessionId, { clientMutationId: null, ...CLOSED_AFTER_COMPLETION }).catch((error: unknown) => {
          // That the work is done is written, and that is the answer. The auto-close job closes the process, once its host answers.
          if (!isHostAway(error)) throw toCollabError(error);
        });
      }
    }
    const assembled = (await assembleCommandResult(db, claims, raw, owner.identityId)) as Record<string, unknown>;
    return json({ ...assembled, outcome: raw.outcome ?? null });
  });

  /**
   * Does completing this session close its process now? Only a live one.
   * `closeProcess: true` always does; `false` never does; absent closes an
   * agent session that launched no session still alive.
   */
  async function closesOnCompletion(claims: DbClaims, sessionId: string, closeProcess: boolean | undefined): Promise<boolean> {
    if (closeProcess === false) return false;
    const rows = await db.query<{ status: string; session_kind: string; launched_live: boolean }>(
      claims,
      `select ws.status, ws.session_kind,
              exists (select 1 from public.edges lb
                        join public.entities ce on ce.id = lb.src_id and ce.deleted_at is null
                        join public.work_sessions cws on cws.entity_id = ce.id
                       where lb.dst_id = ws.entity_id and lb.type = 'launched_by'
                         and cws.status in ('spawning', 'running', 'idle')) launched_live
         from public.work_sessions ws where ws.entity_id = $1`,
      [sessionId],
    );
    const row = rows[0];
    if (!row || !['spawning', 'running', 'idle'].includes(row.status)) return false;
    if (closeProcess === true) return true;
    return row.session_kind === 'agent' && row.launched_live !== true;
  }

  /**
   * The self-completion close, after the reply. Re-reads the outcome first: a
   * claim taken in between reopened the session, and then it stays. Never
   * throws — a failure leaves the process to the auto-close job.
   */
  function scheduleSelfClose(claims: DbClaims, sessionId: string): void {
    const timer = setTimeout(() => {
      void (async () => {
        if ((await sessionOutcome(db, claims, sessionId)) !== 'completed') return;
        if (!(await sessionProcessLive(db, claims, sessionId))) return;
        await spawnService.terminate(claims, sessionId, { clientMutationId: null, ...CLOSED_AFTER_COMPLETION });
      })().catch((error: unknown) => {
        console.warn(`[tm8:complete] closing session ${sessionId} after its completion failed: ${
          error instanceof Error ? error.message : String(error)}`);
      });
    }, SELF_CLOSE_DELAY_MS);
    timer.unref?.();
  }

  /**
   * execution.sessions.share — the write side of the attach gate (187).
   *
   * Thin on purpose: every rule that matters (who may turn the dials, which
   * words are legal, and the revocation of live grants when the posture
   * narrows) lives in `public.set_work_session_sharing`, because the same
   * rules have to hold for the CLI and for any future caller that never
   * passes through this process. The RPC returns an `internal.command_result`,
   * so it assembles exactly like terminate above.
   */
  registry.register('execution.sessions.share', async (ctx) => {
    const owner = await resolveOwner();
    const envelope = commandEnvelope(ctx);
    const claims = claimsFor(owner, ctx, envelope);
    const input = ctx.body as ExecutionSessionsShareInput;
    const raw = await rethrowing(() =>
      graph.setWorkSessionSharing(
        claims,
        requireUuidParam(ctx, 'id'),
        {
          ...(input.shareMode === undefined ? {} : { shareMode: input.shareMode }),
          ...(input.driveMode === undefined ? {} : { driveMode: input.driveMode }),
          ...(input.expectedVersion === undefined
            ? {}
            : { expectedVersion: input.expectedVersion }),
        },
        envelope.clientMutationId ?? null,
      ),
    );
    return json(await assembleCommandResult(db, claims, raw, owner.identityId));
  });

  registry.register('execution.streams.attach', async (ctx) => {
    const owner = await resolveOwner();
    const envelope = commandEnvelope(ctx);
    const claims = claimsFor(owner, ctx, envelope);
    const input = ctx.body as ExecutionStreamsAttachInput;
    const sessionId = requireUuidParam(ctx, 'id');
    const issued = issuePtyGrantToken();
    const granted = await graph.grantStreamAttach(
      claims,
      sessionId,
      input.mode,
      issued.tokenHash,
    );

    // NOT an EntityDetail — `StreamAttachGrant` is its own small contract DTO,
    // so it is mapped explicitly here rather than run through the entity
    // assembler. The RPC's `grant` is a raw `to_jsonb(stream_grants)` row
    // (snake_case, token_hash already stripped), and the URL is transport that
    // only the server knows. Bytes never flow through this response (T-L10).
    const grant = (granted.grant ?? {}) as { expires_at?: string; mode?: string };
    if (typeof grant.expires_at !== 'string' || grant.mode !== input.mode) {
      throw fail('upstream_unavailable', 'stream grant mint returned an invalid scope');
    }
    const expiresAt = new Date(grant.expires_at);
    if (!Number.isFinite(expiresAt.getTime())) {
      throw fail('upstream_unavailable', 'stream grant mint returned an invalid expiration');
    }
    return json({
      workSessionId: sessionId,
      url: `/v2/ws?sessionId=${encodeURIComponent(sessionId)}&mode=${grant.mode}`,
      protocol: 'ws',
      mode: grant.mode,
      token: issued.token,
      expiresAt: expiresAt.toISOString(),
    }, {
      // The response contains a short-lived bearer capability. Browsers and
      // intermediary caches must never retain it for a later attach/replay.
      headers: { 'cache-control': 'no-store' },
    });
  });
}

/**
 * A recorded manifest's `launch` posture, as resume and child inheritance read
 * it. Shared with the Forms W2 spawn (form-delivery-spawn.ts), which reads the
 * same columns as the definer so a deleted requester still has its posture.
 */
export function sessionLaunchPostureFromRecord(row: {
  access_mode: string | null;
  permission_mode: string | null;
  credential_source: string | null;
  credential_sources: unknown;
  space_credential_ids: unknown;
  harness_choice: unknown;
  /** Resume's read carries these; the Forms spawn's does not (a new session never replays them). */
  reasoning_effort?: string | null;
  selection?: unknown;
  selection_reasons?: unknown;
  /** `launch.contextBudgets`: the launch's budget override, replayed by resume. */
  context_budgets?: unknown;
  /** `launch.harness.plugins.allowed[source=effective-skill]` ids; null when none were recorded. */
  effective_plugins?: unknown;
  /** `launch.harness.skillOverrides`, the skill plan resume replays; narrowed downstream. */
  skill_overrides?: unknown;
  /** `launch.harness.surface`, why it had no sandbox, and what each login of the latest run came from (480). */
  harness_surface?: string | null;
  sandbox_degraded?: string | null;
  ran_on?: unknown;
  /** `context.index.source`. */
  context_index?: string | null;
}): SessionLaunchPosture {
  const storedCredentialSources =
    typeof row.credential_sources === 'object' &&
    row.credential_sources !== null &&
    !Array.isArray(row.credential_sources)
      ? (row.credential_sources as Record<string, unknown>)
      : {};
  // The strings are VALIDATED downstream (resolveLaunchConfig), not here: a
  // manifest is a stored JSON document and an unrecognised posture in one must
  // fall through to the ordinary precedence chain, not launch on a value
  // nothing maps.
  return {
    accessMode: row.access_mode as SessionLaunchPosture['accessMode'],
    permissionMode: row.permission_mode as SessionLaunchPosture['permissionMode'],
    credentialSource: row.credential_source as SessionLaunchPosture['credentialSource'],
    // The login-terminal table's canonical provider order is the runtime key
    // set too; reading the JSON object once avoids another SQL-side list.
    credentialSources: Object.fromEntries(
      CREDENTIAL_PROVIDERS.map((provider) => [
        provider,
        storedCredentialSources[provider] ?? null,
      ]),
    ) as SessionLaunchPosture['credentialSources'],
    // The EXACT ids a child and a resume inherit (A4). Narrowed downstream,
    // where a `space` source without a well-formed id refuses (M8a).
    spaceCredentialIds:
      typeof row.space_credential_ids === 'object' &&
      row.space_credential_ids !== null &&
      !Array.isArray(row.space_credential_ids)
        ? (row.space_credential_ids as Record<string, unknown>)
        : null,
    // The launch UI's explicit harness pick, when there was one. Stored JSON,
    // narrowed downstream like every other posture field.
    ...(typeof row.harness_choice === 'object' && row.harness_choice !== null && !Array.isArray(row.harness_choice)
      ? { harnessChoice: row.harness_choice as Record<string, unknown> }
      : {}),
    ...(row.reasoning_effort != null ? { reasoningEffort: row.reasoning_effort as SessionLaunchPosture['reasoningEffort'] } : {}),
    // The launch's selection, for resume to replay. Parsed there with the
    // contract's own schemas; a malformed one is not replayed.
    ...(row.selection != null ? { selection: row.selection } : {}),
    ...(row.selection_reasons != null ? { selectionReasons: row.selection_reasons } : {}),
    ...(row.context_budgets != null ? { contextBudgets: row.context_budgets } : {}),
    // The launch's effective-skill plugins, replayed by resume. Absent when
    // the manifest recorded no plugin decisions at all, so resume computes.
    ...(Array.isArray(row.effective_plugins)
      ? { effectivePlugins: row.effective_plugins.filter((id): id is string => typeof id === 'string') }
      : {}),
    // The launch's recorded skill plan, replayed by resume. Stored JSON,
    // narrowed downstream (`asRecordedSkillPlan`); a bad one is recomputed.
    ...(typeof row.skill_overrides === 'object' && row.skill_overrides !== null && !Array.isArray(row.skill_overrides)
      ? { skillOverrides: row.skill_overrides as Record<string, unknown> }
      : {}),
    ...(row.harness_surface != null ? { harnessSurface: row.harness_surface } : {}),
    ...(row.sandbox_degraded != null ? { sandboxDegraded: row.sandbox_degraded } : {}),
    ...(row.ran_on != null ? { effectiveCredentialSources: row.ran_on as SessionLaunchPosture['effectiveCredentialSources'] } : {}),
    // The launch rendered `<context_index>`; its resume renders it too.
    ...(row.context_index === 'env' || row.context_index === 'profile' || row.context_index === 'default'
      ? { contextIndex: row.context_index }
      : {}),
  };
}
