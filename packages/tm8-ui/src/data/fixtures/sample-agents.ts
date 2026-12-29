/**
 * SAMPLE AGENTS IN THE SAMPLE SPACE: the jobs of `sample-agents-jobs.ts` as agents, tasks, questions, records and changes,
 * and the board that reads them (`agents-board/port.ts`), over the rows of the sample seam. So what a press does to an
 * agent is seen on every page.
 *
 * WHICH ONES is said in the page's address, before the `#`, and nothing is added without it:
 *
 *   ?agents=cases   one agent for every way an agent can stand
 *   ?agents=150     a space with 150 of them: 8 need this person, 7 work, the others ended
 *
 * The board is there with and without: its agents are the sample seam's own four when nothing is said.
 *
 * HOW A START ENDS is said there too: `?start=no-login`, `no-place` (known before the press), `full` (the last place went to
 * somebody else in the meantime), `no-project` or `no-answer`, each with the code and the sentence of the real server. An
 * account that is used up is one of the `cases`.
 */
import {
  CollabError, type ActorSummary, type AgentsBoard, type AttentionRequest, type BoardSession, type EntityDetail, type EntityId, type EntitySummary, type LaunchDefaultVia, type LaunchDefaultsGroup, type PullRequestCheck, type PullRequestRow,
  type SessionCheckouts, type SessionGitDiff, type SessionGitDiffScope, type SessionGitFile, type SessionGitStatus, type SessionTranscriptPage, type SpaceId, type WorkPullRequest,
} from '@tm8/contract';
import { FOUND_MAX, movesWork } from '../../agents-board/port';
import { ada, forge, noor, scout } from '../../fixtures/actors';
import { isSessionState, sessionRecordOf } from '../../domain/session-outcome';
import { AFTER_LIMIT, BROKEN, CUT_OFF, DAILY_JOBS, FOUR_HOURLY_JOB, LIMIT_SAID, NEED, OVER, SMALL_JOBS, WORKING, type Job, type Mate, type Starter } from './sample-agents-jobs';
import { diffOf, LINES } from './sample-agents-lines';
import type { FixtureSeam } from '../seam';

/** What the sample seam holds, and the two things it works out from its rows. */
export interface SampleWorld {
  space: SpaceId;
  summaries: Map<EntityId, EntitySummary>;
  extras: Map<EntityId, Pick<EntityDetail, 'content' | 'connections' | 'capabilities'>>;
  attentionRows: AttentionRequest[];
  /** `places`: how many agents this server holds at once. */
  setLiveness(space: SpaceId, ids: string[], places: number): void;
  recountAttention(row: EntitySummary): void;
}

const MINUTE = 60_000;
const DAY = 24 * 60;
const CHECKS = [
  'Build', 'Browser tests, Chrome', 'Browser tests, Firefox', 'Browser tests, Safari', 'Unit tests, 1 of 4', 'Unit tests, 2 of 4', 'Unit tests, 3 of 4', 'Unit tests, 4 of 4', 'Types', 'Lint', 'Texts in three languages', 'Contrast and names for screen readers',
  'Size of the pages', 'Links',
];
/** As many days as the server's board looks back. */
const BOARD_DAYS = 7;

/** What the real server answers when it does not start an agent. */
const REFUSED: Readonly<Record<string, ConstructorParameters<typeof CollabError>>> = {
  'no-login': ['forbidden', 'no anthropic credential is usable for this launch: the node admin has forbidden node anthropic credentials on this node — connect your own anthropic credential under Settings → Agent logins, or add a anthropic credential to this space'],
  full: ['limit_exceeded', 'session concurrency cap reached'],
  'no-answer': ['upstream_unavailable', 'the node did not answer within 30 seconds'],
};

const mate = (id: string, displayName: string): ActorSummary => ({ id, kind: 'team_member', displayName, avatar: null, role: null, ownerMemberId: ada.id, isAgent: true });
const MATES: Readonly<Record<Mate, ActorSummary>> = { forge, scout, iris: mate('act-iris', 'iris'), juno: mate('act-juno', 'juno') };
const STARTERS: Readonly<Record<Starter, ActorSummary>> = { ...MATES, ada, noor };
const PROJECT = { id: 'proj-tm8ui', title: 'tm8-ui' };
const HEAD = '5e0b3aa1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7';

