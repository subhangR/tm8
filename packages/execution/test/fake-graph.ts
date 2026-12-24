// A GraphPort with no Postgres behind it.
//
// This is the payoff of declaring GraphPort in packages/execution instead of
// reaching for `Db`: the spawn loop's real assertions are about PTY BYTES, and
// bytes do not need a database to be wrong. Running them against a fake graph
// keeps the test honest about what it is proving (the terminal seam) and lets it
// run in CI with no sidecar.

import { randomUUID } from 'node:crypto';
import type {
  CreateWorkSessionInput,
  CreateWorkSessionResult,
  GraphAuth,
  GraphPort,
  KeptLaunch,
  LoadSpawnContextInput,
  RecordCommandInput,
  ResolvedInteractionProfileContext,
  ResumeWorkSessionResult,
  SessionLaunchPosture,
  ShellSessionContext,
  ShellSessionRequest,
  StartShellSessionResult,
  SpawnContext,
  Tm8Manifest,
  CredentialBindingLaunch,
  TransitionInput,
  WorkSessionResumeInfo,
  NodeEndedKind,
  NodeSessionEnding,
  SessionUsageFacts,
  WorkSessionStatus,
  WorktreeAllocationRow,
  WorktreeAllocationState,
} from '../src/spawn/types.js';
import type { WorkSessionUsage, WorkSessionUsageSource } from '../src/transcript/session-usage.js';

export interface FakeGraphOptions {
  workingDir: string;
  /** Omit the project to exercise the projectless scratch-session path. */
  withProject?: boolean;
  /** Stable id for filesystem-boundary tests. Defaults to a fresh UUID. */
  sessionId?: string;
  model?: string | null;
  permissionMode?: string | null;
  /** What `parentSessionId` points at (176). Defaults to "not resolved". */
  parentKind?: SpawnContext['parentKind'];
  /** Persona memories, as the graph column hands them over. Default: none. */
  memories?: unknown[];
  /** Skills already resolved across the ancestor chain. Default: none. */
  skills?: SpawnContext['skills'];
  /** The loader's exact equip set, e.g. what a Jev selection resolved to. */
  skillEquips?: SpawnContext['skillEquips'];
  /** What the loader recorded as left out (`not-selected`, …). */
  skippedSkills?: SpawnContext['skippedSkills'];
  /** Replaces the resolved profile snapshot, e.g. to opt into prompt v2. */
  profileSnapshot?: Record<string, unknown>;
  /** What `loadTaskContextSnapshot` answers; an Error makes it reject. */
  taskContext?: Record<string, unknown> | Error;
}

export class FakeGraph implements GraphPort {
  readonly created: CreateWorkSessionInput[] = [];
  /** Vanilla-terminal rows minted through `start_shell_session` (101). */
  readonly shellsCreated: Array<
    ShellSessionRequest & { nodeId: string | null; workdirPath: string | null }
  > = [];
  readonly transitions: TransitionInput[] = [];
  readonly commands: RecordCommandInput[] = [];
  /** resume's `recordCredentialBinding` calls (session_credential_binding), in order. */
  readonly credentialBindings: Array<{ sessionId: string; launch: CredentialBindingLaunch }> = [];
  readonly manifests: Array<{
    sessionId: string;
    manifest: Tm8Manifest;
    envVarNames: string[];
    prompts: { system: string; task: string };
  }> = [];
  readonly profilePins: Array<{ sessionId: string; profile: ResolvedInteractionProfileContext }> = [];
  readonly issuedAgentTokens: Array<{ sessionId: string; teamMemberId: string }> = [];
  readonly authSeen: GraphAuth[] = [];

  /**
   * Each task's version and status as the server would hold them.
   * `loadSpawnContext` answers v1/open; `createWorkSession` starts an open
   * task the way `execution_spawn` does (status working, version + 1), and
   * `loadTaskVersions` answers from here.
   */
  readonly taskState = new Map<string, { version: number; status: string }>();
  /** Every post-spawn version read, in order. */
  readonly taskVersionReads: string[][] = [];

