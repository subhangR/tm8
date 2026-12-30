import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { CollabError, type McpSelection, type ToolSwitch } from '@tm8/contract';
import {
  ANTIGRAVITY_BINARY, DIRECT_API_KEY_ENV, HarnessRegistry, apiKeyBackendKeyVar, codexApiKeyProviderConfig,
  isApiKeyCredentialProvider, connectorBridgeConfig, generalBrowserSurface,
  type GeneralBrowserSurfaceInput,
  type GenerationFence, type HarnessTarget, type Json, type LaunchMaterial,
  type McpDescriptor, type PreparedLaunch,
} from '@tm8/execution';
import { isReadOnlyMode, MCP_TOOL_NAMES, exposedToolNames } from '@tm8/mcp';
import type { Db, DbClaims } from '../db/types.js';
import { hashToken, parseToken } from '../identity/crypto.js';
import {
  issueAgentRuntimeSession, revokeAgentRuntimeSession,
  type IssuedAgentRuntimeSession, type ResolvedAuthSession,
} from '../identity/pg-auth.js';
import { McpSessionBindings, type McpBindingClaims } from '../mcp/session-bindings.js';
import {
  ChatLaunchDirectory, createChatCredentialPreparation, redactedCause,
  type ChatCredentialPreparationPort,
} from './credential-boundary.js';
import { chatCredentialRoute, type ChatCredentialBinding, type ChatCredentialResolverOptions } from './credentials.js';
import { chatProviderToolPolicy, chatSystemPrompt, chatToolsOff, chatToolsSwitchedOff } from './compose.js';
import type { ChatLaunchConfigInput } from './runtime.js';

export interface ChatPreparedLaunchInput extends ChatLaunchConfigInput {
  /** Verified original human session, supplied by the claimed turn snapshot. */
  readonly requesterAuthSessionId?: string;
  readonly reasoningEffort?: string | null;
  readonly serviceTier?: string | null;
}

export interface PreparedChatLaunch {
  readonly launch: PreparedLaunch;
  readonly credentialBinding: ChatCredentialBinding;
  readonly credentialBindingId: string;
  readonly credentialRevision: null;
  readonly launchFingerprint: null;
  readonly target: HarnessTarget;
  readonly instructionHash: string;
  readonly toolPolicyHash: string;
  readonly mcpBindingRevision: string;
  /** What the chat is told while it waits. `leftOut` names what it goes without because it failed a moment ago. */
  readonly connectors?: { readonly total: number; readonly leftOut: readonly string[] };
  /** Live guarded reads only: never mint, rotate, bind or rewrite files. */
  revalidate(): Promise<void>;
}

export type ResolveChatPreparedLaunch = (
  input: ChatPreparedLaunchInput, owner: PreparedLaunch['owner'], fence: GenerationFence,
) => Promise<PreparedChatLaunch>;

/** Trusted node capability provider. It must authorize existing profile/connector policy first. */
export interface ChatGeneralBrowserPreparation {
  prepare(input: ChatPreparedLaunchInput, owner: PreparedLaunch['owner'], fence: GenerationFence,
    selections: readonly McpSelection[]): Promise<{
      config: Pick<GeneralBrowserSurfaceInput, 'env' | 'binding' | 'configPath' | 'configSha256' | 'cliPath'>;
      revalidate(): Promise<void>;
      release(): Promise<void>;
    } | null>;
}

export interface ChatHarnessComposition extends ChatCredentialResolverOptions {
  readonly baseUrl: string;
  readonly generalBrowser?: ChatGeneralBrowserPreparation;
  /** Trusted node switches only; never sourced from chat text or persona configuration. */
  readonly browserEnv?: Readonly<Record<string, string | undefined>>;
  readonly registry: HarnessRegistry;
  readonly credentialPreparation?: ChatCredentialPreparationPort;
  readonly mcpBindings?: Pick<McpSessionBindings, 'bind' | 'authorize'>;
  readonly mcpCliPath?: string;
  readonly skillsPluginDir?: string;
  readonly commands?: Partial<Record<HarnessTarget['harness'], string>>;
  readonly requiredCapabilities?: Parameters<HarnessRegistry['admit']>[1];
  /** Lifecycle may persist/retry a failed exact-grant revocation; never log private material. */
  readonly onCleanupFailure?: (retry: () => Promise<void>) => void;
}