/** Work that ended in the last six days: what comes back every day, and the small jobs in between. */
function overUntil(count: number): Job[] {
  const jobs: Job[] = [];
  const mates: readonly Mate[] = ['scout', 'forge', 'juno', 'iris'];
  const add = (title: string, since: number, i: number) => {
    const how = i % 13 === 6 ? 'crashed' : i % 11 === 4 ? 'stopped' : 'done';
    jobs.push({
      id: `smp-over-${jobs.length + 1}`, title, mate: mates[i % 4]!, model: i % 5 === 2 ? 'gpt-6.3-astra' : 'claude-opus-5-6', by: i % 3 === 0 ? 'noor' : 'ada',
      started: since + 9 + (i * 7) % 80, since,
      state: how === 'done' ? { status: 'exited', outcome: 'completed', endedKind: 'exited_clean' }
        : how === 'stopped' ? { status: 'exited', outcome: 'stopped', endedKind: 'stopped_by_operator' }
          : { status: 'failed', endedKind: i % 2 === 0 ? 'crashed' : 'server_restart' },
      // What broke here is Noor's: this person's own broken agents are told one by one in `NEED` and `BROKEN`.
      ...(how === 'crashed' ? { by: 'noor' as const } : {}),
    });
  };
  for (let i = 0; jobs.length < count; i += 1) {
    const at = 260 + i * 62;
    if (i % 4 === 0) add(FOUR_HOURLY_JOB, at, i);
    else if (i % 4 === 1) add(DAILY_JOBS[((i - 1) / 4) % DAILY_JOBS.length]!, at + 11, i);
    else add(SMALL_JOBS[(i - 2 - Math.floor(i / 4) * 2) % SMALL_JOBS.length]!, at + 23, i);
  }
  return jobs;
}

/** The agents an address asks for. */
export function sampleJobs(search: string): readonly Job[] {
  const wanted = new URLSearchParams(search).get('agents');
  if (wanted === null) return [];
  if (wanted === 'cases') return [...NEED, ...CUT_OFF, ...BROKEN, ...WORKING, AFTER_LIMIT, ...OVER];
  const told = [...NEED, ...WORKING, ...OVER];
  return [...told, ...overUntil(Math.max(0, (Number.parseInt(wanted, 10) || 0) - told.length))];
}