  /** Set to make the next createWorkSession throw, for the rollback test. */
  failNextCreate: Error | null = null;
  /** Return this existing session from the next create attempt as a ledger replay. */
  replaySessionId: string | null = null;

  constructor(private readonly options: FakeGraphOptions) {
    this.parentKind = options.parentKind ?? null;
  }

  /** Every `LoadSpawnContextInput` this fake was handed, in order. */
  readonly spawnContextInputs: LoadSpawnContextInput[] = [];

  /**
   * What the graph would say `parentSessionId` IS (176). Mutable so a test can
   * change the parent between constructing the fake and driving a resume.
   */
  parentKind: SpawnContext['parentKind'] = null;

  async loadSpawnContext(auth: GraphAuth, input: LoadSpawnContextInput): Promise<SpawnContext> {
    this.authSeen.push(auth);
    this.spawnContextInputs.push(input);
    return {
      spaceId: input.spaceId,
      // 176: the real loader reads the parent's kind from the graph. The fake
      // answers from a field so a chat-parented spawn can be composed without a
      // database, and a resume can change it mid-test.
      parentKind: this.parentKind,
      ...(this.options.skills ? { skills: this.options.skills } : {}),
      ...(this.options.skillEquips ? { skillEquips: this.options.skillEquips } : {}),
      ...(this.options.skippedSkills ? { skippedSkills: this.options.skippedSkills } : {}),
      project:
        this.options.withProject === false
          ? null
          : {
              id: input.projectId ?? randomUUID(),
              name: 'tm8-fixture',
              workingDir: this.options.workingDir,
              trust: 'trusted',
            },
      teamMember: {
        id: input.teamMemberId,
        name: 'Draco',
        role: 'PTY engineer',
        identity: 'You own the terminal seam.',
        memories: this.options.memories ?? [],
        model: this.options.model === undefined ? 'opus' : this.options.model,
        agentTool: null,
        mode: 'worker',
        permissionMode: this.options.permissionMode ?? null,
        avatar: '🖥️',
        capabilities: { canReportProgress: true },
        commandPermissions: {},
      },
      tasks: (input.taskIds ?? []).map((id, i) => ({
        id,
        version: 1,
        title: `fixture task ${i + 1}`,
        description: 'prove the loop',
        priority: 'high',
        status: 'open',
        acceptanceCriteria: [],
      })),
    };
  }

  async createWorkSession(
    auth: GraphAuth,
    input: CreateWorkSessionInput,
  ): Promise<CreateWorkSessionResult> {
    this.authSeen.push(auth);
    if (this.failNextCreate) {
      const err = this.failNextCreate;
      this.failNextCreate = null;
      throw err;
    }
    if (this.replaySessionId) {
      const sessionId = this.replaySessionId;
      this.replaySessionId = null;
      return {
        sessionId,
        commandResult: { entityId: sessionId, patches: [sessionId] },
        replayed: true,
      };
    }
    this.created.push(input);
    for (const id of input.taskIds ?? []) {
      const task = this.taskState.get(id) ?? { version: 1, status: 'open' };
      this.taskState.set(id, task.status === 'open' ? { version: task.version + 1, status: 'working' } : task);
    }
    const sessionId = this.options.sessionId ?? randomUUID();
    // 267: `newTaskTitle` creates the task inside the spawn, started.
    const createdTaskId = input.newTaskTitle ? randomUUID() : undefined;
    if (createdTaskId) this.taskState.set(createdTaskId, { version: 2, status: 'working' });
    const keptFor = this.keptFor ?? auth;
    if (input.keep) this.keptLaunches.push({ sessionId, request: input.keep.request, auth: keptFor, checkout: null, by: input.keep.by });
    return {
      sessionId,
      commandResult: { entityId: sessionId, patches: [sessionId] },
      replayed: false,
      ...(createdTaskId ? { createdTaskId } : {}),
      ...(input.keep ? { keptFor } : {}),
    };
  }