/**
 * How long a chat may be held up by its connectors.
 *
 * Claude's first turn waits for every MCP server, 30 seconds for one that never
 * answers. The 2 second limit applies to tm8's own server too, so that one is
 * marked `alwaysLoad`: Claude starts only when its tools are there, for at most
 * `MCP_CONNECT_TIMEOUT_MS` (5 seconds if unset, too short on a busy node). A
 * connector that misses the limit goes on connecting and joins a later request.
 */
export const CLAUDE_CONNECTOR_WAIT_ENV = {
  CLAUDE_CODE_MCP_STARTUP_WAIT_MS: '2000', MCP_CONNECT_TIMEOUT_MS: '20000',
} as const;
/**
 * Codex sends the first request without waiting for any connector, so a short
 * limit would win no time. It drops a connector that misses its limit until the
 * chat's process restarts, so this one is generous: a healthy connector took 8.5 s
 * at load 75 on 8 cores.
 */
export const CODEX_CONNECTOR_START_SEC = 30;

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Translate only selected bridge descriptors; no raw connector definitions or vendor keys. */
export function chatCodexMcpSettings(servers: readonly McpDescriptor[]): Json {
  return { mcp_servers: Object.fromEntries(servers.map(server => [server.name, {
    command: server.command, args: [...server.args], env: { ...server.env },
    ...(server.cwd ? { cwd: server.cwd } : {}),
    ...(server.startupTimeoutSec ? { startup_timeout_sec: server.startupTimeoutSec } : {}),
  }])) };
}

/** Codex's settings for a teammate's switches, as its `-c` flags say them for a session. */
function codexToolSwitchSettings(toolsOff: readonly ToolSwitch[]): Record<string, Json> {
  return {
    ...(toolsOff.includes('web') ? { web_search: 'disabled' } : {}),
    ...(toolsOff.includes('helpers') ? { features: { multi_agent: false, multi_agent_v2: false } } : {}),
  };
}

function claimsForLaunch(input: ChatPreparedLaunchInput): DbClaims {
  return {
    identityId: input.requesterIdentityId,
    ...(input.requesterAuthKind ? { authKind: input.requesterAuthKind } : {}),
    ...(input.requesterAuthSessionId ? { authSessionId: input.requesterAuthSessionId } : {}),
  };
}

