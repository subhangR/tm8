// SpawnService.resume — the ORCHESTRATION, not the pure helpers.
//
// session-resume.test.ts covers the command builder and the rollout parser.
// Neither of those could have caught the defects this file exists for: the
// resume path shipped with no service-level test at all, and three separate
// bugs lived in the gap between "the helpers are right" and "resume calls them
// correctly".
//
// Every test here stops BEFORE a PTY is spawned. That is deliberate, not a
// limitation: resume refuses under TM8_AGENT_CMD (it cannot know an operator
// wrapper's resume flags), so a hermetic echo-agent harness is impossible by
// construction. The two paths that reach the RPC use the ledger-replay
// short-circuit, which returns with `reused: true` before any child exists —
// which is exactly where the node-id assertion belongs anyway.

import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PtyHostService } from '../src/pty/PtyHostService.js';
import type { PtyExitInfo } from '../src/pty/types.js';
import { RESUME_FAILED_PREFIX, SpawnService, replayedSelection } from '../src/spawn/SpawnService.js';
import { resolveAgentBinary } from '../src/spawn/manifest.js';
import { isolateCodexMcpHome, sessionManifestPath } from '../src/spawn/mcp-home.js';
import { SpawnError, type WorkSessionResumeInfo } from '../src/spawn/types.js';
import { FakeGraph } from './fake-graph.js';

// The one test below drives resume PAST its binary preflight (assertAgentRuntime)
// to reach the PTY-reuse race. That preflight legitimately fails closed when the
// real `claude` CLI is absent — as it is on CI — so the scenario is only
// reachable where the binary exists. Gate it on binary presence, the same way
// credential-injection-live.test.ts gates its real-CLI probes, so CI skips it
// cleanly instead of surfacing 'agent CLI claude was not found' as a failure.
const CLAUDE_BINARY = resolveAgentBinary('claude', process.env.PATH ?? '');

const SESSION_ID = '44444444-4444-4444-8444-444444444444';
const SPACE_ID = '11111111-1111-4111-8111-111111111111';
const MEMBER_ID = '22222222-2222-4222-8222-222222222222';
const AUTH = { identityId: 'identity-1', actorId: 'actor-1' };
const NODE_ID = 'node-resuming';

const RESUME_INFO: WorkSessionResumeInfo = {
  sessionId: SESSION_ID,
  spaceId: SPACE_ID,
  teamMemberId: MEMBER_ID,
  parentSessionId: null,
  projectId: null,
  taskIds: [],
  workdirMode: 'scratch',
  workdirPath: null,
  mode: 'worker',
  model: 'claude-opus-5',
  agentTool: 'claude-code',
  title: 'a session that stopped',
  status: 'exited',
  nativeSessionId: 'pre-minted-claude-uuid',
  agentConfigDir: null,
};

// --- codex rollout fixture helpers (same shapes as session-resume.test.ts) ---
const marker = (id: string): string => `<tm8_session_id>${id}</tm8_session_id>`;
const meta = (id: string, cwd: string, timestamp: string): string =>
  JSON.stringify({ type: 'session_meta', payload: { id, cwd, timestamp } });
const userTurn = (text: string): string =>
  JSON.stringify({
    type: 'response_item',
    payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] },
  });