  /** 491: what is kept, and by which server process it was taken. */
  keptLaunches: Array<KeptLaunch & { by: string }> = [];
  /** In whose name a kept launch goes on, when that is not whoever asked. */
  keptFor: GraphAuth;
  readonly takenUp: Array<{ sessionId: string; by: string; workdirPath: string; baseRef: string | null }> = [];

  async listKeptLaunches(_nodeId: string, by: string): Promise<KeptLaunch[]> {
    return this.keptLaunches.filter((kept) => kept.by !== by);
  }

  async takeUpLaunch(auth: GraphAuth, input: { sessionId: string; by: string; workdirPath: string; baseRef: string | null }): Promise<void> {
    this.authSeen.push(auth);
    const kept = this.keptLaunches.find(({ sessionId }) => sessionId === input.sessionId);
    if (!kept) throw Object.assign(new Error('nothing is kept of this launch'), { code: 'not_found' });
    kept.by = input.by;
    this.takenUp.push(input);
  }

  async launchBegins(_auth: GraphAuth, sessionId: string): Promise<boolean> {
    const before = this.keptLaunches.length;
    this.keptLaunches = this.keptLaunches.filter((kept) => kept.sessionId !== sessionId);
    return this.keptLaunches.length < before;
  }

  // --- vanilla terminals (101) ------------------------------------------------

  async loadShellContext(
    auth: GraphAuth,
    input: { spaceId: string; projectId: string | null },
  ): Promise<ShellSessionContext> {
    this.authSeen.push(auth);
    return {
      project:
        this.options.withProject === false
          ? null
          : {
              id: input.projectId ?? randomUUID(),
              name: 'tm8-fixture',
              workingDir: this.options.workingDir,
              trust: 'trusted',
            },
    };
  }

  async createShellSession(
    auth: GraphAuth,
    input: ShellSessionRequest & { nodeId: string | null; workdirPath: string | null },
  ): Promise<StartShellSessionResult> {
    this.authSeen.push(auth);
    if (this.failNextCreate) {
      const err = this.failNextCreate;
      this.failNextCreate = null;
      throw err;
    }
    if (this.replaySessionId) {
      const sessionId = this.replaySessionId;
      this.replaySessionId = null;
      return { sessionId, commandResult: { entityId: sessionId, patches: [sessionId] }, replayed: true };
    }
    this.shellsCreated.push(input);
    const sessionId = this.options.sessionId ?? randomUUID();
    return { sessionId, commandResult: { entityId: sessionId, patches: [sessionId] }, replayed: false };
  }

  async resolveInteractionProfile(
    auth: GraphAuth,
    input: { spaceId: string; teamMemberId: string; interactionProfileId?: string | null },
  ): Promise<ResolvedInteractionProfileContext> {
    this.authSeen.push(auth);
    return input.interactionProfileId
      ? {
          profileId: input.interactionProfileId,
          profileVersion: 1,
          templateKey: 'tm8.chat.core',
          templateVersion: 1,
          source: 'spawn_override',
          resolvedHash: 'fixture-profile-hash',
          snapshot: this.options.profileSnapshot ?? { profile: { source: 'spawn_override' } },
        }
      : {
          profileId: null,
          profileVersion: null,
          templateKey: 'tm8.chat.core',
          templateVersion: 1,
          source: 'core_default',
          resolvedHash: 'fixture-core-profile-hash',
          snapshot: this.options.profileSnapshot ?? { profile: { source: 'core_default' } },
        };
  }

  async loadTaskVersions(
    auth: GraphAuth,
    input: { taskIds: string[] },
  ): Promise<Array<{ id: string; version: number; status: string }>> {
    this.authSeen.push(auth);
    this.taskVersionReads.push([...input.taskIds]);
    return input.taskIds.map((id) => ({ id, ...(this.taskState.get(id) ?? { version: 1, status: 'open' }) }));
  }

  /** Every prompt-v2 context render this fake was asked for, with the auth it ran under. */
  readonly taskContextReads: Array<{ auth: GraphAuth; sessionId: string; taskId: string; totalBytes: number }> = [];

