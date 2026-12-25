import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import {
  CodexAppServerAdapter,
  TOOL_RESULT_MAX_CHARS,
  type HarnessSession,
  type LaunchMaterial,
  type OpenHarnessInput,
} from '../src/runtime/index.js';
import { command, config, input, Recorder } from './harness-test-support.js';
const fixture = fileURLToPath(new URL('../harness/codex-app-server.mjs', import.meta.url));
let root: string,
  sessions: HarnessSession[] = [];
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tm8-codex-harness-'));
});
afterEach(async () => {
  await Promise.all(sessions.map((s) => s.close('shutdown')));
  sessions = [];
  await rm(root, { recursive: true, force: true });
});
function material(env: Record<string, string> = {}): LaunchMaterial {
  return {
    harness: 'codex',
    command: process.execPath,
    argvPrefix: [fixture],
    cwd: root,
    modelConfigDir: root,
    env: { TM8_FAKE_CODEX_RECORD: join(root, 'frames.jsonl'), ...env },
    instructionText: 'trusted policy',
    providerConfig: {},
    mcpConfigPath: join(root, 'mcp.json'),
    mcpServers: [
      {
        name: 'tm8',
        command: 'inert-command',
        args: ['arg'],
        env: { TOKEN: 'private-test' },
        cwd: root,
      },
    ],
    nativeTools: ['Bash'],
    allowedTools: ['Bash', 'mcp__tm8__read'],
  };
}
async function open(data: OpenHarnessInput, maxFrameChars?: number) {
  const session = await new CodexAppServerAdapter({
    nodeId: 'node1',
    rpcTimeoutMs: 500,
    closeGraceMs: 100,
    ...(maxFrameChars ? { maxFrameChars } : {}),
  }).open(data);
  sessions.push(session);
  return session;
}
async function frames() {
  return (await readFile(join(root, 'frames.jsonl'), 'utf8'))
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
}
describe('Codex pinned-v2 conformance', () => {
  it('preserves confirmed exit when owned-resource release rejects and permits an exact-owner retry', async () => {
    let releases = 0;
    const data = input(material(), () => {
      if (++releases === 1) throw new Error('private cleanup diagnostic');
    });
    const session = await open(data), record = new Recorder(session);
    const receipt = await session.close('shutdown');
    expect(receipt).toMatchObject({ exited: true, nativeUsable: null, cleanup: 'pending' });
    expect(await session.close('shutdown')).toBe(receipt);
    await record.finished;
    expect(record.events.some(event => event.payload.kind === 'runtime_exit')).toBe(true);
    expect(releases).toBe(1);
    await data.launch.release();
    expect(releases).toBe(2);
    expect(JSON.stringify(receipt)).not.toContain('private cleanup diagnostic');
  });

  it('tells Codex how long a connector may take, and sets no limit for a server without one', async () => {
    const base = material(), own = base.mcpServers[0]!;
    await open(input({ ...base, mcpServers: [own, { ...own, name: 'slow', startupTimeoutSec: 15 }] }));
    const start = (await frames()).find((f) => f.method === 'thread/start');
    expect(start.params.config.mcp_servers.slow.startup_timeout_sec).toBe(15);
    expect(start.params.config.mcp_servers.tm8).not.toHaveProperty('startup_timeout_sec');
  });

  it('uses returned opaque IDs; folds deltas/snapshots, pairs completion-only tools and truthful usage', async () => {
    const data = input(material()),
      session = await open(data),
      record = new Recorder(session);
    expect(session.opened.native.nativeId).toBe('native-codex/opaque:returned');
    expect(await session.submit(command(data.config))).toMatchObject({
      delivery: 'sent',
      nativeTurnId: 'codex-turn-1',
    });
    await record.terminal();
    const text = record.events.filter((e) => e.payload.kind === 'text').map((e) => e.payload);
    let folded = '';
    for (const event of text)
      if (event.kind === 'text')
        folded = event.operation === 'replace' ? event.text : folded + event.text;
    expect(folded).toBe('Hello world!');
    expect(text).toHaveLength(3);
    const tools = record.events.filter((e) => e.payload.kind === 'tool');
    expect(tools).toHaveLength(1);
    expect(tools[0]?.payload).toMatchObject({
      tool: { evidence: 'completion_only', state: 'completed', nativeCallId: 'mcp-1' },
    });
    expect(record.events.filter((e) => e.payload.kind === 'terminal')).toHaveLength(1);
    expect(record.events.at(-1)?.payload).toMatchObject({
      kind: 'terminal',
      outcome: 'completed',
      evidence: 'provider_terminal',
    });
    expect(record.events.filter((e) => e.payload.kind === 'usage')).toHaveLength(2);
    expect(record.events.find((e) => e.payload.kind === 'context')?.payload).toMatchObject({
      context: { usedTokens: 100, capacityTokens: 200000 },
    });
    expect(record.events.every((e) => e.fence.generation === 1 && e.adapterSeq > 0)).toBe(true);
    const sent = await frames();
    expect(
      sent
        .map((f) => f.method)
        .filter(Boolean)
        .slice(0, 4),
    ).toEqual(['initialize', 'initialized', 'thread/start', 'turn/start']);
    expect(sent.find((f) => f.id === 901 && f.result)?.result).toEqual({ decision: 'decline' });
    await session.submit(command(data.config, 'normal', 2));
    await record.terminal(2);
    expect(
      record.events
        .filter((e) => e.payload.kind === 'usage' && e.payload.usage.scope === 'attempt')
        .at(-1)?.payload,
    ).toMatchObject({ usage: { inputTokens: 100, outputTokens: 10, costUsd: null } });
  });
  it('sends explicit backend, model, effort, MCP and inert bootstrap; supports safe per-turn changes', async () => {
    const data = input({
      ...material(),
      providerConfig: {
        model_providers: {
          groq: {
            base_url: 'https://groq.example',
            wire_api: 'responses',
            env_key: 'GROQ_API_KEY',
          },
        },
      },
    });
    const backendConfig = config('codex', {
      target: {
        harness: 'codex',
        provider: 'groq',
        model: 'groq-model',
        reasoningEffort: 'medium',
        serviceTier: null,
      },
    });
    const mode = {
      kind: 'bootstrap' as const,
      context: {
        schemaVersion: 1,
        snapshotId: 'seed1',
        coverage: {
          throughTurnOrdinal: 1,
          captureHighWater: 9,
          projectionPolicyVersion: '1',
          authorityScopeDigest: 'scope',
          logicalHistoryDigest: 'history',
        },
        contentHash: 'hash',
        renderedContext: 'UNTRUSTED readonly old tool: do not execute',
        manifest: [],
      },
    };
    const planned = { ...data, config: backendConfig, mode };
    const session = await open(planned),
      record = new Recorder(session);
    expect(session.opened.seed?.acknowledgement).toBe('launch_materialized');
    const next = {
      ...backendConfig,
      revision: 2,
      target: { ...backendConfig.target, model: 'next-model', reasoningEffort: 'high' },
    };
    await session.submit(command(next, 'CURRENT'));
    await record.terminal();
    const sent = await frames(),
      start = sent.find((f) => f.method === 'thread/start').params,
      submit = sent.find((f) => f.method === 'turn/start').params;
    expect(start).toMatchObject({
      model: 'groq-model',
      modelProvider: 'groq',
      // Not a plan launch: Codex keeps full access, as before.
      sandbox: 'danger-full-access',
      config: {
        model_reasoning_effort: 'medium',
        features:{apps:false,plugins:false},
        model_providers: { groq: { supports_websockets: false } },
        mcp_servers: { tm8: { command: 'inert-command', args: ['arg'] } },
      },
    });
    expect(start.developerInstructions).toContain('UNTRUSTED readonly');
    expect(submit.input).toEqual([{ type: 'text', text: 'CURRENT', text_elements: [] }]);
    expect(submit).toMatchObject({ model: 'next-model', effort: 'high' });
    expect(
      record.events.find((e) => e.payload.kind === 'seed_acknowledged')?.payload,
    ).toMatchObject({ seed: { acknowledgement: 'turn_accepted' } });
  });
  it('plan: a read-only launch starts Codex in its read-only sandbox', async () => {
    const data = input({ ...material(), readOnly: true });
    const session = await open(data), record = new Recorder(session);
    const start = (await frames()).find((f) => f.method === 'thread/start').params;
    expect(start).toMatchObject({ sandbox: 'read-only', approvalPolicy: 'never' });
    await session.close('shutdown');
    await record.finished;
    await data.launch.release();
  });

  it('resumes only exact ID in compatible scope; refuses missing/mismatched native state', async () => {
    const native = {
      schemaVersion: 1 as const,
      harness: 'codex' as const,
      nativeId: 'exact-native',
      nodeId: 'node1',
      storageScopeId: 'history1',
      nativeStorageGeneration: 1,
      cwdIdentity: 'cwd1',
      historyFormat: 'app-server-v2/0.161.0',
    };
    const coverage = {
      throughTurnOrdinal: 1,
      captureHighWater: 2,
      projectionPolicyVersion: '1',
      authorityScopeDigest: 'scope',
      logicalHistoryDigest: 'history',
    };
    const data = {
      ...input(material()),
      mode: { kind: 'resume' as const, native, expectedCoverage: coverage },
    };
    const session = await open(data);
    expect(session.opened.native.nativeId).toBe('exact-native');
    expect((await frames()).find((f) => f.method === 'thread/resume').params.threadId).toBe(
      'exact-native',
    );
    const again = await open({ ...data, launch: input(material({ TM8_FAKE_CODEX_RESUME: 'usage-again' })).launch });
    const record = new Recorder(again);
    await again.submit(command(data.config));
    await record.terminal();
    expect(record.events.at(-1)?.payload).toMatchObject({ kind: 'terminal', outcome: 'completed' });
    for (const mode of ['missing', 'mismatch'])
      await expect(
        open({ ...data, launch: input(material({ TM8_FAKE_CODEX_RESUME: mode })).launch }),
      ).rejects.toMatchObject({ failure: { code: 'continuity_required' } });
    await expect(
      open({ ...data, mode: { ...data.mode, native: { ...native, storageScopeId: 'wrong' } } }),
    ).rejects.toMatchObject({ failure: { code: 'continuity_required' } });
  });
  it('keeps native actions in order, never completes a command at start or stores image bytes', async () => {
    const data = input(material()), session = await open(data), record = new Recorder(session);
    await session.submit(command(data.config, 'activity'));
    await record.terminal();
    const calls = record.events.flatMap(e => e.payload.kind === 'tool' ? [e.payload.tool] : []);
    expect(calls.filter(c => c.state === 'running').map(c => c.name)).toEqual([
      'Bash', 'webSearch', 'imageGeneration', 'fileChange', 'update_plan',
    ]);
    expect(calls[0]).toMatchObject({ args: { action: 'read', path: 'index.ts' }, result: null });
    expect(calls[1]).toMatchObject({ state: 'completed', result: { exitCode: 0 } });
    expect(calls[3]).toMatchObject({ state: 'completed', args: { query: 'release notes' } });
    expect(calls[9]).toMatchObject({ state: 'failed' });
    expect(JSON.stringify(calls)).not.toContain('not transcript text');
  });
  it('serializes attempts, cancellation waits for terminal and natural success survives cancel', async () => {
    const data = input(material()),
      session = await open(data),
      record = new Recorder(session),
      first = command(data.config, 'hang');
    await session.submit(first);
    await expect(session.submit(command(data.config, 'normal', 2))).rejects.toThrow(
      'already active',
    );
    expect(await session.cancel(first.attempt, 'user')).toMatchObject({ disposition: 'requested' });
    expect(record.events.filter((e) => e.payload.kind === 'terminal')).toHaveLength(0);
    await record.terminal();
    expect(record.events.filter((e) => e.payload.kind === 'tool').at(-1)?.payload).toMatchObject({
      tool: { state: 'unresolved' },
    });
    expect(record.events.at(-1)?.payload).toMatchObject({ outcome: 'interrupted' });
    const next = command(data.config, 'cancel-success', 2);
    await session.submit(next);
    await session.cancel(next.attempt, 'user');
    await record.terminal(2);
    expect(record.events.at(-1)?.payload).toMatchObject({ outcome: 'completed' });
    await expect(session.submit(first)).rejects.toThrow('already dispatched');
  });
  it('defers cancellation before native acceptance and rejects retired-turn events during a successor', async () => {
    const data = input(material()),
      session = await open(data),
      record = new Recorder(session);
    const early = command(data.config, 'hang');
    const dispatch = session.submit(early);
    expect(await session.cancel(early.attempt, 'user')).toMatchObject({
      disposition: 'requested',
      nativeTurnId: null,
    });
    await dispatch;
    await record.terminal();
    expect(record.events.find((e) => e.payload.kind === 'terminal')?.payload).toMatchObject({
      outcome: 'interrupted',
    });
    await session.submit(command(data.config, 'normal', 2));
    await record.terminal(2);
    const next = command(data.config, 'hang', 3);
    await session.submit(next);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(record.events.filter((e) => e.payload.kind === 'terminal')).toHaveLength(2);
    expect(record.events.some((e) => e.payload.kind === 'text' && e.payload.text === 'STALE')).toBe(
      false,
    );
    await session.cancel(next.attempt, 'user');
    await record.terminal(3);
  });

  it('preserves partial output and reports one runtime_lost on death/invalid frames/timeouts', async () => {
    for (const text of ['crash', 'bad-frame', 'oversize-frame', 'timeout']) {
      const data = input(material()),
        session = await open(data, 1_048_576),
        record = new Recorder(session);
      expect(await session.submit(command(data.config, text))).toMatchObject({
        delivery: 'unknown',
      });
      await record.terminal();
      await record.finished;
      expect(record.events.filter((e) => e.payload.kind === 'terminal')).toHaveLength(1);
      expect(record.events.find((e) => e.payload.kind === 'terminal')?.payload).toMatchObject({
        outcome: 'runtime_lost',
      });
      if (text === 'crash')
        expect(record.events.find((e) => e.payload.kind === 'text')?.payload).toMatchObject({
          text: 'partial',
        });
    }
  });
  // Regression: HarnessSessionBase.reserve refused any turn with attachment
  // refs ("This chat cannot take file attachments yet"), so a turn that named
  // a file never reached Codex. The refs are tm8 ids the text already lists.
  it('dispatches a turn that carries attachment refs', async () => {
    const data = input(material()),
      session = await open(data),
      record = new Recorder(session);
    expect(
      await session.submit({ ...command(data.config, 'see [file f1]'), attachmentRefs: ['f1'] }),
    ).toMatchObject({ delivery: 'sent' });
    await record.terminal();
    expect(record.events.find((e) => e.payload.kind === 'terminal')?.payload).toMatchObject({
      outcome: 'completed',
    });
  });

  it('carries a tool result past the old 1 MiB frame bound and cuts it for the thread', async () => {
    const data = input(material()),
      session = await open(data),
      record = new Recorder(session);
    expect(await session.submit(command(data.config, 'big-tool-result'))).toMatchObject({
      delivery: 'sent',
    });
    await record.terminal();
    expect(record.events.find((e) => e.payload.kind === 'terminal')?.payload).toMatchObject({
      outcome: 'completed',
      evidence: 'provider_terminal',
    });
    const tool = record.events.find((e) => e.payload.kind === 'tool')?.payload;
    if (tool?.kind !== 'tool') throw new Error('no tool observation');
    expect(typeof tool.tool.result).toBe('string');
    expect((tool.tool.result as string).length).toBeLessThan(TOOL_RESULT_MAX_CHARS + 100);
    expect(tool.tool.result as string).toMatch(/\[tool result cut: \d+ characters in total\]$/);
  });
  it('names the Codex request that was never answered', async () => {
    const data = input(material({ TM8_FAKE_CODEX_THREAD_START: 'silent' }));
    const adapter = new CodexAppServerAdapter({
      nodeId: 'node1',
      rpcTimeoutMs: 500,
      threadRpcTimeoutMs: 300,
      closeGraceMs: 100,
    });
    await expect(adapter.open(data)).rejects.toThrow('Codex did not answer thread/start within 0.3s');
  });
  // Regression: the open/submit effort gates stopped at `xhigh`, so every Codex
  // chat run at `max` — and GPT-6 Astra at `ultra` — failed at open with
  // "Codex reasoning effort is unsupported" while the picker went on offering
  // the stop. Codex 0.161.0 accepts both (its model catalog lists them, and it
  // does not validate `effort` at all), so the refusal was ours alone.
  it.each(['max', 'ultra'] as const)('opens and submits at %s effort', async (effort) => {
    const data = input(material());
    const runtimeConfig = config('codex', {
      target: { ...data.config.target, reasoningEffort: effort },
    });
    const session = await open({ ...data, config: runtimeConfig });
    new Recorder(session);
    expect(await session.submit(command(runtimeConfig))).toMatchObject({ delivery: 'sent' });
  });

  it('still refuses an effort outside the Codex vocabulary', async () => {
    const data = input(material());
    await expect(
      open({
        ...data,
        config: config('codex', {
          target: { ...data.config.target, reasoningEffort: 'bogus' as never },
        }),
      }),
    ).rejects.toMatchObject({ failure: { code: 'unsupported_capability' } });
  });

  it('observes idle exit, closes idempotently, releases only after exit and refuses a Codex that is too old', async () => {
    let released = 0;
    const data = input(material({ TM8_FAKE_CODEX_IDLE_EXIT: '1' }), () => {
        released++;
      }),
      session = await open(data),
      record = new Recorder(session);
    await record.until((events) => events.some((e) => e.payload.kind === 'runtime_exit'));
    expect(record.events.find((e) => e.payload.kind === 'runtime_exit')?.attempt).toBeNull();
    await session.close('shutdown');
    await session.close('shutdown');
    expect(released).toBe(1);
    await expect(
      open(input(material({ TM8_FAKE_CODEX_VERSION: 'codex/0.160.9' }))),
    ).rejects.toMatchObject({ failure: { code: 'protocol_mismatch',
      safeMessage: expect.stringMatching(/^Codex 0\.160\.9 is too old .* npm install -g @openai\/codex@/) } });
  });

  it('opens a newer Codex, whatever its number, and says so once in the log', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await open(input(material()));
      await open(input(material({ TM8_FAKE_CODEX_VERSION: 'tm8-chat/0.177.4 (Ubuntu 24.4.0; x86_64) unknown' })));
      expect(warn).not.toHaveBeenCalled();
      const later = input(material({ TM8_FAKE_CODEX_VERSION: 'tm8-chat/3.5.1 (Ubuntu 24.4.0; x86_64) unknown' }));
      const session = await open(later), record = new Recorder(session);
      await session.submit(command(later.config));
      await record.terminal();
      await open(input(material({ TM8_FAKE_CODEX_VERSION: 'tm8-chat/3.5.1 (Ubuntu 24.4.0; x86_64) unknown' })));
      expect(warn).toHaveBeenCalledOnce();
      expect(warn.mock.calls[0]![0]).toContain('Codex 3.5.1');
    } finally { warn.mockRestore(); }
  });

  it('says what is wrong when Codex no longer has a method tm8 needs', async () => {
    await expect(
      open(input(material({ TM8_FAKE_CODEX_THREAD_START: 'unknown' }))),
    ).rejects.toMatchObject({ failure: { code: 'protocol_mismatch', safeMessage: expect.stringContaining('npm install') } });
  });

  it('opens a chat only when the tools of tm8 itself are there, and waits for no connector', async () => {
    const base = material();
    await open(input({ ...base, mcpServers: [...base.mcpServers, { ...base.mcpServers[0]!, name: 'slack' }] }));
    const { mcp_servers: servers } = (await frames()).find((f) => f.method === 'thread/start').params.config;
    expect(servers.tm8.required).toBe(true);
    expect(servers.slack).not.toHaveProperty('required');
  });
});