export function addSampleAgents(seam: FixtureSeam, world: SampleWorld, search: string = globalThis.location?.search ?? ''): void {
  const jobs = sampleJobs(search);
  const NOW = Date.now();
  const at = (ago: number): string => new Date(NOW - ago * MINUTE).toISOString();
  const { summaries, extras, attentionRows, space } = world;
  const jobOf = new Map(jobs.map((job) => [job.id, job]));

  /** 13:00 UTC, three days from now: a limit ends at an hour the provider names. */
  const limitEnds = new Date(NOW + 3 * DAY * MINUTE);
  limitEnds.setUTCHours(13, 0, 0, 0);
  /** What Claude Code prints when an allowance is spent. It stands in the agent's record as if the agent had said it. */
  const limitSaid = `You've hit your weekly limit · resets ${limitEnds.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}, 1pm (UTC)`;

  const put = (row: Pick<EntitySummary, 'id' | 'kind' | 'title' | 'state'> & Partial<EntitySummary>, content: EntityDetail['content'], connections?: EntityDetail['connections']): EntitySummary => {
    const summary: EntitySummary = {
      spaceId: space, parentId: null, position: 0, visibility: 'space', version: 1, activityAt: at(0), createdAt: at(0), updatedAt: at(0), deletedAt: null, createdBy: ada,
      counters: { likes: 0, dislikes: 0, stars: 0, points: 0, messages: 0, viewerReaction: null }, badges: {}, ...row,
    };
    summaries.set(summary.id, summary);
    extras.set(summary.id, {
      content, connections: connections ?? { outgoing: [], incoming: [], unresolvedHardDependencyCount: 0 },
      capabilities: { canEdit: true, canDelete: true, canAddChild: true, canLink: true, canPull: true, canReact: true, canGrantPoints: true, canComplete: true },
    });
    return summary;
  };

  if (jobs.length > 0) {
    for (const [i, one] of [MATES.scout, MATES.iris, MATES.juno].entries()) {
      put({ id: `ent-tm-${one.displayName}`, kind: 'team_member', title: one.displayName, excerpt: ['Looks things up and compares.', 'Writes the words of the shop.', 'Takes small jobs.'][i]!, position: i + 1,
        state: { kind: 'team_member', owner: ada, model: null, agentTool: null, liveWork: null, defaultProfileId: null } },
      { kind: 'team_member', instructions: '', skills: [], spells: [], recentActivity: [] } as unknown as EntityDetail['content']);
    }
  }

  for (const job of jobs) {
    const who = MATES[job.mate];
    const starter = STARTERS[job.by];
    const ended = job.state.status === 'exited' || job.state.status === 'failed';
    const outcome = (job.state.outcome as string | undefined) ?? 'open';
    const limited = job.state.stoppedBy === 'provider_limit';
    const cutOff = job.state.stoppedBy === 'restart';
    const criteria = (job.task?.criteria ?? []).map(([text, done], i) => ({ id: `ac-${i + 1}`, text, done, ...(done ? { doneBy: who.id, doneAt: at(job.since) } : {}) }));
    const task = job.task && put({
      id: `${job.id}-task`, kind: 'task', title: job.title, excerpt: job.task.asked, createdBy: starter, createdAt: at(job.started + 3), activityAt: at(job.since), updatedAt: at(job.since), category: { working: 'in_progress', in_review: 'in_progress', blocked: 'in_progress', done: 'done', cancelled: 'cancelled' }[job.task.status] as EntitySummary['category'],
      state: { kind: 'task', status: job.task.status, priority: 'medium', axes: {}, dueDate: null, assignees: [who], acceptance: { total: criteria.length, completed: criteria.filter((c) => c.done).length } },
    }, { kind: 'task', description: job.task.asked, acceptanceCriteria: criteria, pointsEstimate: null });

    const agent = put({
      id: job.id, kind: 'work_session', title: job.title, parentId: task?.id ?? null, createdBy: starter, createdAt: at(job.started), activityAt: at(job.since), updatedAt: at(job.since),
      state: {
        kind: 'work_session', agentTool: job.model.startsWith('claude') ? 'claude-code' : 'codex', model: job.model, shareMode: 'space', driveMode: 'owner', sessionKind: 'agent', teammate: who,
        startedAt: at(job.started), exitedAt: ended ? at(job.since) : null, workdirMode: job.files ? 'worktree' : 'project', checkoutBranch: job.files ? `agent/${job.id.slice(4)}` : null,
        ...job.state, outcome,
        ...(outcome === 'open' ? {} : { outcomeAt: at(job.since), outcomeBy: outcome === 'stopped' ? starter.id : who.id, outcomeSource: outcome === 'stopped' ? 'operator' : 'self' }),
        ...(limited ? { stoppedSaid: job.id === AFTER_LIMIT.id ? "You've hit your session limit · resets 1pm (UTC)" : limitSaid, limitEndsAt: job.id === AFTER_LIMIT.id ? at(25) : limitEnds.toISOString() } : {}),
        // Its process came up again when the restart was over. So did that of one of the idle ones, and nobody can say why it rests.
        ...(cutOff ? { cameBackAt: at(job.since), bootPhase: 'live', bootPhaseAt: at(job.since) } : job.id === 'smp-old-reviews' ? { bootPhase: 'live', bootPhaseAt: at(job.since + 1) } : {}),
      } as unknown as EntitySummary['state'],
    }, { kind: 'work_session', nodeId: 'node-fixture', launchProjectId: PROJECT.id, workingOn: task ? [task] : [], transcriptDoc: null });
    if (task) {
      const over = outcome !== 'open';
      extras.get(agent.id)!.connections = {
        incoming: [], unresolvedHardDependencyCount: 0,
        outgoing: [{ type: 'working_on', direction: 'outgoing', label: 'working on', edges: [{
          id: `${job.id}-works-on`, type: 'working_on', source: agent, target: task, createdBy: who, createdAt: at(job.started), updatedAt: at(job.since),
          props: { status: job.task!.status === 'in_review' || job.task!.status === 'blocked' ? job.task!.status : 'working', ...(over ? { endedAt: at(job.since), endReason: 'session_completed' } : {}) },
        }] }],
      };
    }

    // What it handed over stands as its own message: tm8 takes that one as the receipt when somebody accepts the work.
    const last = job.said?.at(-1);
    if (last && (outcome === 'completed' || job.task?.status === 'in_review')) {
      put({ id: `${job.id}-message`, kind: 'message', title: last[1].slice(0, 80), parentId: agent.id, createdBy: who, createdAt: at(last[0]), activityAt: at(last[0]), updatedAt: at(last[0]),
        state: { kind: 'message', anchorId: agent.id, rootMessageId: null, author: who, messageBatchId: null, editedAt: null } }, { kind: 'message', body: last[1], mentions: [], attachments: [] });
      agent.counters = { ...agent.counters, messages: 1 };
    }

    if (job.asks) {
      const { words, ago, level = 'normal' } = job.asks;
      attentionRows.push({
        id: `${job.id}-asks`, spaceId: space, entityId: agent.id, rootId: agent.id, reason: words, points: 50, status: 'open', version: 1, requestedBy: who, acknowledgedBy: null, resolvedBy: null, resolutionNote: null,
        createdAt: at(ago), updatedAt: at(ago), acknowledgedAt: null, resolvedAt: null, level, actionType: 'decide', assigneeId: ada.id, sourceWorkSessionId: agent.id, sourceSessionLive: !ended, origin: 'agent',
      });
      world.recountAttention(agent);
    }
  }
  const start = new URLSearchParams(search).get('start');
  const running = jobs.filter((job) => (job.live ?? true) && ['running', 'idle', 'spawning'].includes(job.state.status)).map((job) => job.id);
  if (jobs.length > 0 || start === 'no-place') world.setLiveness(space, running, start === 'no-place' ? running.length : 24);
  if (start === 'no-project') seam.projects = async () => [];

  /* --------------------------------------------------------------- commands */

  /** Agents that somebody started since the page was opened. */
  const startedHere = new Set<string>();
  /** The sample seam's own clock stands in July. What is done to one of these agents is done now, and its server tells everybody. */
  const now = () => new Date().toISOString();
  const touched = async (id: string, state: Record<string, unknown>): Promise<void> => {
    const agent = summaries.get(id as EntityId);
    if (!agent || !(jobOf.has(id) || startedHere.has(id))) return;
    Object.assign(agent.state, state);
    agent.activityAt = now();
    await seam.commands.shareSession(id as EntityId, { clientMutationId: `smp-${agent.version}` });
    agent.activityAt = now();
  };
  if (jobs.length > 0) {
    /* What an agent of this space gets to read without anybody choosing: what its teammate knows, and what its task names. */
    const bring = (kind: string, via: LaunchDefaultVia, titles: readonly string[]): LaunchDefaultsGroup => ({
      items: titles.map((title, i) => ({ entityId: `smp-${kind}-${i + 1}` as EntityId, kind, title, via, headerText: null, headerSource: null, promptBytes: 900 })), total: titles.length, budget: 12_000, floor: 0, minEntries: 1,
    });
    seam.commands.launchDefaults = {
      defaults: async (_space, { subjectId }) => ({
        memories: bring('memory', 'teammate', ['How the shop speaks to its customers', 'The tests to run before a pull request']),
        skills: bring('skill', 'teammate', ['Pages of the shop', 'Checking one’s own work']),
        references: bring('doc', 'linked', ['Sizes and spacing of the shop', 'What our customers said about the product page']),
        teammates: bring('team_member', 'teammate', []), taskId: subjectId ?? null, contextIndex: 'on', warnings: [],
      }),
    };
  }
  if (jobs.length > 0 || start !== null) {
    const { postMessage, resume, terminate, completeSession, spawn } = seam.commands;
    seam.commands.spawn = async (input) => {
      const refused = start === null ? undefined : REFUSED[start];
      if (refused) throw new CollabError(...refused);
      const started = await spawn(input);
      const agent = summaries.get(started.entity!.id)!;
      agent.createdAt = now();
      startedHere.add(agent.id);
      await touched(agent.id, { startedAt: now(), teammate: Object.values(MATES).find((one) => one.id === (agent.state as { teammate?: ActorSummary }).teammate?.id || `ent-tm-${one.displayName}` === input.teamMemberId) });
      return started;
    };
    /* A message reaches an agent at its prompt, and it goes on. */
    seam.commands.postMessage = async (input) => {
      const posted = await postMessage(input);
      for (const id of input.anchorIds) if (['idle', 'running'].includes(String(sessionRecordOf(summaries.get(id)?.state)?.status))) await touched(id, { status: 'running', stoppedBy: null, stoppedSaid: null, limitEndsAt: null, cameBackAt: null });
      return posted;
    };
    seam.commands.resume = async (id, input) => { const done = await resume(id, input); await touched(id, { bootPhase: 'live', bootPhaseAt: now() }); return done; };
    seam.commands.terminate = async (id, input) => { const done = await terminate(id, input); await touched(id, { exitedAt: now(), outcomeAt: now(), outcomeBy: ada.id }); return done; };
    seam.commands.completeSession = async (id, input) => { const done = await completeSession(id, input); await touched(id, { exitedAt: now(), outcomeAt: now(), outcomeBy: ada.id }); return done; };
  }

  /* ------------------------------------------------------------------ reads */

  const transcript = seam.transcript.bind(seam);
  seam.transcript = async (id, opts): Promise<SessionTranscriptPage> => {
    const job = jobOf.get(id);
    if (!job) return transcript(id, opts);
    const spoken = (job.said ?? []).map(([ago, text]) => ({ at: at(ago), source: 'assistant' as const, text: text === LIMIT_SAID ? limitSaid : text, truncated: false }));
    const entries = [...(job.task && (spoken.length > 0 || job.step) ? [{ at: at(job.started), source: 'user' as const, text: job.task.asked, truncated: false }] : []), ...spoken];
    const there = entries.length > 0;
    const since = Math.max(1, job.started - job.since);
    return {
      sessionId: id, available: there, unavailableReason: there ? null : 'no_transcript_file', searchedPaths: [], agentTool: there ? 'claude-code' : null, entries,
      stats: there ? {
        partial: false, userMessages: 1, assistantMessages: spoken.length, toolCalls: Math.round(since * 0.7), inputTokens: since * 3_100, outputTokens: since * 420, cacheReadTokens: since * 41_000,
        cacheCreationTokens: since * 1_900, tools: [{ name: 'Edit', count: Math.round(since * 0.2) }, { name: 'Read', count: Math.round(since * 0.3) }], models: [job.model],
      } : null,
      stuck: null, lastActivityAt: there ? at(job.since) : null, malformed: 0, windowStart: there ? 0 : null, hasOlder: false,
      ...(there && opts?.files ? { fileChanges: {
        files: (job.files ?? []).map(([path, linesAdded, linesRemoved], i, all) => ({ path, edits: 1, linesAdded, linesRemoved, hunks: [], hunksTruncated: false, lastTurn: i === all.length - 1 })),
        totalAdded: sum(job, 1), totalRemoved: sum(job, 2), filesTruncated: false, source: 'transcript', turns: 1,
      } } : {}),
    };
  };

  /* An agent that changed files works in its own copy, on a branch of its own. The one that works leaves its last file open. */
  const branchOf = (job: Job): string => `agent/${job.id.slice(4)}`;
  const openFiles = new Map<string, SessionGitFile[]>(jobs.filter((job) => job.files && job.state.status === 'running').map((job) => [job.id, job.files!.slice(-1).map(([path]) => ({ path, status: ' M' }))]));
  const isIn = (file: SessionGitFile, scope: SessionGitDiffScope): boolean => scope === 'session' || (scope === 'staged' ? file.status[0] !== ' ' && file.status !== '??' : file.status[1] !== ' ' && file.status !== '??');
  const dirtyOf = (files: readonly SessionGitFile[]): SessionGitStatus['dirty'] => ({ staged: files.filter((f) => isIn(f, 'staged')).length, unstaged: files.filter((f) => isIn(f, 'unstaged')).length, untracked: files.filter((f) => f.status === '??').length, total: files.length });

  const { gitDiff, gitStatus, gitCheckouts } = seam;
  seam.gitDiff = async (id, opts): Promise<SessionGitDiff> => {
    const job = jobOf.get(id);
    if (!job) return gitDiff.call(seam, id, opts);
    const scope = opts?.scope ?? 'session';
    const open = openFiles.get(id) ?? [];
    const files = (job.files ?? []).filter(([path]) => (!opts?.path || path === opts.path) && (scope === 'session' || open.some((f) => f.path === path && isIn(f, scope)))).map(([path, additions, deletions]) => ({ path, additions, deletions }));
    const there = job.files !== undefined;
    const all = (key: 'additions' | 'deletions'): number => files.reduce((total, file) => total + file[key], 0);
    const [one] = files;
    const shown = opts?.path && one ? (LINES[one.path] ?? []).filter((line) => !line.startsWith(' ')).length : 0;
    return {
      sessionId: id, available: there, unavailableReason: there ? null : 'no_worktree', branch: there ? branchOf(job) : null, baseRef: there ? 'main' : null, baseOid: null, mergeBaseOid: null, headOid: null,
      stat: { filesChanged: files.length, additions: all('additions'), deletions: all('deletions') }, files, filesTruncated: false,
      diff: opts?.path && one ? diffOf(one.path) : '', diffTruncated: Boolean(opts?.path && one && shown < one.additions + one.deletions),
      scope, path: opts?.path ?? null, hunks: null, hunkDigest: null, untracked: false, checkedAt: at(0),
    };
  };
  seam.gitStatus = async (id): Promise<SessionGitStatus> => {
    const job = jobOf.get(id);
    if (!job?.files) return gitStatus.call(seam, id);
    const files = openFiles.get(id) ?? [];
    return {
      sessionId: id, available: true, unavailableReason: null, worktreeId: `${id}-copy` as EntityId, branch: branchOf(job), baseRef: 'main', baseOid: HEAD, headOid: HEAD, ahead: 3, behind: 0,
      dirty: dirtyOf(files), files: [...files], filesTruncated: false, stashes: [], checkedAt: now(),
    };
  };
  /* The others changed no file, or work where others do too. */
  seam.gitCheckouts = async (id): Promise<SessionCheckouts> => (jobOf.has(id)
    ? { sessionId: id, available: false, unavailableReason: jobOf.get(id)!.files ? 'has_worktree' : 'no_workdir', checkouts: [], checkoutsTruncated: false, checkedAt: now() }
    : gitCheckouts.call(seam, id));
  const { gitStage, gitCommit } = seam.commands;
  seam.commands.gitStage = async (id, input) => {
    const job = jobOf.get(id);
    if (!job?.files) return gitStage(id, input);
    const paths = input.paths ?? (input.hunks ? [input.hunks.path] : []);
    const files = (openFiles.get(id) ?? []).map((file) => (input.all || paths.includes(file.path) ? { ...file, status: input.action === 'stage' ? 'M ' : ' M' } : file));
    openFiles.set(id, files);
    return { sessionId: id, worktreeId: `${id}-copy` as EntityId, action: input.action, branch: branchOf(job), paths: [...paths], all: input.all ?? false, staged: files.filter((f) => isIn(f, 'staged')), files, filesTruncated: false, dirty: dirtyOf(files), checkedAt: now() };
  };
  seam.commands.gitCommit = async (id, input) => {
    const job = jobOf.get(id);
    if (!job?.files) return gitCommit(id, input);
    const files = openFiles.get(id) ?? [];
    const taken = input.all ? files : files.filter((f) => input.paths?.includes(f.path) || isIn(f, 'staged'));
    openFiles.set(id, files.filter((f) => !taken.includes(f)));
    return { sessionId: id, worktreeId: `${id}-copy` as EntityId, oid: HEAD, branch: branchOf(job), files: taken };
  };

  /* ------------------------------------------------------------------ board */

  const pullOf = (job: Job | undefined): WorkPullRequest | null => (job?.pull ? {
    id: `${job.id}-pull`, repository: 'atelier/shop', url: `https://github.com/atelier/shop/pull/${job.pull.number}`, state: 'open', headRef: `agent/${job.id.slice(4)}`, baseRef: 'main', headSha: HEAD,
    ciStatus: 'passing', mergeState: 'clean', heldByGitHub: null, fetchedAt: at(2), lastPolledAt: at(2), followed: true, problem: null, checks: { passed: 14, failed: 0, running: 0 }, openThreads: 0,
    firstSeenAt: at(job.since + 4), ...job.pull,
  } : null);
  for (const job of jobs) {
    const pull = pullOf(job);
    if (!pull) continue;
    put({
      id: pull.id, kind: 'pull_request', title: pull.title!, createdBy: MATES[job.mate], createdAt: pull.firstSeenAt, activityAt: pull.firstSeenAt, updatedAt: at(2),
      state: { kind: 'pull_request', repository: pull.repository, number: pull.number, state: pull.state, url: pull.url, fetchedAt: at(2), stale: false },
    }, { kind: 'pull_request', diffStat: { additions: sum(job, 1), deletions: sum(job, 2) }, checks: pull.ciStatus === 'pending' ? 'pending' : 'green' } as EntityDetail['content']);
  }
  const agents = (): EntitySummary[] => [...summaries.values()].filter((s) => isSessionState(s.state) && s.deletedAt === null && ((s.state as { sessionKind?: string }).sessionKind ?? 'agent') === 'agent' && (jobs.length === 0 || jobOf.has(s.id) || startedHere.has(s.id)));
  const endedAtOf = (s: EntitySummary): string | null => {
    const rec = sessionRecordOf(s.state)!;
    return rec.status === 'exited' || rec.status === 'failed' ? rec.exitedAt ?? s.updatedAt : null;
  };
  const boardRow = (s: EntitySummary): BoardSession => {
    const rec = sessionRecordOf(s.state)!;
    const work = extras.get(s.id)?.content;
    const task = work?.kind === 'work_session' ? work.workingOn.map((t) => summaries.get(t.id) ?? t)[0] : undefined;
    const pull = pullOf(jobOf.get(s.id));
    const asks = attentionRows.filter((r) => r.entityId === s.id && r.status === 'open').map((r) => ({
      id: r.id, entityId: s.id, entityKind: 'work_session', words: r.reason, person: r.assigneeId ? { id: r.assigneeId, title: summaries.get(r.assigneeId)?.title ?? 'Ada' } : null, at: r.createdAt, toMerge: false,
    }));
    const by = (s.state as { teammate?: ActorSummary }).teammate;
    return {
      id: s.id, title: s.title, teammate: by ? { id: by.id, title: by.displayName } : null, model: rec.model, agentTool: null, project: PROJECT, status: rec.status as BoardSession['status'], statusSince: s.activityAt,
      outcome: rec.outcome, endedKind: rec.endedKind, startedAt: rec.startedAt ?? s.createdAt, endedAt: endedAtOf(s),
      task: task?.state.kind === 'task' ? { id: task.id, title: task.title, status: task.state.status } : null, tasks: task ? 1 : 0,
      ask: asks[0] ?? null, asks: asks.length, pullRequests: pull ? [pull] : [], pulls: pull ? 1 : 0,
    };
  };
  const pullRow = (job: Job): PullRequestRow => {
    const s = summaries.get(job.id as EntityId)!;
    const row = boardRow(s);
    return { ...pullOf(job)!, session: { id: s.id, title: s.title, teammate: row.teammate, running: row.endedAt === null, endedAt: row.endedAt }, task: row.task, tasks: row.tasks, settledAt: job.pull!.state === 'merged' ? at(job.since) : null };
  };
  /** The checks one by one, as many as the numbers beside the pull request say. */
  const checksOf = ({ checks: { passed, failed, running } }: WorkPullRequest): PullRequestCheck[] => CHECKS.slice(0, passed + failed + running).map((name, i) => {
    const result = i < failed ? 'failed' as const : i < failed + running ? 'running' as const : 'passed' as const;
    return { name, result, conclusion: result === 'running' ? null : result === 'failed' ? 'failure' : 'success', url: null, startedAt: at(9), endedAt: result === 'running' ? null : at(8 - (i % 5)) };
  });
  const step = (job: Job | undefined) => (job?.step ? { words: job.step[0], at: at(job.step[1]) } : null);

  seam.commands.workBoard = {
    async board(spaceId): Promise<AgentsBoard> {
      const since = new Date(Date.now() - BOARD_DAYS * DAY * MINUTE).toISOString();
      const rows = agents().map(boardRow).filter((r) => r.endedAt === null || r.endedAt >= since || r.pullRequests.some((p) => p.state === 'open'))
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
      return structuredClone({ spaceId, readAt: new Date().toISOString(), since, sessions: rows, total: rows.length, ended: rows.filter((r) => r.endedAt !== null).length });
    },
    async live(spaceId) {
      const { liveEntityIds } = await seam.liveness.refresh(spaceId as SpaceId);
      return new Set(liveEntityIds);
    },
    async more(_space, ids) { return structuredClone(ids.flatMap((id) => summaries.get(id as EntityId) ?? [])); },
    onAgent: (changed) => seam.onEvent((event) => { if (event.type === 'entity.upsert' && isSessionState(event.entity.state)) changed(event.entity); }),
    async pullRequests(spaceId) {
      const rows = jobs.filter((job) => job.pull).map(pullRow);
      const open = rows.filter((r) => r.state === 'open');
      const settled = rows.filter((r) => r.state !== 'open');
      return { spaceId, readAt: at(0), since: at(14 * DAY), open, openTotal: open.length, unread: [], unreadTotal: 0, settled, settledTotal: settled.length };
    },
    async pullRequest(id) {
      const job = jobs.find((one) => `${one.id}-pull` === id);
      if (!job) throw new CollabError('not_found', `pull request ${id} not found`);
      const pullRequest = pullRow(job);
      return { readAt: at(0), pullRequest, commit: null, checks: checksOf(pullRequest), threads: [], tasks: pullRequest.task ? [pullRequest.task] : [], sentBack: [], merge: null };
    },
    async find(_space, words) {
      return agents().filter((s) => s.title.toLowerCase().includes(words.toLowerCase())).slice(0, FOUND_MAX).map(boardRow)
        .map(({ id, title, status, outcome, endedKind, startedAt, endedAt }) => ({ id, title: title ?? '', status, outcome, endedKind, startedAt, endedAt }));
    },
    async doing() {
      return new Map(jobs.filter((job) => job.step || job.helpers).map((job) => [job.id, { step: step(job), helpers: job.helpers?.length ?? 0 }]));
    },
    async inside(_space, id) {
      const job = jobOf.get(id);
      return { step: step(job), helpers: (job?.helpers ?? []).map(([name, words, ago], i) => ({ key: `helper:${id}:${i}`, name, model: job!.model, step: { words, at: at(ago) } })) };
    },
    onMoved: (moved) => seam.onEvent((event) => { if (movesWork(event)) moved(); }),
    onStep: () => () => undefined,
  };
}

const sum = (job: Job, of: 1 | 2): number => (job.files ?? []).reduce((n, file) => n + file[of], 0);