  async loadTaskContextSnapshot(
    auth: GraphAuth,
    input: { sessionId: string; taskId: string; totalBytes: number },
  ): Promise<Record<string, unknown>> {
    this.taskContextReads.push({ auth, ...input });
    const answer = this.options.taskContext;
    if (answer instanceof Error) throw answer;
    return answer ?? { schemaVersion: 'tm8.entity-context.v2', id: input.taskId, kind: 'task', version: 1, asOfSeq: 1 };
  }

  async recordInteractionProfilePin(
    auth: GraphAuth,
    _sessionId: string,
    profile: ResolvedInteractionProfileContext,
  ) {
    this.authSeen.push(auth);
    this.profilePins.push({ sessionId: _sessionId, profile });
    return { ...profile, pinRevision: 1 };
  }

  async issueWorkSessionAgentToken(
    auth: GraphAuth,
    sessionId: string,
    teamMemberId: string,
  ): Promise<string> {
    this.authSeen.push(auth);
    this.issuedAgentTokens.push({ sessionId, teamMemberId });
    return `tm8s_${sessionId}.fixture-agent-secret`;
  }

  async recordManifest(
    auth: GraphAuth,
    sessionId: string,
    manifest: Tm8Manifest,
    envVarNames: string[],
    prompts: { system: string; task: string },
    _agentConfigDir: string | null,
  ): Promise<void> {
    this.authSeen.push(auth);
    this.manifests.push({ sessionId, manifest, envVarNames, prompts });
  }

  async recordCredentialBinding(
    auth: GraphAuth,
    sessionId: string,
    launch: CredentialBindingLaunch,
  ): Promise<void> {
    this.authSeen.push(auth);
    this.credentialBindings.push({ sessionId, launch });
  }

  async transition(auth: GraphAuth, input: TransitionInput): Promise<void> {
    this.authSeen.push(auth);
    // A boot's progress report (404) moves no status, so it is kept apart from
    // the status transitions every other test asserts on.
    if (input.bootPhase !== undefined) {
      await this.bootPhaseGates.get(input.bootPhase);
      if (this.refuseBootPhase === input.bootPhase) {
        // The session was stopped while it booted: its row is terminal now.
        this.stoppedSessions.add(input.sessionId);
        throw refusedTransition('illegal work_session transition exited -> spawning');
      }
      this.bootPhaseReports.push({ sessionId: input.sessionId, bootPhase: input.bootPhase });
      return;
    }
    if (this.stoppedSessions.has(input.sessionId)) {
      this.refusedStatusWrites.push(input);
      throw refusedTransition(`illegal work_session transition exited -> ${input.status}`);
    }
    if (this.failTransitionFor.has(input.sessionId)) {
      throw new Error(`injected transition failure for ${input.sessionId}`);
    }
    this.transitions.push(input);
  }

  /** Sessions whose row a refused boot report ended (404): every later status write is refused too. */
  readonly stoppedSessions = new Set<string>();
  /** Status writes refused for a stopped session, in order. */
  readonly refusedStatusWrites: TransitionInput[] = [];
  /** Every boot progress report (404), in order. */
  readonly bootPhaseReports: Array<{ sessionId: string; bootPhase: string }> = [];
  /** A report of this phase is refused as the row would refuse it once the session stopped (23514). */
  refuseBootPhase: string | null = null;
  /** A report of a phase waits for its gate, so a test can hold a boot mid-flight. */
  readonly bootPhaseGates = new Map<string, Promise<void>>();

  async recordCommand(auth: GraphAuth, input: RecordCommandInput): Promise<unknown> {
    this.authSeen.push(auth);
    if (this.failTerminateFor.has(input.sessionId)) {
      throw new Error(`injected failure for ${input.sessionId}`);
    }
    this.commands.push(input);
    return { entityId: input.sessionId, patches: [input.sessionId] };
  }

