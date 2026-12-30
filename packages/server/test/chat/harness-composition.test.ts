import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ANTIGRAVITY_TOKEN_FILE, DIRECT_API_KEY_ENV, HarnessRegistry, type GenerationFence, type HarnessAdapter, type HarnessCapabilities,
  type SpaceCredentialPort,
} from '@tm8/execution';
import { createChatPreparedLaunchResolver, directApiEnv, type ChatPreparedLaunchInput } from '../../src/chat/harness-composition.js';
import { describeError } from '../../src/chat/fenced-turn.js';
import type { Db } from '../../src/db/types.js';
import type { ResolvedAuthSession } from '../../src/identity/pg-auth.js';
import { composeChatBootstrap, composeChatHarnessFoundation } from '../../src/chat/compose.js';

const CHAT = '019f0000-0000-7000-8000-000000000401';
const SPACE = '019f0000-0000-7000-8000-000000000402';
const CONNECTOR = '019f0000-0000-7000-8000-000000000403';
const CREDENTIAL = '019f0000-0000-7000-8000-000000000404';
const KEY = 'sentinel-selected-model-secret';
const SECRET_ERROR = 'sentinel-private-provider-diagnostic';
const input: ChatPreparedLaunchInput = {
  chatId: CHAT, requesterIdentityId: 'human-a', requesterAuthKind: 'browser', requesterAuthSessionId: 'human-session',
  teammateId: 'teammate-a', spaceId: SPACE, model: 'gpt-6.1-sol', provider: 'openai',
  agentTool: 'codex', chatMode: 'ask', cwd: '/tmp/chat', mode: 'new',
};
const owner = { chatId: CHAT, generation: 1, ownerLeaseId: 'lease-a', claimFence: 'claim-secret' };
const fence: GenerationFence = { chatId: CHAT, bindingId: 'binding-a', generation: 1, leaseEpoch: 2, configRevision: 3 };
const caps: HarnessCapabilities = {
  schemaVersion: 1, harness: 'codex', binaryVersion: 'test', protocolRevision: 'test',
  nativeResume: 'supported', portableBootstrap: 'supported', cancelActiveTurn: 'supported', nativeTurnIds: 'supported',
  usage: 'supported', contextReading: 'supported', interactiveRequests: 'unsupported', textInputs: 'supported',
  imageInputs: 'unknown', fileInputs: 'unsupported', builtInToolRestriction: 'unknown',
  configuration: { model: 'per_turn', reasoningEffort: 'per_turn', serviceTier: 'per_turn', instructions: 'restart', tools: 'restart', credential: 'restart' },
};
const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

async function rig() {
  const dataDir = await mkdtemp(join(tmpdir(), 'tm8-chat-compose-'));
  dirs.push(dataDir);
  const sessions = new Map<string, ResolvedAuthSession>();
  const state = { revoked: false, denied: false, connectorCredential: CREDENTIAL, failRevoke: false, toolsOff: [] as string[] };
  const rpc = vi.fn(async (_claims, name: string, args: unknown[]) => {
    if (name === 'issue_agent_runtime_session') {
      for (const id of sessions.keys()) sessions.delete(id);
      const issuedFence = JSON.parse(args[5] as string) as GenerationFence;
      const id = randomUUID();
      const session = {
        sessionId: id, identityId: _claims.identityId, kind: 'agent_runtime', runtimeChatId: CHAT,
        spaceId: SPACE, runtimeEpoch: issuedFence.leaseEpoch, runtimeNativeGeneration: issuedFence.generation,
      } as ResolvedAuthSession;
      sessions.set(id, session);
      return { id, runtime_member_id: 'runtime-member', runtime_chat_id: CHAT, expires_at: new Date(Date.now() + 60000).toISOString() };
    }
    if (name === 'resolve_auth_session') return state.revoked ? null : [...sessions.values()].at(-1) ?? null;
    if (name === 'revoke_agent_runtime_session') {
      if (state.failRevoke) throw new Error(SECRET_ERROR);
      const session = sessions.get(args[3] as string);
      if (session?.runtimeEpoch === args[1] && session.runtimeNativeGeneration === args[2]) sessions.delete(session.sessionId);
      return null;
    }
    throw new Error(`Unexpected RPC ${name}`);
  });
  const query = vi.fn(async () => [{ capabilities: { launch: { toolsOff: state.toolsOff } } }]);
  const db = { rpc, query } as unknown as Db;
  const bind = vi.fn(async () => [{ serverId: CONNECTOR, credentialId: CREDENTIAL }]);
  const authorize = vi.fn(async () => ({
    sessionId: CHAT, spaceId: SPACE, identityId: input.requesterIdentityId, serverId: CONNECTOR,
    credentialId: state.connectorCredential, launcherIdentityId: input.requesterIdentityId, launcherAuthKind: 'browser',
  }));
  const adapters: HarnessAdapter[] = (['claude', 'codex', 'api'] as const).map(kind => ({
    kind, capabilities: async () => ({ ...caps, harness: kind }),
    open: async () => { throw new Error('not opened in composition'); },
  }));
  const registry = new HarnessRegistry(adapters);
  const space = {
    readPolicies: async () => state.denied ? { space: { openai: [] }, node: {} } : { space: {}, node: {} },
    myDefaultId: async () => null,
    read: async () => ({ ok: false, reason: 'no_default' }),
  } as unknown as SpaceCredentialPort;
  const options = { db, dataDir, registry, baseUrl: 'http://127.0.0.1:7778', mcpCliPath: '/server/mcp.js',
    mcpBindings: { bind, authorize }, memberCredentials: { resolve: async () => null }, spaceCredentials: space,
    parentEnv: { OPENAI_API_KEY: KEY, ANTHROPIC_API_KEY: 'sentinel-wrong-vendor', DATABASE_URL: SECRET_ERROR },
  };
  return { options, dataDir, rpc, bind, authorize, sessions, state, resolve: createChatPreparedLaunchResolver(options) };
}