/** Prepare after continuity reserves/seals the owner; release after confirmed process exit. */
export function createChatPreparedLaunchResolver(options: ChatHarnessComposition): ResolveChatPreparedLaunch {
  const credentials = options.credentialPreparation ?? createChatCredentialPreparation(options);
  const bindings = options.mcpBindings ?? new McpSessionBindings(options.db);
  const require = createRequire(import.meta.url);
  const cliPath = options.mcpCliPath ?? join(dirname(require.resolve('@tm8/mcp')), 'cli.js');

  return async (
    input: ChatPreparedLaunchInput, owner: PreparedLaunch['owner'], fence: GenerationFence,
  ): Promise<PreparedChatLaunch> => {
    if (input.chatId !== owner.chatId || input.chatId !== fence.chatId || owner.generation !== fence.generation
      || !fence.bindingId || !Number.isSafeInteger(fence.leaseEpoch) || fence.leaseEpoch < 1
      || !Number.isSafeInteger(fence.configRevision) || fence.configRevision < 1
      || input.credentialValidationOnly) {
      throw new CollabError('invalid_input', 'Chat launch requires a claimed generation');
    }
    const route = chatCredentialRoute(input);
    const target: HarnessTarget = {
      harness: route.harness, provider: route.catalogProvider, model: route.model,
      reasoningEffort: input.reasoningEffort ?? null, serviceTier: input.serviceTier ?? null,
    };
    // Admission precedes every resource write or runtime grant mint.
    await options.registry.admit(target, options.requiredCapabilities);
    const toolsOff = await chatToolsOff(options.db, claimsForLaunch(input), input, route.harness === 'api');
      const credential = await credentials.prepare(input, owner);
    let root: ChatLaunchDirectory | undefined;
    let grant: IssuedAgentRuntimeSession | undefined;
    let browserLease: Awaited<ReturnType<ChatGeneralBrowserPreparation['prepare']>> = null;
    let released = false;
    let releaseInFlight: Promise<void> | undefined;
    const claims = claimsForLaunch(input);
    const release = (): Promise<void> => {
      if (released) return Promise.resolve();
      if (releaseInFlight) return releaseInFlight;
      // A stale release can revoke only this exact grant, never a successor.
      releaseInFlight = Promise.allSettled([
        ...(grant ? [revokeAgentRuntimeSession(options.db, claims, input.chatId, { sessionId: grant.sessionId, fence })] : []),
        ...(root ? [root.release(owner)] : []), ...(browserLease ? [browserLease.release()] : []), credential.release(owner),
      ]).then(results => {
        // A rejected attempt must not become a permanently cached rejection.
        releaseInFlight = undefined;
        if (results.some(result => result.status === 'rejected')) {
          try { options.onCleanupFailure?.(release); } catch { /* Reporting cannot replace safe cleanup evidence. */ }
          throw new CollabError('upstream_unavailable', 'Chat launch cleanup is pending');
        }
        released = true;
      });
      return releaseInFlight;
    };
    try {
      const modelMaterial = await credential.materialize();
      const codexSettings = chatCodexMcpSettings([]) as Record<string, Json>;
      const provider = route.inferenceProvider;
      if (route.harness === 'api') {
        if (!isApiKeyCredentialProvider(provider) || !modelMaterial.env[apiKeyBackendKeyVar(provider)]) {
          throw new Error('Direct provider key unavailable');
        }
      } else if (provider === 'grok' || provider === 'groq') {
        const config = codexApiKeyProviderConfig(provider);
        if (!modelMaterial.env[config.env_key]) throw new Error(`${config.name} route unavailable`);
        codexSettings.model_providers = { [provider]: config };
      }
      if (route.harness === 'codex') Object.assign(codexSettings, codexToolSwitchSettings(toolsOff));
      root = await ChatLaunchDirectory.create(options.dataDir, owner);
      grant = await issueAgentRuntimeSession(options.db, claims, {
        chatId: input.chatId, teamMemberId: input.teammateId, fence,
      });
      let leftOut: readonly string[] = [];
      const selections = await bindings.bind(claims, {
        sessionId: input.chatId, spaceId: input.spaceId, teamMemberId: input.teammateId,
        agentToken: grant.token, resume: true, onLeftOut: names => { leftOut = names; },
      });
      const browserEnv = options.browserEnv ?? process.env;
      const simpleBrowser = browserEnv.TM8_BROWSER_SIMPLE === '1';
      browserLease = simpleBrowser ? null : await options.generalBrowser?.prepare(input, owner, fence, selections) ?? null;
      const browserSurface = simpleBrowser ? generalBrowserSurface({
        env: {...browserEnv,TM8_BROWSER_HOST_URL:options.baseUrl,TM8_BROWSER_HOST_TOKEN:grant.token}, sessionId: input.chatId, taskIds: [],
        ownerId: input.requesterIdentityId, cwd: input.cwd,
      }) : browserLease ? generalBrowserSurface({
        ...browserLease.config, sessionId:input.chatId, taskIds:browserLease.config.binding ? [browserLease.config.binding.taskId] : [],
        ownerId:input.requesterIdentityId, cwd:input.cwd,
      }) : null;
      const tools = chatProviderToolPolicy(input.chatMode, toolsOff);
      const readOnly = isReadOnlyMode(input.chatMode);
      const nativeTools = route.harness === 'claude' ? tools.availableTools : [];
      const switchedOff = chatToolsSwitchedOff(toolsOff);
      const everyTool = exposedToolNames(input.chatMode, MCP_TOOL_NAMES);
      const tm8Tools = everyTool.filter(name => !switchedOff.includes(name));
      const hiddenTools = route.harness === 'claude'
        ? everyTool.filter(name => !tools.allowedTools.includes(`mcp__tm8__${name}`)) : switchedOff;
      const connectorEnv = { TM8_BASE_URL: options.baseUrl, TM8_AGENT_RUNTIME_TOKEN: grant.token, TM8_CHAT_ID: input.chatId };
      const connectors = connectorBridgeConfig(selections);
      const descriptors: McpDescriptor[] = [
        { name: 'tm8', command: process.execPath, args: [cliPath], cwd: input.cwd, env: {
          ...connectorEnv, TM8_CHAT_MODE: input.chatMode, TM8_CHAT_SPACE_ID: input.spaceId,
          TM8_CHAT_HIDDEN_TOOLS: hiddenTools.join(','), TM8_CHAT_PROJECT_ROOT: input.cwd,
        } },
        ...Object.entries(connectors).map(([name, config]) => ({
          name, command: process.execPath, args: [cliPath, ...config.args.slice(-2)], cwd: input.cwd, env: connectorEnv,
          startupTimeoutSec: CODEX_CONNECTOR_START_SEC,
        })),
      ];
      if (browserSurface) {
        if (descriptors.some(s => s.name === browserSurface.descriptor.name)) throw new Error('Browser connector name collision');
        descriptors.push({ ...browserSurface.descriptor, startupTimeoutSec: CODEX_CONNECTOR_START_SEC });
      }
      const allowedTools = [
        ...(route.harness === 'claude' ? tools.allowedTools : tm8Tools.map(name => `mcp__tm8__${name}`)),
        ...Object.keys(connectors).map(name => `mcp__${name}__*`),
        ...(browserSurface ? [browserSurface.allowedTool] : []),
      ];
      const instructionText = [chatSystemPrompt(input),browserSurface?.instructions].filter(Boolean).join('\n\n');
      const capabilityDescriptor = {
        harness: route.harness, nativeTools, allowedTools, readOnly,
        browser: browserSurface ? {mode:simpleBrowser?'simple':'approved',binding:browserLease?.config.binding,configSha256:browserLease?.config.configSha256} : null,
        ...(toolsOff.length > 0 ? { toolsOff } : {}),
        selections: selections.map((s: McpSelection) => ({ serverId: s.serverId, credentialId: s.credentialId ?? null })),
        // This existing node plugin is a Claude plugin; do not claim Codex loaded it.
        skillsPluginDir: route.harness === 'claude' ? options.skillsPluginDir ?? null : null,
      };
      const capabilityPlanId = digest(capabilityDescriptor);
      const mcpConfigPath = await root.write('mcp.json', `${JSON.stringify({ mcpServers: Object.fromEntries(descriptors.map(s => [s.name, {
        command: s.command, args: s.args, env: s.env, ...(s.cwd ? { cwd: s.cwd } : {}),
        ...(s.name === 'tm8' ? { alwaysLoad: true } : {}),
      }])) }, null, 2)}\n`);
      const minted = grant;
      const revalidate = async () => {
        if (released) throw new CollabError('forbidden', 'Chat launch has been released');
        try {
          await credential.revalidate();
          await browserLease?.revalidate();
          // resolveBearerIdentity additionally touches last-used state. This check is read-only.
          const token = parseToken(minted.token);
          if (!token) throw new Error('Invalid grant');
          const runtime = await options.db.rpc<ResolvedAuthSession | null>({}, 'resolve_auth_session', [hashToken(token.secret)]);
          if (!runtime || runtime.sessionId !== minted.sessionId || runtime.kind !== 'agent_runtime'
            || runtime.identityId !== input.requesterIdentityId || runtime.runtimeChatId !== input.chatId
            || runtime.spaceId !== input.spaceId || runtime.runtimeEpoch !== fence.leaseEpoch
            || runtime.runtimeNativeGeneration !== fence.generation) throw new Error('Grant changed');
          const runtimeClaims: McpBindingClaims = {
            identityId: runtime.identityId, authKind: runtime.kind, authSessionId: runtime.sessionId,
            sessionSpaceId: input.spaceId, viaLinkId: runtime.viaLinkId ?? undefined,
          };
          for (const selection of selections) {
            const authorized = await bindings.authorize(runtimeClaims, input.chatId, selection.serverId);
            if ((authorized.credentialId ?? null) !== (selection.credentialId ?? null)) throw new Error('Connector account changed');
          }
        } catch {
          throw new CollabError('forbidden', 'Chat launch authorization is no longer available');
        }
      };
      const launch: PreparedLaunch = {
        kind: 'ephemeral-launch', launchId: root.id, storageScopeId: root.id,
        nativeStorageScopeId: credential.storageScopeId, nativeStorageGeneration: credential.nativeStorageGeneration,
        owner: { ...owner }, modelCredentialLeaseId: credential.leaseId,
        runtimeGrantId: minted.sessionId, capabilityPlanId,
        async materialize(): Promise<LaunchMaterial> {
          await revalidate();
          const resolvedMaterial = await credential.materialize();
          await revalidate();
          const currentMaterial = route.harness === 'api'
            ? { ...resolvedMaterial, env: directApiEnv(resolvedMaterial.env, route.inferenceProvider) }
            : resolvedMaterial;
          return {
            harness: route.harness,
            command: options.commands?.[route.harness] ?? (route.harness === 'antigravity' ? ANTIGRAVITY_BINARY : route.harness === 'deepseek' ? 'dsh' : route.harness),
            argvPrefix: [], cwd: input.cwd, ...currentMaterial, instructionText,
            ...(route.harness === 'claude' ? { env: { ...currentMaterial.env, ...CLAUDE_CONNECTOR_WAIT_ENV } } : {}),
            providerConfig: route.harness === 'codex' ? { ...codexSettings, ...chatCodexMcpSettings(descriptors) as Record<string, Json> } : {
              ...(route.harness === 'claude' && options.skillsPluginDir ? { pluginDir: options.skillsPluginDir } : {}),
            },
            mcpConfigPath, mcpServers: descriptors, nativeTools, allowedTools, readOnly,
          };
        },
        release,
      };
      await revalidate();
      return {
        launch, target, credentialBinding: credential.binding, credentialBindingId: randomUUID(),
        credentialRevision: null, launchFingerprint: null,
        instructionHash: digest(instructionText), toolPolicyHash: capabilityPlanId,
        mcpBindingRevision: digest(capabilityDescriptor.selections), revalidate,
        connectors: { total: selections.length, leftOut },
      };
    } catch (error) {
      const cause = redactedCause(error);
      // eslint-disable-next-line no-console
      console.warn('[chat] launch preparation failed', JSON.stringify({ chatId: input.chatId,
        source: credential.binding.source, cause: cause.message }));
      // Nothing was handed to execution yet, so these resources have no live process owner.
      try { await release(); }
      catch { throw Object.assign(new CollabError('upstream_unavailable', 'Chat launch cleanup is pending'), { cause }); }
      throw Object.assign(new CollabError('forbidden', 'Chat launch could not be prepared'), { cause });
    }
  };
}

/**
 * The direct runner's environment: the chat env with every vendor-CLI routing
 * variable removed and the member's key under one neutral name. A Kimi chat so
 * never carries `ANTHROPIC_*` and a Grok chat never carries `OPENAI_*`.
 */
export function directApiEnv(env: Readonly<Record<string, string>>, provider: string): Record<string, string> {
  if (!isApiKeyCredentialProvider(provider)) throw new Error('Direct provider key unavailable');
  const key = env[apiKeyBackendKeyVar(provider)];
  if (!key) throw new Error('Direct provider key unavailable');
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (/^(ANTHROPIC|OPENAI|XAI|MOONSHOT|GROQ|DEEPSEEK)_/.test(name) || name === 'CLAUDE_CODE_OAUTH_TOKEN') continue;
    out[name] = value;
  }
  out[DIRECT_API_KEY_ENV] = key;
  return out;
}