  /** Rows reconciliation and the reaper should find. Set by the test. */
  nodeLiveSessions: Array<{ sessionId: string; status: WorkSessionStatus }> = [];
  /** Node ids `listNodeLiveSessions` was asked about. */
  readonly nodeSessionQueries: string[] = [];
  /** When set, the listing REJECTS — the unreadable-graph case at boot. */
  listNodeLiveSessionsError: Error | null = null;
  /** Every `recordNodeSessionEnding` write, as asked. */
  readonly nodeEndings: Array<{
    nodeId: string;
    sessionId: string;
    status: 'exited' | 'failed';
    endedKind: NodeEndedKind;
    endedReason: string;
    error: string;
  }> = [];
  /** What the node ending returns for the usage read; null = no transcript facts. */
  nodeUsageFacts: SessionUsageFacts | null = null;
  /** Every `recordNodeSessionUsage` write. */
  readonly nodeUsageWrites: Array<{ nodeId: string; sessionId: string; source: WorkSessionUsageSource }> = [];
  /** Session ids whose node write should blow up. */
  failNodeWriteFor = new Set<string>();
  /** Session ids whose `terminate` should blow up, to prove one bad row cannot
   *  stop the sweep. */
  failTerminateFor = new Set<string>();
  /** Session ids whose `transition` should blow up. The sibling of
   *  `failTerminateFor`, for paths that write a status WITHOUT going through
   *  `terminate` — the shutdown sweep is the one that matters, and it must
   *  still resolve so a failing write cannot hang the process exit. */
  failTransitionFor = new Set<string>();

  async listNodeLiveSessions(
    auth: GraphAuth,
    nodeId: string,
  ): Promise<Array<{ sessionId: string; status: WorkSessionStatus }>> {
    this.authSeen.push(auth);
    this.nodeSessionQueries.push(nodeId);
    if (this.listNodeLiveSessionsError) throw this.listNodeLiveSessionsError;
    return this.nodeLiveSessions;
  }

  /** Rows the completed auto-close should find. Set by the test. */
  completedToClose: Array<{ sessionId: string; minutes: number }> = [];

  async listCompletedSessionsToClose(
    auth: GraphAuth,
    nodeId: string,
  ): Promise<Array<{ sessionId: string; minutes: number }>> {
    this.authSeen.push(auth);
    this.nodeSessionQueries.push(nodeId);
    return this.completedToClose;
  }