describe('SpawnService.resume — guards and orchestration', () => {
  let dataDir: string;
  let projectDir: string;
  let pty: PtyHostService;
  let graph: FakeGraph;

  /** A service with no TM8_AGENT_CMD, so resume reaches its real logic. */
  function serviceWith(env: NodeJS.ProcessEnv = {}): SpawnService {
    return new SpawnService({
      graph,
      pty,
      baseUrl: 'http://127.0.0.1:4614',
      dataDir,
      nodeId: NODE_ID,
      env: { PATH: process.env.PATH ?? '', ...env },
    });
  }

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'tm8-resume-data-'));
    projectDir = await mkdtemp(join(tmpdir(), 'tm8-resume-proj-'));
    graph = new FakeGraph({ workingDir: projectDir, withProject: false });
    pty = new PtyHostService();
    graph.resumeInfo = { ...RESUME_INFO };
  });

  afterEach(async () => {
    pty.shutdownAll();
    await rm(dataDir, { recursive: true, force: true });
    await rm(projectDir, { recursive: true, force: true });
  });

  async function expectRefusal(
    promise: Promise<unknown>,
    code: SpawnError['code'],
  ): Promise<SpawnError> {
    const error = await promise.then(
      () => null,
      (e: unknown) => e,
    );
    expect(error, 'expected resume to refuse, but it resolved').toBeInstanceOf(SpawnError);
    expect((error as SpawnError).code).toBe(code);
    return error as SpawnError;
  }

  it('refuses a session that is still spawning', async () => {
    graph.resumeInfo = { ...RESUME_INFO, status: 'spawning' };
    const error = await expectRefusal(
      serviceWith().resume(AUTH, { sessionId: SESSION_ID }),
      'conflict',
    );
    expect(error.message).toContain("is 'spawning'");
    // Nothing was written: a refused resume must not touch the row.
    expect(graph.resumes).toHaveLength(0);
    expect(graph.transitions).toHaveLength(0);
  });

  // --- stale sessions: resume without waiting for the reaper -----------------

  it.each(['running', 'idle'] as const)(
    'marks a STALE %s session lost, then resumes it — no wait for the reaper',
    async (status) => {
      graph.resumeInfo = { ...RESUME_INFO, status, nodeId: NODE_ID };
      graph.resumeReplayed = true;
      const result = await serviceWith().resume(AUTH, { sessionId: SESSION_ID, clientMutationId: 'cmid-stale' });

      expect(result.reused).toBe(true);
      // The lost verdict is recorded BEFORE the resurrection RPC runs.
      const lost = graph.transitions.filter((t) => t.sessionId === SESSION_ID);
      expect(lost.map((t) => t.status)).toEqual(['failed']);
      expect(lost[0]).toMatchObject({ endedKind: 'lost' });
      expect(graph.resumes).toEqual([
        { sessionId: SESSION_ID, clientMutationId: 'cmid-stale', nodeId: NODE_ID },
      ]);
    },
  );

  it('treats an unowned running row as this node\'s ghost', async () => {
    graph.resumeInfo = { ...RESUME_INFO, status: 'running', nodeId: null };
    graph.resumeReplayed = true;
    await serviceWith().resume(AUTH, { sessionId: SESSION_ID });
    expect(graph.transitions.map((t) => t.status)).toEqual(['failed']);
    expect(graph.resumes).toHaveLength(1);
  });

  it('refuses a running session ANOTHER node owns — its PTY may be live there', async () => {
    graph.resumeInfo = { ...RESUME_INFO, status: 'running', nodeId: 'node-elsewhere' };
    const error = await expectRefusal(
      serviceWith().resume(AUTH, { sessionId: SESSION_ID }),
      'conflict',
    );
    expect(error.message).toContain('node-elsewhere');
    expect(graph.transitions).toHaveLength(0);
    expect(graph.resumes).toHaveLength(0);
  });

  it('refuses a session whose Teammate edge is gone', async () => {
    graph.resumeInfo = { ...RESUME_INFO, teamMemberId: null };
    await expectRefusal(
      serviceWith().resume(AUTH, { sessionId: SESSION_ID }),
      'invalid_input',
    );
    expect(graph.resumes).toHaveLength(0);
  });

  it('refuses under a TM8_AGENT_CMD operator wrapper', async () => {
    await expectRefusal(
      serviceWith({ TM8_AGENT_CMD: 'echo-agent' }).resume(AUTH, { sessionId: SESSION_ID }),
      'not_implemented',
    );
    expect(graph.resumes).toHaveLength(0);
  });

  it('refuses a Claude session with no pre-minted native id, rather than starting a fresh conversation', async () => {
    graph.resumeInfo = { ...RESUME_INFO, nativeSessionId: null };
    const error = await expectRefusal(
      serviceWith().resume(AUTH, { sessionId: SESSION_ID }),
      'conflict',
    );
    expect(error.message).toContain('no recorded native session id');
    // The critical half: it refused BEFORE mutating status. A resume that
    // flipped the row to `spawning` and then failed would strand the session.
    expect(graph.resumes).toHaveLength(0);
  });

  it('refuses a Claude session whose own home holds no saved conversation, before touching its status', async () => {
    // The live case: a session crashed seconds after boot, before Claude wrote
    // its first turn. `claude --resume <id>` would exit 1 and read as a broken
    // runner; the refusal says what happened and what to do instead.
    const home = await mkdtemp(join(tmpdir(), 'tm8-resume-home-'));
    try {
      graph.resumeInfo = { ...RESUME_INFO, agentConfigDir: home };
      const error = await expectRefusal(serviceWith().resume(AUTH, { sessionId: SESSION_ID }), 'conflict');
      expect(error.message).toContain('ended before Claude saved its conversation');
      expect(error.message).toContain('start a new session');
      expect(graph.resumes).toHaveLength(0);
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });

  // --- defect C: node ownership moves with the resume -----------------------

  it('hands the RESUMING node id to the RPC, so the row follows the PTY', async () => {
    // The ledger-replay short-circuit returns before any child is spawned,
    // which is all this assertion needs.
    graph.resumeReplayed = true;
    const result = await serviceWith().resume(AUTH, {
      sessionId: SESSION_ID,
      clientMutationId: 'cmid-1',
    });

    expect(result.reused).toBe(true);
    expect(graph.resumes).toEqual([
      { sessionId: SESSION_ID, clientMutationId: 'cmid-1', nodeId: NODE_ID },
    ]);
  });

  it('restores the parent coordinator as the durable return route', async () => {
    const coordinatorSessionId = '55555555-5555-4555-8555-555555555555';
    graph.resumeInfo = {
      ...RESUME_INFO,
      mode: 'coordinated-worker',
      parentSessionId: coordinatorSessionId,
    };
    graph.resumeReplayed = true;

    const result = await serviceWith().resume(AUTH, { sessionId: SESSION_ID });

    expect(result.manifest.coordinator).toEqual({
      sessionId: coordinatorSessionId,
      kind: 'work_session',
    });
  });

  it('restores a CHAT coordinator as a chat, not as a session (176)', async () => {
    // Resume re-reads the parent's kind rather than trusting the recorded
    // manifest: a worker that comes back must be told the same thing about its
    // return address as it was told at launch, and a chat that has since been
    // deleted should stop being described as one.
    const chatId = '66666666-6666-4666-8666-666666666666';
    graph.resumeInfo = {
      ...RESUME_INFO,
      mode: 'coordinated-worker',
      parentSessionId: chatId,
    };
    graph.resumeReplayed = true;

    graph.parentKind = 'chat';

    const result = await serviceWith().resume(AUTH, { sessionId: SESSION_ID });

    expect(result.manifest.coordinator).toEqual({ sessionId: chatId, kind: 'chat' });
    expect(graph.spawnContextInputs.at(-1)?.parentSessionId).toBe(chatId);
  });

  // --- the launch's selection survives resume (#741 review, finding 1) ------

  it('replays the recorded selection and reasons, so the resumed manifest keeps its audit', async () => {
    const memory = '77777777-7777-4777-8777-777777777777';
    const doc = '88888888-8888-4888-8888-888888888888';
    graph.postures.set(SESSION_ID, {
      accessMode: null, permissionMode: null,
      selection: { memoryIds: [memory], referenceIds: [doc] },
      selectionReasons: { skills: 'jev-failed' },
    });
    graph.resumeReplayed = true;

    const result = await serviceWith().resume(AUTH, { sessionId: SESSION_ID });

    expect(graph.spawnContextInputs.at(-1)).toMatchObject({
      selection: { memoryIds: [memory], referenceIds: [doc] },
      selectionReplay: true,
    });
    expect(result.manifest.launch.selection).toEqual({ memoryIds: [memory], referenceIds: [doc] });
    expect(result.manifest.launch.selectionReasons).toEqual({ skills: 'jev-failed' });
    expect(result.manifest.context?.groups).toMatchObject({
      memories: { mode: 'selected' },
      skills: { mode: 'default', reason: 'jev-failed' },
      references: { mode: 'selected' },
    });
  });

  it('a session launched without a selection resumes on the defaults, as before', async () => {
    graph.postures.set(SESSION_ID, { accessMode: null, permissionMode: null });
    graph.resumeReplayed = true;
    const result = await serviceWith().resume(AUTH, { sessionId: SESSION_ID });
    expect(graph.spawnContextInputs.at(-1)).not.toHaveProperty('selection');
    expect(result.manifest.launch).not.toHaveProperty('selection');
    expect(result.manifest.context?.groups?.memories).toEqual({ mode: 'default', reason: 'no-selection' });
  });

  it('never half-applies a malformed recorded selection, and flags it', () => {
    const posture = { accessMode: null, permissionMode: null };
    expect(replayedSelection({ ...posture, selection: { memoryIds: ['not-a-uuid'] } })).toEqual({ invalid: true });
    expect(replayedSelection({ ...posture, selection: { memoryIds: [] }, selectionReasons: { skills: 'x' } })).toEqual({ invalid: true });
    const tooMany = Array.from({ length: 241 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    expect(replayedSelection({ ...posture, selection: { skillIds: tooMany } })).toEqual({ invalid: true });
    expect(replayedSelection(posture)).toEqual({});
    expect(replayedSelection(null)).toEqual({});
  });

  it('a resume whose recorded selection is malformed loads the defaults and audits replay-invalid', async () => {
    graph.postures.set(SESSION_ID, { accessMode: null, permissionMode: null, selection: { memoryIds: 'nope' } });
    graph.resumeReplayed = true;
    const result = await serviceWith().resume(AUTH, { sessionId: SESSION_ID });
    expect(graph.spawnContextInputs.at(-1)).not.toHaveProperty('selection');
    expect(result.manifest.context?.groups?.memories).toEqual({ mode: 'default', reason: 'replay-invalid' });
  });

  it('a resume that fails at spawn records "Failed to resume: <error>" (Spec D1 §9 scenario 29)', async () => {
    // No agent binary on PATH: the preflight fails AFTER the RPC moved the row
    // to spawning, which is exactly "a resume fails at spawn". The row still
    // carries the previous run's ended kind, so the reason is what says so.
    await expect(
      serviceWith({ PATH: join(dataDir, 'no-bin'), HOME: dataDir }).resume(AUTH, { sessionId: SESSION_ID }),
    ).rejects.toThrow();
    const failed = graph.transitions.filter((t) => t.sessionId === SESSION_ID);
    expect(failed.map((t) => t.status)).toEqual(['failed']);
    expect(failed[0]!.endedReason).toMatch(new RegExp(`^${RESUME_FAILED_PREFIX}\\S`));
    expect(failed[0]!.endedReason).toContain(failed[0]!.error!);
  });

  it('does not boot a second child on a ledger replay', async () => {
    graph.resumeReplayed = true;
    await serviceWith().resume(AUTH, { sessionId: SESSION_ID, clientMutationId: 'cmid-1' });
    expect(pty.hasSession(SESSION_ID)).toBe(false);
    // A replay is a transport retry — the status must not be re-driven.
    expect(graph.statusesFor(SESSION_ID)).toHaveLength(0);
  });

  it.runIf(CLAUDE_BINARY !== null)('does not kill a live PTY reused after the optimistic resume guard', async () => {
    // Reproduce the race instead of returning a decorative `reused` flag from
    // a fake: the host owns a REAL, live PTY. The initial guard observes the
    // pre-race state, then the real spawnIfAbsent discovers and reuses it.
    pty.spawn({
      sessionId: SESSION_ID,
      command: `${JSON.stringify(process.execPath)} -e ${JSON.stringify('setInterval(() => {}, 1_000)')}`,
      cwd: projectDir,
      env: {
        PATH: process.env.PATH ?? '',
        HOME: dataDir,
        SHELL: '/bin/sh',
      },
    });
    expect(pty.hasSession(SESSION_ID)).toBe(true);

    vi.spyOn(pty, 'hasSession').mockReturnValueOnce(false);
    const kill = vi.spyOn(pty, 'kill');
    vi.spyOn(graph, 'transition').mockRejectedValueOnce(
      new Error('injected graph failure after PTY reuse'),
    );

    await expect(
      serviceWith({ HOME: dataDir }).resume(AUTH, { sessionId: SESSION_ID }),
    ).rejects.toThrow('injected graph failure after PTY reuse');

    expect(kill).not.toHaveBeenCalled();
    expect(pty.hasSession(SESSION_ID)).toBe(true);
    expect(graph.statusesFor(SESSION_ID)).toEqual(['failed']);
  });

  it('a resumed minimal claude lane keeps the operator-skill trim and --no-chrome, argv and record', async () => {
    // SpawnService composes the manifest at TWO sites (spawn and resume); a
    // harness input wired on one only would resume a lane with every operator
    // skill listed again. A stub `claude` on PATH gets past the binary
    // preflight; the PTY is mocked, so it never runs.
    const configDir = join(dataDir, 'claude-home');
    await mkdir(join(configDir, 'skills', 'astro'), { recursive: true });
    await writeFile(join(configDir, 'skills', 'astro', 'SKILL.md'), '---\nname: astro\n---\n');
    const binDir = join(dataDir, 'bin');
    await mkdir(binDir, { recursive: true });
    await writeFile(join(binDir, 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    let command = '';
    vi.spyOn(pty, 'spawnIfAbsent').mockImplementation(((input: { command: string }) => {
      command = input.command;
      return { reused: false };
    }) as never);
    vi.spyOn(pty, 'beginPromptHandoff').mockImplementation(() => {});
    vi.spyOn(pty, 'waitForBootSettlement').mockResolvedValue(null);

    const result = await serviceWith({
      PATH: `${binDir}:${process.env.PATH ?? ''}`, HOME: dataDir, CLAUDE_CONFIG_DIR: configDir,
    }).resume(AUTH, { sessionId: SESSION_ID });

    expect(command).toContain('--no-chrome');
    expect(command).toContain('"astro":"off"');
    expect(command).toContain("--resume 'pre-minted-claude-uuid'");
    expect(result.manifest.launch.harness?.skillOverrides?.off).toContainEqual({ name: 'astro', source: 'user-unselected' });
  });

  it('REPLAYS the launch\'s recorded skill plan instead of recomputing it from today\'s config home', async () => {
    // The home NOW holds `astro`, which a fresh plan would turn off; the launch
    // recorded a plan from before `astro` existed, with `graphify` name-only.
    // A resumed conversation must boot with the harness it launched with.
    const configDir = join(dataDir, 'claude-home');
    await mkdir(join(configDir, 'skills', 'astro'), { recursive: true });
    await writeFile(join(configDir, 'skills', 'astro', 'SKILL.md'), '---\nname: astro\n---\n');
    const binDir = join(dataDir, 'bin');
    await mkdir(binDir, { recursive: true });
    await writeFile(join(binDir, 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const recorded = {
      off: [{ name: 'init', source: 'builtin-trim' }, { name: 'claude-in-chrome', source: 'chrome' }],
      nameOnly: [{ name: 'graphify', source: 'native-name-only' }],
    };
    graph.postures.set(SESSION_ID, { accessMode: null, permissionMode: null, skillOverrides: recorded });
    let command = '';
    vi.spyOn(pty, 'spawnIfAbsent').mockImplementation(((input: { command: string }) => {
      command = input.command;
      return { reused: false };
    }) as never);
    vi.spyOn(pty, 'beginPromptHandoff').mockImplementation(() => {});
    vi.spyOn(pty, 'waitForBootSettlement').mockResolvedValue(null);

    const result = await serviceWith({
      PATH: `${binDir}:${process.env.PATH ?? ''}`, HOME: dataDir, CLAUDE_CONFIG_DIR: configDir,
    }).resume(AUTH, { sessionId: SESSION_ID });

    expect(command).toContain(`"skillOverrides":{"graphify":"name-only","init":"off"}`);
    expect(command).not.toContain('astro');
    expect(command).toContain('--no-chrome');
    expect(result.manifest.launch.harness?.skillOverrides).toEqual(recorded);
  });

  it('TM8_HARNESS_SURFACE=inherit keeps MCP isolated while omitting skill/plugin trim on resume', async () => {
    const configDir = join(dataDir, 'claude-home');
    await mkdir(join(configDir, 'skills', 'astro'), { recursive: true });
    await writeFile(join(configDir, 'skills', 'astro', 'SKILL.md'), '---\nname: astro\n---\n');
    const binDir = join(dataDir, 'bin');
    await mkdir(binDir, { recursive: true });
    await writeFile(join(binDir, 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    // A recorded minimal plan does not survive the switch: inherit outranks replay.
    graph.postures.set(SESSION_ID, {
      accessMode: null, permissionMode: null,
      skillOverrides: { off: [{ name: 'init', source: 'builtin-trim' }, { name: 'claude-in-chrome', source: 'chrome' }] },
    });
    let command = '';
    vi.spyOn(pty, 'spawnIfAbsent').mockImplementation(((input: { command: string }) => {
      command = input.command;
      return { reused: false };
    }) as never);
    vi.spyOn(pty, 'beginPromptHandoff').mockImplementation(() => {});
    vi.spyOn(pty, 'waitForBootSettlement').mockResolvedValue(null);

    const result = await serviceWith({
      PATH: `${binDir}:${process.env.PATH ?? ''}`, HOME: dataDir, CLAUDE_CONFIG_DIR: configDir, TM8_HARNESS_SURFACE: 'inherit',
    }).resume(AUTH, { sessionId: SESSION_ID });

    expect(command).toContain("--resume 'pre-minted-claude-uuid'");
    expect(command).not.toMatch(/--no-chrome|skillOverrides|enabledPlugins/);
    expect(command).toContain(`--strict-mcp-config --mcp-config '{"mcpServers":{}}'`);
    expect(result.manifest.launch.harness).toEqual({ surface: 'inherit', surfaceSource: 'env' });
  });

  // --- the trouble is the host's, and says nothing about this agent ---------

  describe('with a session host', () => {
    const LOST = 'The program that holds the agents of tm8 ended, and this one with it.', LATE = 'It did not answer. Try again in a minute.';
    const ended = (host: Partial<NonNullable<PtyExitInfo['host']>>): PtyExitInfo =>
      ({ exitCode: null, signal: null, host: { at: '2026-12-24T02:00:00.000Z', outOfMemory: null, lost: false, ...host } });

    /** A resume whose terminal ends like this before it is through. `wasLive`: the end of the host has ended the row, too. */
    async function resumeInto(exit: PtyExitInfo, wasLive: boolean) {
      const binDir = join(dataDir, 'bin'), endWithHost = vi.fn().mockResolvedValue(wasLive);
      await mkdir(binDir, { recursive: true });
      await writeFile(join(binDir, 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
      const service = new SpawnService({
        graph, pty, baseUrl: 'http://127.0.0.1:4614', dataDir, nodeId: NODE_ID,
        hosts: { away: () => null, mayNotStart: () => null, whenBack: () => Promise.resolve(), endWithHost },
        env: { PATH: `${binDir}:${process.env.PATH ?? ''}`, HOME: dataDir },
      });
      vi.spyOn(pty, 'beginPromptHandoff').mockImplementation(() => {});
      vi.spyOn(pty, 'spawnIfAbsent').mockReturnValue({ reused: false });
      // As PtyHostService does it: whoever waits for the start hears of the end, and the record in the same breath.
      let recorded: Promise<void> | undefined;
      vi.spyOn(pty, 'waitForBootSettlement').mockImplementation(async () => { recorded = service.handlePtyExit(SESSION_ID, 'failed', exit); return exit; });
      const error: unknown = await service.resume(AUTH, { sessionId: SESSION_ID }).then(() => null, (e: unknown) => e);
      await recorded;
      const written = graph.transitions.filter(({ status }) => status === 'failed').map(({ endedReason, exitedAt }) => ({ endedReason, exitedAt }));
      return { error, written, endWithHost };
    }

    it('says that it may pass when the host ends under it, and the row ends once', async () => {
      // On the list of who comes back: nothing may write over that.
      const { error, written, endWithHost } = await resumeInto(ended({ lost: true }), true);
      expect(error).toMatchObject({ message: LOST, detail: { sessionId: SESSION_ID, reason: 'host_away' } });
      expect(endWithHost.mock.calls).toEqual([[SESSION_ID, '2026-12-24T02:00:00.000Z']]);
      expect(written).toEqual([]);
    });

    it('ends the row itself when the host ended before it said running', async () => {
      const { error, written } = await resumeInto(ended({ lost: true }), false);
      expect(error).toMatchObject({ detail: { reason: 'host_away' } });
      // Without the time of the host's end: the row began after it.
      expect(written).toEqual([{ endedReason: LOST, exitedAt: undefined }]);
    });

    it.each(['away', 'draining', 'full', 'limits'])('says that it may pass when the host does not take it (%s), and keeps its words', async (code) => {
      const { error, written, endWithHost } = await resumeInto(ended({ problem: { code, message: LATE } }), false);
      expect(error).toMatchObject({ message: LATE, detail: { reason: 'host_away' } });
      expect(endWithHost).not.toHaveBeenCalled();
      expect(written.map(({ endedReason }) => endedReason).sort()).toEqual([`${RESUME_FAILED_PREFIX}${LATE}`, LATE]);
    });

    it('takes a start that the host could not do for its own trouble', async () => {
      const { error } = await resumeInto(ended({ problem: { code: 'ENOENT', message: 'spawn nowhere ENOENT' } }), false);
      expect(error).toMatchObject({ message: 'spawn nowhere ENOENT', detail: { sessionId: SESSION_ID } });
      expect(error).not.toHaveProperty('detail.reason');
    });
  });

  // --- defect D: a write-once collision is fatal, not silent ----------------

  describe('codex native-id capture', () => {
    let home: string;

    beforeEach(async () => {
      home = await mkdtemp(join(tmpdir(), 'tm8-resume-home-'));
      graph.resumeInfo = { ...RESUME_INFO, agentTool: 'codex', nativeSessionId: null };
    });

    afterEach(async () => {
      await rm(home, { recursive: true, force: true });
    });

    async function writeOwningRollout(configDir = join(home, '.codex')): Promise<void> {
      const day = join(configDir, 'sessions', '2026', '07', '31');
      await mkdir(day, { recursive: true });
      await writeFile(
        join(day, 'own.jsonl'),
        [
          meta('rollout-scanned', projectDir, '2026-07-31T09:00:00Z'),
          userTurn(`task…\n${marker(SESSION_ID)}`),
        ].join('\n'),
      );
    }

    it('refuses when the scanned id contradicts one already recorded', async () => {
      await writeOwningRollout();
      // Write-once refuses: the row already names a DIFFERENT conversation.
      graph.nativeIdWriteAccepted = false;
      graph.resumeReplayed = true; // would otherwise proceed toward a PTY

      const error = await expectRefusal(
        serviceWith({ HOME: home }).resume(AUTH, { sessionId: SESSION_ID }),
        'conflict',
      );
      expect(error.message).toContain('already has a different native session id');
      // The whole point: it stopped, rather than resuming an ambiguous
      // conversation on an id the graph does not agree is ours.
      expect(graph.resumes).toHaveLength(0);
    });

    it('records a newly scanned id and proceeds when write-once accepts it', async () => {
      await writeOwningRollout();
      graph.resumeReplayed = true;

      const result = await serviceWith({ HOME: home }).resume(AUTH, {
        sessionId: SESSION_ID,
        clientMutationId: 'cmid-codex',
      });

      expect(graph.nativeIds).toEqual([
        { sessionId: SESSION_ID, nativeSessionId: 'rollout-scanned' },
      ]);
      expect(result.reused).toBe(true);
      expect(graph.resumes[0]?.nodeId).toBe(NODE_ID);
    });

    it('resolves the rollout from the CODEX_HOME recorded for the original run', async () => {
      const originalConfigDir = join(home, 'credentials', 'id_member', 'openai');
      graph.resumeInfo = {
        ...graph.resumeInfo!,
        agentConfigDir: originalConfigDir,
      };
      await writeOwningRollout(originalConfigDir);
      graph.resumeReplayed = true;

      await serviceWith({ HOME: home }).resume(AUTH, { sessionId: SESSION_ID });
      expect(graph.nativeIds).toEqual([
        { sessionId: SESSION_ID, nativeSessionId: 'rollout-scanned' },
      ]);
    });

    // The fdb2e3fbd regression: every Codex child runs with CODEX_HOME set to
    // its own isolated home, so the rollout is THERE — while rows recorded
    // since then still name the operator's source home.
    it('resolves the rollout from the session\'s isolated CODEX_HOME when the row names the source home', async () => {
      graph.resumeInfo = { ...graph.resumeInfo!, agentConfigDir: join(home, '.codex') };
      await mkdir(join(home, '.codex', 'sessions'), { recursive: true });
      await writeOwningRollout(join(dataDir, 'manifests', 'mcp-homes', SESSION_ID, 'codex'));
      graph.resumeReplayed = true;

      const result = await serviceWith({ HOME: home }).resume(AUTH, { sessionId: SESSION_ID });
      expect(graph.nativeIds).toEqual([
        { sessionId: SESSION_ID, nativeSessionId: 'rollout-scanned' },
      ]);
      expect(result.reused).toBe(true);
    });

    it('resolves the rollout when the row records the isolated CODEX_HOME itself', async () => {
      const isolated = join(dataDir, 'manifests', 'mcp-homes', SESSION_ID, 'codex');
      graph.resumeInfo = { ...graph.resumeInfo!, agentConfigDir: isolated };
      await writeOwningRollout(isolated);
      graph.resumeReplayed = true;

      await serviceWith({ HOME: home }).resume(AUTH, { sessionId: SESSION_ID });
      expect(graph.nativeIds).toEqual([
        { sessionId: SESSION_ID, nativeSessionId: 'rollout-scanned' },
      ]);
    });

    it('still refuses a rollout in the isolated home that does not prove ownership', async () => {
      // Looking in one more directory must not weaken the proof: a rollout
      // there with no marker for THIS session is not this session's.
      const day = join(dataDir, 'manifests', 'mcp-homes', SESSION_ID, 'codex', 'sessions', '2026', '07', '31');
      await mkdir(day, { recursive: true });
      await writeFile(
        join(day, 'stranger.jsonl'),
        [meta('rollout-stranger', projectDir, '2026-07-31T09:00:00Z'), userTurn('no marker here')].join('\n'),
      );
      const error = await expectRefusal(
        serviceWith({ HOME: home }).resume(AUTH, { sessionId: SESSION_ID }),
        'conflict',
      );
      expect(error.message).toContain('refusing to resume a different or fresh conversation');
      expect(graph.nativeIds).toHaveLength(0);
    });

    it('resolves the rollout from the isolated CODEX_HOME the spawn moved the child into', async () => {
      // The spawn records agentConfigDir BEFORE isolateCodexMcpHome repoints
      // CODEX_HOME at the session-owned home, so the row names a directory the
      // child never wrote to. Run the real isolation, exactly as spawn does.
      const recordedConfigDir = join(home, '.codex');
      await mkdir(recordedConfigDir, { recursive: true });
      graph.resumeInfo = { ...graph.resumeInfo!, agentConfigDir: recordedConfigDir };
      const env: Record<string, string> = { HOME: home, CODEX_HOME: recordedConfigDir };
      await isolateCodexMcpHome(sessionManifestPath(dataDir, SESSION_ID), env);
      expect(env.CODEX_HOME).not.toBe(recordedConfigDir);
      await writeOwningRollout(env.CODEX_HOME);
      graph.resumeReplayed = true;

      await serviceWith({ HOME: home }).resume(AUTH, { sessionId: SESSION_ID });
      expect(graph.nativeIds).toEqual([
        { sessionId: SESSION_ID, nativeSessionId: 'rollout-scanned' },
      ]);
    });

    it('refuses when no rollout can be proven to belong to this session', async () => {
      // An empty ~/.codex/sessions: fail closed, never `--last`.
      await mkdir(join(home, '.codex', 'sessions'), { recursive: true });
      const error = await expectRefusal(
        serviceWith({ HOME: home }).resume(AUTH, { sessionId: SESSION_ID }),
        'conflict',
      );
      expect(error.message).toContain('refusing to resume a different or fresh conversation');
      expect(graph.nativeIds).toHaveLength(0);
      expect(graph.resumes).toHaveLength(0);
    });
  });
});