describe('private generation launch composition', () => {
  it('prepares Codex from exact bridge descriptors, with isolated auth and no ambient secrets', async () => {
    const { resolve, rpc, bind } = await rig();
    const prepared = await resolve(input, owner, fence);
    expect(prepared.launchFingerprint).toBeNull();
    expect(prepared.credentialRevision).toBeNull();
    expect(JSON.stringify(prepared)).not.toContain(KEY);
    expect(JSON.stringify(prepared)).not.toContain('tm8s_');
    const material = await prepared.launch.materialize();
    expect(material.harness).toBe('codex');
    expect(material.env.OPENAI_API_KEY).toBe(KEY);
    expect(material.env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(material.env.DATABASE_URL).toBeUndefined();
    expect(material.env.TM8_AGENT_RUNTIME_TOKEN).toBeUndefined();
    expect(material.mcpServers).toHaveLength(2);
    const connector = material.mcpServers[1]!;
    expect(connector.args).toEqual(['/server/mcp.js', '--connector', CONNECTOR]);
    expect(connector.env.TM8_AGENT_RUNTIME_TOKEN).toBe(material.mcpServers[0]!.env.TM8_AGENT_RUNTIME_TOKEN);
    expect(connector.env).not.toHaveProperty('OPENAI_API_KEY');
    expect(material.providerConfig).toMatchObject({ mcp_servers: { [connector.name]: {
      command: process.execPath, args: connector.args, env: connector.env, cwd: input.cwd,
    } } });
    expect(material.mcpServers[0]!.env.TM8_CHAT_HIDDEN_TOOLS).toBe('');
    expect((await stat(material.mcpConfigPath)).mode & 0o777).toBe(0o600);
    expect((await stat(material.modelConfigDir)).mode & 0o777).toBe(0o700);
    expect(JSON.parse(await readFile(material.mcpConfigPath, 'utf8')).mcpServers[connector.name].env)
      .toEqual(connector.env);
    expect(bind).toHaveBeenCalledOnce();
    const issue = rpc.mock.calls.find(call => call[1] === 'issue_agent_runtime_session')!;
    expect(issue[0]).toMatchObject({ authSessionId: 'human-session', authKind: 'browser' });
    expect(JSON.parse(issue[2][5] as string)).toEqual(fence);
    await prepared.launch.release();
    expect(rpc.mock.calls.find(call => call[1] === 'revoke_agent_runtime_session')![2])
      .toEqual([CHAT, fence.leaseEpoch, fence.generation, prepared.launch.runtimeGrantId]);
    await expect(stat(material.modelConfigDir)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(stat(material.mcpConfigPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('holds a teammate\u2019s tool switches in Codex, and refuses the one Codex cannot hold', async () => {
    const { resolve, state, rpc } = await rig();
    const before = await resolve(input, owner, fence);
    state.toolsOff = ['web', 'helpers'];
    const prepared = await resolve(input, owner, fence);
    const material = await prepared.launch.materialize();
    expect(material.providerConfig).toMatchObject({ web_search: 'disabled', features: { multi_agent: false, multi_agent_v2: false } });
    expect(material.mcpServers[0]!.env.TM8_CHAT_HIDDEN_TOOLS).toBe('web_fetch,web_search');
    expect(material.allowedTools).not.toContain('mcp__tm8__web_search');
    // A running chat notices: its next turn does not carry on in the old process.
    expect(prepared.toolPolicyHash).not.toBe(before.toolPolicyHash);

    state.toolsOff = ['edit'];
    rpc.mockClear();
    await expect(resolve(input, owner, fence)).rejects.toMatchObject({ code: 'invalid_input', message: expect.stringContaining('changing files') });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('preserves Claude native policy and hides only replaced tm8 tools', async () => {
    const { resolve } = await rig();
    const prepared = await resolve({ ...input, agentTool: 'claude-code', model: 'claude-opus-5', provider: 'anthropic' }, owner, fence);
    const material = await prepared.launch.materialize();
    expect(material.nativeTools).toContain('Bash');
    expect(material.allowedTools).toContain('mcp__tm8__tm8_delegate');
    expect(material.allowedTools).not.toContain('mcp__tm8__repo_read_file');
    expect(material.mcpServers[0]!.env.TM8_CHAT_HIDDEN_TOOLS).toContain('repo_read_file');
    await prepared.launch.release();
  });

  it('holds a Claude chat up for 2 seconds at most, and still waits for the tools of tm8 itself', async () => {
    const { resolve } = await rig();
    const prepared = await resolve({ ...input, agentTool: 'claude-code', model: 'claude-opus-5', provider: 'anthropic' }, owner, fence);
    const material = await prepared.launch.materialize();
    expect(material.env.CLAUDE_CODE_MCP_STARTUP_WAIT_MS).toBe('2000');
    // A tm8 server that needs 4 seconds is in time, with room for a busy node.
    expect(Number(material.env.MCP_CONNECT_TIMEOUT_MS)).toBeGreaterThanOrEqual(20_000);
    const { mcpServers } = JSON.parse(await readFile(material.mcpConfigPath, 'utf8')) as { mcpServers: Record<string, { alwaysLoad?: boolean }> };
    expect(Object.keys(mcpServers)).toHaveLength(2);
    // Only tm8's own server: a connector marked like this would hold the chat up again.
    expect(Object.entries(mcpServers).filter(([, server]) => server.alwaysLoad).map(([name]) => name)).toEqual(['tm8']);
    await prepared.launch.release();
  });

  it('gives each connector of a Codex chat a limit, and never tm8 itself', async () => {
    const { resolve } = await rig();
    const prepared = await resolve(input, owner, fence);
    const material = await prepared.launch.materialize();
    const [own, connector] = material.mcpServers;
    expect(own).toMatchObject({ name: 'tm8' });
    expect(own!.startupTimeoutSec).toBeUndefined();
    expect(connector!.startupTimeoutSec).toBe(30);
    expect(material.env.CLAUDE_CODE_MCP_STARTUP_WAIT_MS).toBeUndefined();
    await prepared.launch.release();
  });

  it('plan: a plan launch is read-only, narrows tools, and changes the tool policy hash', async () => {
    const { resolve } = await rig();
    const claude = { ...input, agentTool: 'claude-code', model: 'claude-opus-5', provider: 'anthropic' };
    const ask = await resolve(claude, owner, fence);
    const askMaterial = await ask.launch.materialize();
    const askHash = ask.toolPolicyHash;
    expect(askMaterial.readOnly).toBe(false);
    await ask.launch.release();
    const plan = await resolve({ ...claude, chatMode: 'plan' }, owner, fence);
    const material = await plan.launch.materialize();
    expect(material.readOnly).toBe(true);
    for (const absent of ['Bash', 'Edit', 'Write']) expect(material.nativeTools).not.toContain(absent);
    expect(material.allowedTools).not.toContain('mcp__tm8__tm8_delegate');
    expect(material.allowedTools).not.toContain('mcp__tm8__tm8_act');
    expect(material.allowedTools).toContain('mcp__tm8__tm8_read');
    expect(material.mcpServers[0]!.env.TM8_CHAT_MODE).toBe('plan');
    // A different hash is what makes the fenced port open a new generation on the switch.
    expect(plan.toolPolicyHash).not.toBe(askHash);
    await plan.launch.release();
    // Codex: the same flag reaches the adapter, which picks its read-only sandbox.
    const codex = await resolve({ ...input, chatMode: 'plan' }, owner, fence);
    const codexMaterial = await codex.launch.materialize();
    expect(codexMaterial.readOnly).toBe(true);
    expect(codexMaterial.allowedTools).not.toContain('mcp__tm8__repo_write');
    await codex.launch.release();
  });

  it('routes Groq through Codex and Kimi to Moonshot directly, each on only the selected account', async () => {
    const { options, dataDir, rpc } = await rig();
    const groq = createChatPreparedLaunchResolver({ ...options, memberCredentials: { resolve: async () => ({
      provider: 'groq', homeDir: dataDir, configDir: join(dataDir, 'groq'), apiKey: KEY,
    }) } });
    const prepared = await groq({ ...input, model: 'openai/gpt-oss-120b', provider: 'groq' }, owner, fence);
    const material = await prepared.launch.materialize();
    expect(material.env.OPENAI_BASE_URL).toBe('https://api.groq.com/openai/v1');
    expect(material.env.OPENAI_API_KEY).toBe(KEY);
    expect(material.providerConfig).toMatchObject({ model_providers: { groq: {
      name: 'Groq', base_url: material.env.OPENAI_BASE_URL, env_key: 'OPENAI_API_KEY',
      wire_api: 'responses', requires_openai_auth: false, supports_websockets: false,
    } } });
    expect(JSON.stringify(material.providerConfig)).not.toContain(KEY);
    expect(prepared.target.provider).toBe('groq');
    await prepared.launch.release();
    const kimi = createChatPreparedLaunchResolver({ ...options, memberCredentials: { resolve: async () => ({
      provider: 'kimi', homeDir: dataDir, configDir: join(dataDir, 'kimi'), apiKey: KEY,
    }) } });
    const next = await kimi({ ...input, model: 'kimi-k3', agentTool: 'claude-code', provider: 'moonshot' }, owner, fence);
    const kimiMaterial = await next.launch.materialize();
    // Kimi is Moonshot's own API, not Claude Code: no Anthropic routing variable reaches the runner.
    expect(next.target).toMatchObject({ harness: 'api', provider: 'moonshot', model: 'kimi-k3' });
    expect(kimiMaterial.harness).toBe('api');
    expect(kimiMaterial.env[DIRECT_API_KEY_ENV]).toBe(KEY);
    expect(Object.keys(kimiMaterial.env).filter(name => /^(ANTHROPIC|OPENAI)_/.test(name))).toEqual([]);
    expect(JSON.stringify(kimiMaterial.mcpServers)).not.toContain(KEY);
    await next.launch.release();
    rpc.mockClear();
    await expect(groq({ ...input, model: 'openai/gpt-oss-120b', credentialSelection: { source: 'node' } }, owner, fence)).rejects.toThrow();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('prepares DeepSeek in an isolated profile with the selected account and the same MCP connectors', async () => {
    const { options, dataDir } = await rig();
    const resolve = createChatPreparedLaunchResolver({
      ...options,
      registry: composeChatHarnessFoundation({ ...options, nodeId: 'node-a', registry: undefined }).harnessRegistry,
      parentEnv: { OPENAI_API_KEY: 'other-key', DEEPSEEK_API_KEY: 'node-key' },
      memberCredentials: { resolve: async () => ({
        provider: 'deepseek', homeDir: dataDir, configDir: join(dataDir, 'deepseek'), apiKey: KEY,
      }) },
    });
    const prepared = await resolve({ ...input, agentTool: 'deepseek', provider: 'deepseek',
      model: 'deepseek-v4-pro', reasoningEffort: 'high' }, owner, fence);
    const material = await prepared.launch.materialize();
    expect(prepared.target).toMatchObject({ harness: 'deepseek', model: 'deepseek-v4-pro' });
    expect(prepared.credentialBinding.source).toBe('member');
    expect(material.command).toBe('dsh');
    expect(material.env).toMatchObject({ DEEPSEEK_API_KEY: KEY, DSH_HOME: material.modelConfigDir });
    expect(material.env.OPENAI_API_KEY).toBeUndefined();
    expect(material.allowedTools).toContain('mcp__tm8__file_create');
    expect(material.mcpServers.map(s => s.name)).toContain('tm8');
    expect(JSON.stringify(material.mcpServers)).not.toContain(KEY);
    await prepared.launch.release();
  });

  it('calls xAI directly for Grok, with only the member key and no Codex settings or auth files', async () => {
    const { options, dataDir } = await rig();
    const resolve = createChatPreparedLaunchResolver({
      ...options,
      parentEnv: { OPENAI_API_KEY: 'node-openai', OPENAI_BASE_URL: 'https://node.invalid', XAI_API_KEY: 'node-xai' },
      memberCredentials: { resolve: async () => ({
        provider: 'grok', homeDir: dataDir, configDir: join(dataDir, 'grok'), apiKey: KEY,
      }) },
    });
    const prepared = await resolve({ ...input, model: 'grok-4.7', reasoningEffort: 'xhigh' }, owner, fence);
    const material = await prepared.launch.materialize();
    expect(prepared.target).toMatchObject({ harness: 'api', provider: 'grok', model: 'grok-4.7', reasoningEffort: 'xhigh' });
    expect(prepared.credentialBinding).toMatchObject({ route: { inferenceProvider: 'grok' }, source: 'member' });
    expect(material.harness).toBe('api');
    expect(material.providerConfig).toEqual({});
    // The member's key under the one neutral name; never the node's, never an OpenAI/xAI routing variable.
    expect(material.env[DIRECT_API_KEY_ENV]).toBe(KEY);
    expect(Object.keys(material.env).filter(name => /^(ANTHROPIC|OPENAI|XAI)_/.test(name))).toEqual([]);
    expect(JSON.stringify(material.mcpServers)).not.toContain(KEY);
    expect(material.allowedTools).toContain('mcp__tm8__file_create');
    await expect(stat(join(material.modelConfigDir, 'auth.json'))).rejects.toMatchObject({ code: 'ENOENT' });
    await prepared.launch.release();
  });

  it('rejects unknown required capabilities before directories, binding or minting', async () => {
    const { options, dataDir, rpc, bind } = await rig();
    const resolve = createChatPreparedLaunchResolver({ ...options, requiredCapabilities: ['imageInputs'] });
    await expect(resolve(input, owner, fence)).rejects.toThrow('imageInputs');
    expect(await readdir(dataDir)).toEqual([]);
    expect(rpc).not.toHaveBeenCalled();
    expect(bind).not.toHaveBeenCalled();
  });

  it('registers the production adapters and refuses unavailable Codex restrictions before mint', async () => {
    const { options, rpc, dataDir } = await rig();
    const foundation = composeChatHarnessFoundation({ ...options, registry: undefined, nodeId: 'node-a', requiredCapabilities: ['builtInToolRestriction'] });
    expect(foundation.harnessRegistry.get('claude').kind).toBe('claude');
    expect(foundation.harnessRegistry.get('codex').kind).toBe('codex');
    expect(foundation.harnessRegistry.get('antigravity').kind).toBe('antigravity');
    expect(foundation.harnessRegistry.get('deepseek').kind).toBe('deepseek');
    await expect(foundation.resolvePreparedLaunch(input, owner, fence)).rejects.toThrow('builtInToolRestriction');
    expect(rpc).not.toHaveBeenCalled();
    expect(await readdir(dataDir)).toEqual([]);
    expect(() => composeChatHarnessFoundation({ ...options, nodeId: ' ' })).toThrow('node identity');
  });

  it('prepares agy from the production Antigravity adapter and the turn author’s Google profile', async () => {
    const { options, dataDir, sessions } = await rig();
    const configDir = join(dataDir, 'member-credential');
    const [gemini, cli, token] = ANTIGRAVITY_TOKEN_FILE;
    const cliDir = join(configDir, gemini, cli);
    await mkdir(cliDir, { recursive: true });
    await writeFile(join(cliDir, token), JSON.stringify({ fixture: KEY }));
    const resolve = vi.fn(async () => ({ provider: 'antigravity' as const, homeDir: dataDir, configDir }));
    const foundation = composeChatHarnessFoundation({ ...options, registry: undefined, nodeId: 'node-a',
      memberCredentials: { resolve },
    });
    const target = { ...input, model: 'gemini-4-hydrogen-medium', provider: 'antigravity',
      agentTool: 'antigravity', reasoningEffort: 'high' };
    const prepared = await foundation.resolvePreparedLaunch(target, owner, fence);
    const material = await prepared.launch.materialize();
    expect(prepared.target).toMatchObject({ harness: 'antigravity', provider: 'antigravity', model: target.model, reasoningEffort: 'high' });
    expect(resolve).toHaveBeenCalledWith(expect.objectContaining({ identityId: input.requesterIdentityId }),
      { agentTool: 'antigravity', model: target.model });
    expect(material).toMatchObject({ command: 'agy', harness: 'antigravity', nativeTools: [] });
    expect(material.allowedTools).toContain('mcp__tm8__repo_read_file');
    expect(material.env.OPENAI_API_KEY).toBeUndefined();
    expect(material.env.HOME).toBe(material.modelConfigDir);
    expect(sessions.size).toBe(1);
    await prepared.launch.release();
    expect(sessions.size).toBe(0);
  });

  it('uses the human poster for model selection and grant authority without creator inheritance', async () => {
    const { options, rpc, bind, authorize, dataDir } = await rig();
    const homes = { creator: join(dataDir, 'creator'), poster: join(dataDir, 'poster') };
    for (const who of ['creator', 'poster'] as const) {
      await mkdir(homes[who]);
      await writeFile(join(homes[who], 'auth.json'), JSON.stringify({ tokens: { access_token: `secret-${who}` } }));
    }
    const member = vi.fn(async (claims: { identityId?: string }) => ({ provider: 'openai' as const,
      homeDir: dataDir, configDir: claims.identityId === 'poster' ? homes.poster : homes.creator,
    }));
    const resolve = createChatPreparedLaunchResolver({ ...options, memberCredentials: { resolve: member } });
    const posted = { ...input, requesterIdentityId: 'poster', requesterAuthSessionId: 'poster-session', credentialSelection: { source: 'member' as const } };
    const prepared = await resolve(posted, owner, fence);
    const material = await prepared.launch.materialize();
    expect(await readFile(join(material.modelConfigDir, 'auth.json'), 'utf8')).toContain('secret-poster');
    expect(await readFile(join(material.modelConfigDir, 'auth.json'), 'utf8')).not.toContain('secret-creator');
    expect(material.env.OPENAI_API_KEY).toBeUndefined();
    expect(member.mock.calls.every(call => call[0].identityId === 'poster')).toBe(true);
    expect(rpc.mock.calls.find(call => call[1] === 'issue_agent_runtime_session')![0])
      .toEqual({ identityId: 'poster', authKind: 'browser', authSessionId: 'poster-session' });
    expect(bind.mock.calls[0]![0]).toMatchObject({ identityId: 'poster', authSessionId: 'poster-session' });
    expect(authorize.mock.calls.at(-1)![0]).toMatchObject({ identityId: 'poster', authKind: 'agent_runtime' });
    await prepared.launch.release();
    expect(await readFile(join(homes.creator, 'auth.json'), 'utf8')).toContain('secret-creator');
  });

  it('refuses mismatched owner/snapshot and provider routes before any grant', async () => {
    const { resolve, rpc, dataDir } = await rig();
    await expect(resolve(input, { ...owner, chatId: 'other-chat' }, fence)).rejects.toThrow('claimed generation');
    await expect(resolve({ ...input, model: 'claude-opus-5' }, owner, fence)).rejects.toThrow('admitted combination');
    expect(rpc).not.toHaveBeenCalled();
    expect(await readdir(dataDir)).toEqual([]);
  });

  it('revalidates purely and refuses token/policy/selected-connector revocation', async () => {
    const { resolve, rpc, state, bind } = await rig();
    const prepared = await resolve(input, owner, fence);
    rpc.mockClear();
    await prepared.revalidate();
    await prepared.launch.materialize();
    expect(rpc.mock.calls.every(call => call[1] === 'resolve_auth_session')).toBe(true);
    expect(bind).toHaveBeenCalledOnce();
    state.connectorCredential = 'different-account';
    await expect(prepared.launch.materialize()).rejects.toThrow('authorization is no longer available');
    state.connectorCredential = CREDENTIAL;
    state.revoked = true;
    await expect(prepared.revalidate()).rejects.toThrow('authorization is no longer available');
    state.revoked = false;
    state.denied = true;
    await expect(prepared.revalidate()).rejects.toThrow('authorization is no longer available');
    await prepared.launch.release();
  });

  it('says how many connectors the chat waits for and which it goes without', async () => {
    const { resolve, bind } = await rig();
    bind.mockImplementationOnce((async (_claims: unknown, asked: { onLeftOut(names: string[]): void }) => {
      asked.onLeftOut(['shop']);
      return [{ serverId: CONNECTOR, credentialId: CREDENTIAL }];
    }) as never);
    const prepared = await resolve(input, owner, fence);
    expect(prepared.connectors).toEqual({ total: 1, leftOut: ['shop'] });
    await prepared.launch.release();
  });

  it('cleans the exact grant and private files after a connector binding boot race', async () => {
    const { resolve, bind, rpc, dataDir } = await rig();
    bind.mockRejectedValueOnce(new Error(SECRET_ERROR));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const failed = await resolve(input, owner, fence).catch((error: unknown) => error);
      expect(failed).toMatchObject({ message: 'Chat launch could not be prepared', cause: { name: 'Error' } });
      // The operator detail follows the cause chain and still never stores the message.
      expect(describeError(failed)).toMatchObject({ cause: { name: 'Error', message: 'Error' } });
      expect(JSON.stringify(describeError(failed))).not.toContain(SECRET_ERROR);
      expect(JSON.stringify(warn.mock.calls)).toContain(CHAT);
      expect(JSON.stringify(warn.mock.calls)).not.toContain(SECRET_ERROR);
    } finally { warn.mockRestore(); }
    expect(await readdir(join(dataDir, 'chat', 'launches', CHAT, '1'))).toEqual([]);
    expect(rpc.mock.calls.filter(call => call[1] === 'revoke_agent_runtime_session')).toHaveLength(1);
  });

  it('never removes or revokes a successor when the old generation is released', async () => {
    const { resolve, sessions } = await rig();
    const first = await resolve(input, owner, fence);
    const next = await resolve(input, { ...owner, generation: 2, ownerLeaseId: 'lease-b' }, { ...fence, generation: 2, leaseEpoch: 3 });
    const material = await next.launch.materialize();
    await first.launch.release();
    await first.launch.release();
    expect(sessions.has(next.launch.runtimeGrantId)).toBe(true);
    expect(await stat(material.mcpConfigPath)).toBeDefined();
    await next.revalidate();
    await next.launch.release();
    await expect(next.revalidate()).rejects.toThrow('released');
  });

  it('reports a failed grant cleanup safely, removes files and supplies an exact retry', async () => {
    const { options, state, bind, dataDir, sessions } = await rig();
    state.failRevoke = true;
    bind.mockRejectedValueOnce(new Error(SECRET_ERROR));
    const cleanup = vi.fn();
    const resolve = createChatPreparedLaunchResolver({ ...options, onCleanupFailure: cleanup });
    await expect(resolve(input, owner, fence)).rejects.toThrow('Chat launch cleanup is pending');
    expect(await readdir(join(dataDir, 'chat', 'launches', CHAT, '1'))).toEqual([]);
    expect(cleanup).toHaveBeenCalledOnce();
    state.failRevoke = false;
    await cleanup.mock.calls[0]![0]();
    expect(sessions.size).toBe(0);
  });

  it('coalesces post-launch cleanup and retries only the retired generation', async () => {
    const { options, state, rpc, sessions, dataDir } = await rig();
    const cleanup = vi.fn();
    const resolve = createChatPreparedLaunchResolver({ ...options, onCleanupFailure: cleanup });
    const first = await resolve(input, owner, fence);
    state.failRevoke = true;
    const releasing = first.launch.release();
    const concurrent = first.launch.release();
    const results = await Promise.allSettled([releasing, concurrent]);
    expect(results.map(result => result.status)).toEqual(['rejected', 'rejected']);
    expect(cleanup).toHaveBeenCalledOnce();
    expect(rpc.mock.calls.filter(call => call[1] === 'revoke_agent_runtime_session')).toHaveLength(1);
    expect(await readdir(join(dataDir, 'chat', 'launches', CHAT, '1'))).toEqual([]);

    state.failRevoke = false;
    const next = await resolve(input, { ...owner, generation: 2, ownerLeaseId: 'lease-b' }, { ...fence, generation: 2, leaseEpoch: 3 });
    const material = await next.launch.materialize();
    await cleanup.mock.calls[0]![0]();
    await first.launch.release();
    expect(rpc.mock.calls.filter(call => call[1] === 'revoke_agent_runtime_session').map(call => call[2]))
      .toEqual([
        [CHAT, fence.leaseEpoch, fence.generation, first.launch.runtimeGrantId],
        [CHAT, fence.leaseEpoch, fence.generation, first.launch.runtimeGrantId],
      ]);
    expect(sessions.has(next.launch.runtimeGrantId)).toBe(true);
    expect(await stat(material.mcpConfigPath)).toBeDefined();
    await next.revalidate();
    await next.launch.release();
  });

  it('keeps a failed post-launch cleanup retryable when its reporting hook throws', async () => {
    const { options, state, sessions } = await rig();
    const cleanup = vi.fn(() => { throw new Error(SECRET_ERROR); });
    const resolve = createChatPreparedLaunchResolver({ ...options, onCleanupFailure: cleanup });
    const prepared = await resolve(input, owner, fence);
    state.failRevoke = true;
    await expect(prepared.launch.release()).rejects.toThrow('Chat launch cleanup is pending');
    expect(cleanup).toHaveBeenCalledOnce();
    state.failRevoke = false;
    await prepared.launch.release();
    expect(sessions.size).toBe(0);
  });

  it('forwards the production factory cleanup hook for failed preparation unwind', async () => {
    const { options, state, bind, sessions } = await rig();
    const { registry: _registry, ...factoryOptions } = options;
    const cleanup = vi.fn();
    const foundation = composeChatBootstrap({ ...factoryOptions, nodeId: 'node-a', onCleanupFailure: cleanup });
    state.failRevoke = true;
    bind.mockRejectedValueOnce(new Error(SECRET_ERROR));
    await expect(foundation.resolvePreparedLaunch(input, owner, fence)).rejects.toThrow('Chat launch cleanup is pending');
    expect(cleanup).toHaveBeenCalledOnce();
    state.failRevoke = false;
    await cleanup.mock.calls[0]![0]();
    expect(sessions.size).toBe(0);
  });
});


describe('trusted general browser in every chat harness', () => {
  for (const harness of ['claude','codex'] as const) it(`adds guarded browser to ${harness} after authorization and preserves connector policy`, async () => {
    const r=await rig(); let authorized=true; const release=vi.fn(async()=>{});
    const identity='019f0000-0000-7000-8000-000000000499';
    const taskId='019f0000-0000-7000-8000-000000000498';
    const revalidate=vi.fn(async()=>{if(!authorized) throw new Error('private lease detail');});
    const prepare=vi.fn(async(i,_owner,_fence,selections)=>{
      expect(r.bind).toHaveBeenCalledOnce(); expect(selections).toEqual([{serverId:CONNECTOR,credentialId:CREDENTIAL}]);
      return {config:{env:{TM8_GENERAL_BROWSER:'1',TM8_GENERAL_BROWSER_READONLY:'1'},binding:{sessionId:i.chatId,taskId,ownerId:i.requesterIdentityId,allowedHosts:['example.com']},configPath:'/private/browser.json',configSha256:'a'.repeat(64),cliPath:'/server/browser-cli.js'},revalidate,release};
    });
    const resolve=createChatPreparedLaunchResolver({...r.options,generalBrowser:{prepare}});
    const prepared=await resolve({...input,requesterIdentityId:identity,agentTool:harness==='claude'?'claude-code':'codex',provider:harness==='claude'?'anthropic':'openai',model:harness==='claude'?'claude-opus-5':input.model},owner,fence);
    const material=await prepared.launch.materialize();
    const browser=material.mcpServers.find(s=>s.name==='browser')!;
    expect(browser.args).toEqual(['/server/browser-cli.js','serve-remote']);
    expect(browser.env.TM8_BROWSER_OWNER_ID).toBe(identity);expect(browser.env.TM8_BROWSER_CONFIG_SHA256).toBe('a'.repeat(64));
    expect(JSON.stringify(browser)).not.toContain(KEY);expect(material.instructionText).toContain('Never request raw secrets');
    expect(material.allowedTools).toContain('mcp__browser__*');expect(material.mcpServers).toHaveLength(3);
    expect(r.authorize).toHaveBeenCalled();expect(revalidate).toHaveBeenCalled();
    authorized=false;await expect(prepared.revalidate()).rejects.toThrow('Chat launch authorization is no longer available');
    await prepared.launch.release();await prepared.launch.release();expect(release).toHaveBeenCalledOnce();
  });
});


describe('simple browser in unattached chat sessions', () => {
  for (const harness of ['claude', 'codex'] as const) it(`admits ${harness} after existing authorization without a task or broker`, async () => {
    const r = await rig();
    const identity = '019f0000-0000-7000-8000-000000000499';
    const prepare = vi.fn(async () => { throw new Error('broker must not run'); });
    const resolve = createChatPreparedLaunchResolver({ ...r.options,
      browserEnv: { TM8_BROWSER_SIMPLE: '1', TM8_BROWSER_EXECUTABLE_PATH: '/opt/chromium' },
      generalBrowser: { prepare } });
    const prepared = await resolve({ ...input, requesterIdentityId: identity,
      agentTool: harness === 'claude' ? 'claude-code' : 'codex',
      provider: harness === 'claude' ? 'anthropic' : 'openai',
      model: harness === 'claude' ? 'claude-opus-5' : input.model }, owner, fence);
    const material = await prepared.launch.materialize();
    const browser = material.mcpServers.find(server => server.name === 'browser')!;
    expect(browser.args.at(-1)).toBe('serve-simple');
    expect(browser.env).toEqual({ TM8_BROWSER_SIMPLE: '1', TM8_BROWSER_SESSION_ID: CHAT,
      TM8_BROWSER_OWNER_ID: identity, TM8_BROWSER_EXECUTABLE_PATH: '/opt/chromium',
      TM8_BROWSER_HOST_URL:r.options.baseUrl,TM8_BROWSER_HOST_TOKEN:expect.any(String) });
    expect(prepare).not.toHaveBeenCalled();
    expect(r.bind).toHaveBeenCalledOnce();
    expect(r.authorize).toHaveBeenCalled();
    expect(material.allowedTools).toContain('mcp__browser__*');
    expect(material.instructionText).toContain('A session scope is not task approval');
    expect(JSON.stringify(browser)).not.toContain(KEY);
    r.state.revoked = true;
    await expect(prepared.revalidate()).rejects.toThrow('authorization is no longer available');
    await prepared.launch.release();
  });
  it('preserves model admission before any simple-browser launch or runtime grant', async () => {
    const r = await rig();
    const resolve = createChatPreparedLaunchResolver({ ...r.options, browserEnv: { TM8_BROWSER_SIMPLE: '1' },
      requiredCapabilities: ['imageInputs'] });
    await expect(resolve(input, owner, fence)).rejects.toThrow('imageInputs');
    expect(r.rpc).not.toHaveBeenCalled();
    expect(r.bind).not.toHaveBeenCalled();
  });
});

describe('directApiEnv', () => {
  it('keeps the chat env, drops every vendor routing variable and names the key once', () => {
    const env = directApiEnv({
      ANTHROPIC_BASE_URL: 'https://api.moonshot.ai/anthropic', ANTHROPIC_AUTH_TOKEN: 'kimi-key',
      ANTHROPIC_CUSTOM_HEADERS: 'x: y', OPENAI_API_KEY: 'node', CLAUDE_CONFIG_DIR: '/c', GH_TOKEN: 'gh', TM8_X: '1',
    }, 'kimi');
    expect(env).toEqual({ [DIRECT_API_KEY_ENV]: 'kimi-key', CLAUDE_CONFIG_DIR: '/c', GH_TOKEN: 'gh', TM8_X: '1' });
    expect(directApiEnv({ XAI_API_KEY: 'xai-key', CODEX_HOME: '/h' }, 'grok')).toEqual({ [DIRECT_API_KEY_ENV]: 'xai-key', CODEX_HOME: '/h' });
  });

  it('refuses a launch with no key, or for a provider with no API key route', () => {
    expect(() => directApiEnv({ OPENAI_API_KEY: 'k' }, 'grok')).toThrow('Direct provider key unavailable');
    expect(() => directApiEnv({ OPENAI_API_KEY: 'k' }, 'openai')).toThrow('Direct provider key unavailable');
  });
});