  /** Recorded as a transition too, so `statusesFor` reads both doors. */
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
    this.authSeen.push(auth);
    if (this.failNodeWriteFor.has(input.sessionId)) {
      throw new Error(`injected node write failure for ${input.sessionId}`);
    }
    this.nodeEndings.push(input);
    this.transitions.push({
      sessionId: input.sessionId,
      status: input.status,
      error: input.error,
      endedKind: input.endedKind,
      endedReason: input.endedReason,
    });
    return { recorded: true, usageFacts: this.nodeUsageFacts };
  }

  async recordNodeSessionUsage(
    auth: GraphAuth,
    input: { nodeId: string; sessionId: string; usage: WorkSessionUsage; source: WorkSessionUsageSource },
  ): Promise<boolean> {
    this.authSeen.push(auth);
    this.nodeUsageWrites.push({ nodeId: input.nodeId, sessionId: input.sessionId, source: input.source });
    return true;
  }

  statusesFor(sessionId: string): string[] {
    return this.transitions.filter((t) => t.sessionId === sessionId).map((t) => t.status);
  }

  // --- resume seam -----------------------------------------------------------

  /** The stored session facts `loadWorkSessionForResume` answers with. Set by the test. */
  resumeInfo: WorkSessionResumeInfo | null = null;
  /** Resume calls the RPC saw. */
  readonly resumes: Array<{
    sessionId: string;
    clientMutationId: string | null;
    nodeId: string | null;
  }> = [];
  /** Native ids recorded, in order. */
  readonly nativeIds: Array<{ sessionId: string; nativeSessionId: string }> = [];
  /** Set false to simulate write-once refusing a colliding native id. */
  nativeIdWriteAccepted = true;
  /** Set true to make the resume RPC answer as a ledger replay. */
  resumeReplayed = false;

  async loadWorkSessionForResume(
    auth: GraphAuth,
    sessionId: string,
  ): Promise<WorkSessionResumeInfo> {
    this.authSeen.push(auth);
    if (this.resumeLookupHangs) return new Promise<never>(() => {});
    if (!this.resumeInfo || this.resumeInfo.sessionId !== sessionId) {
      throw new Error(`work session ${sessionId} not found`);
    }
    return this.resumeInfo;
  }

  async resumeWorkSession(
    auth: GraphAuth,
    input: { sessionId: string; clientMutationId: string | null; nodeId: string | null },
  ): Promise<ResumeWorkSessionResult> {
    this.authSeen.push(auth);
    this.resumes.push(input);
    return {
      commandResult: { entityId: input.sessionId, patches: [input.sessionId] },
      replayed: this.resumeReplayed,
    };
  }

  async recordNativeSessionId(
    auth: GraphAuth,
    sessionId: string,
    nativeSessionId: string,
  ): Promise<boolean> {
    this.authSeen.push(auth);
    this.nativeIds.push({ sessionId, nativeSessionId });
    return this.nativeIdWriteAccepted;
  }

  // --- usage instrument seam (185) --------------------------------------------

  /** Usage documents recorded, in order. `afterTransitions` is how many
   *  transitions THIS session had at the moment of the write — the instrument
   *  must land after the ending, never before it or instead of it. */
  readonly usageRecords: Array<{
    sessionId: string;
    usage: WorkSessionUsage;
    source: WorkSessionUsageSource;
    afterTransitions: number;
  }> = [];
  /** Set to make the usage write throw — every exit path must survive it. */
  usageError: Error | null = null;
  /** Set true to make `loadWorkSessionForResume` never answer — the stalled
   *  reader the shutdown sweep must not wait on. */
  resumeLookupHangs = false;

  async recordWorkSessionUsage(
    auth: GraphAuth,
    sessionId: string,
    usage: WorkSessionUsage,
    source: WorkSessionUsageSource,
  ): Promise<boolean> {
    this.authSeen.push(auth);
    if (this.usageError) throw this.usageError;
    this.usageRecords.push({
      sessionId,
      usage,
      source,
      afterTransitions: this.transitions.filter((t) => t.sessionId === sessionId).length,
    });
    return true;
  }

  /** Lane facts recorded (107), in order. */
  readonly checkoutBranches: Array<{ sessionId: string; branch: string | null }> = [];
  /** Set to make the lane-fact write throw — spawns must survive it. */
  checkoutBranchError: Error | null = null;

  async recordCheckoutBranch(
    auth: GraphAuth,
    sessionId: string,
    branch: string | null,
  ): Promise<boolean> {
    this.authSeen.push(auth);
    if (this.checkoutBranchError) throw this.checkoutBranchError;
    this.checkoutBranches.push({ sessionId, branch });
    return true;
  }

  // --- link provenance seam (256, W7p) -----------------------------------------

  /** No links in the fake: nothing is link-bound. `link-bound-resume.test.ts` overrides. */
  async isLinkBound(_auth: GraphAuth, _agentToken: string): Promise<boolean> {
    return false;
  }

  // --- posture inheritance seam ----------------------------------------------

  /** Recorded postures by session id — what a parent session was launched with. */
  readonly postures = new Map<string, SessionLaunchPosture>();
  /** Session ids `loadSessionLaunchPosture` was asked about, in order. */
  readonly postureQueries: string[] = [];
  /** When set, the posture read REJECTS — the unreadable-parent case. */
  postureError: Error | null = null;

  async loadSessionLaunchPosture(
    auth: GraphAuth,
    sessionId: string,
  ): Promise<SessionLaunchPosture | null> {
    this.authSeen.push(auth);
    this.postureQueries.push(sessionId);
    if (this.postureError) throw this.postureError;
    return this.postures.get(sessionId) ?? null;
  }

  // --- worktree provisioning seam ---------------------------------------------
  //
  // An ordered LOG rather than a reimplemented state machine, deliberately: the
  // saga's assertions are about which calls happened and in what order relative
  // to the work_session row, and a fake that re-derived the design would let a
  // test pass against the fake's opinion of it.

  readonly worktreeCalls: Array<{ call: string; worktreeId: string; detail?: unknown }> = [];
  readonly worktreeAllocations = new Map<string, WorktreeAllocationRow>();
  /** Make the next reservation / entity create / lease blow up, per saga boundary. */
  failWorktreeReserve: Error | null = null;
  failWorktreeEntity: Error | null = null;
  failWorktreeLease: Error | null = null;
  /** What `listNodeWorktreeAllocations` answers. Set by the reconciliation tests. */
  nodeWorktreeAllocations: WorktreeAllocationRow[] = [];
  readonly projectWorkingDirs = new Map<string, string>();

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
    this.authSeen.push(auth);
    if (this.failWorktreeReserve) throw this.failWorktreeReserve;
    this.worktreeCalls.push({ call: 'reserve', worktreeId: input.worktreeId, detail: input });
    this.worktreeAllocations.set(input.worktreeId, {
      worktreeId: input.worktreeId,
      projectId: input.projectId,
      state: 'preparing',
      path: input.path,
      branch: input.branch,
      leaseSessionId: null,
      attempts: 0,
      failureCode: null,
      entityExists: false,
      worktreeStatus: null,
      leaseSessionStatus: null,
      updatedAt: new Date().toISOString(),
    });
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
    this.authSeen.push(auth);
    this.worktreeCalls.push({
      call: `state:${input.state}`,
      worktreeId: input.worktreeId,
      detail: input,
    });
    const row = this.worktreeAllocations.get(input.worktreeId);
    if (row) {
      row.state = input.state;
      row.failureCode = input.failureCode ?? row.failureCode;
      if (input.countAttempt) row.attempts += 1;
    }
  }

  async createWorktreeEntity(
    auth: GraphAuth,
    input: { worktreeId: string; spaceId: string; projectId: string; path: string; branch: string },
  ): Promise<void> {
    this.authSeen.push(auth);
    if (this.failWorktreeEntity) throw this.failWorktreeEntity;
    this.worktreeCalls.push({ call: 'createEntity', worktreeId: input.worktreeId, detail: input });
    const row = this.worktreeAllocations.get(input.worktreeId);
    if (row) row.entityExists = true;
  }

  async acquireWorktreeLease(
    auth: GraphAuth,
    worktreeId: string,
    sessionId: string,
  ): Promise<void> {
    this.authSeen.push(auth);
    if (this.failWorktreeLease) throw this.failWorktreeLease;
    this.worktreeCalls.push({ call: 'lease', worktreeId, detail: sessionId });
    const row = this.worktreeAllocations.get(worktreeId);
    if (row) row.leaseSessionId = sessionId;
  }

  async releaseWorktreeLease(auth: GraphAuth, worktreeId: string): Promise<void> {
    this.authSeen.push(auth);
    this.worktreeCalls.push({ call: 'unlease', worktreeId });
    const row = this.worktreeAllocations.get(worktreeId);
    if (row) row.leaseSessionId = null;
  }

  async linkSessionToWorktree(
    auth: GraphAuth,
    input: { spaceId: string; sessionId: string; worktreeId: string },
  ): Promise<void> {
    this.authSeen.push(auth);
    this.worktreeCalls.push({ call: 'edge', worktreeId: input.worktreeId, detail: input.sessionId });
  }

  async listNodeWorktreeAllocations(
    auth: GraphAuth,
    _nodeId: string,
  ): Promise<WorktreeAllocationRow[]> {
    this.authSeen.push(auth);
    return this.nodeWorktreeAllocations;
  }

  async loadProjectWorkingDir(auth: GraphAuth, projectId: string): Promise<string | null> {
    this.authSeen.push(auth);
    return this.projectWorkingDirs.get(projectId) ?? null;
  }
}

/**
 * A refused transition as the server's graph port delivers it: `DbGraphPort`
 * goes through translateDbError, so the caller sees a CollabError-shaped
 * `invariant_violation` with the sqlstate in `details`, never a raw `code`.
 */
function refusedTransition(message: string): Error {
  return Object.assign(new Error(message), { code: 'invariant_violation', details: { sqlstate: '23514' } });
}
