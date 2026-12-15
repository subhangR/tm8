import {
  CREDENTIAL_PROVIDERS,
  agentCredentialProviderFor,
  apiKeyBackendForModel,
  SpawnError,
  applyAgentCredentialEnv,
  applyGitHubCredentialEnv,
  materializeSpaceApiKeyHome,
  resolveMemberCredentialHome,
  resolveSessionCredentials,
  type AgentCredentialHomePort,
  type GitHubCredential,
  type GitHubCredentialPort,
  type AgentCredentialHome,
  type HarnessKind,
  type ResolvedLaunchConfig,
  type SpaceCredentialPort,
  isDirectApiProvider,
} from '@tm8/execution';
import { storedLaunchModel, type ChatCredentialProvider, type LaunchModelCatalogEntry } from '@tm8/contract';
import { join } from 'node:path';
import type { Db, DbClaims } from '../db/types.js';
import { DbAgentCredentialHome } from '../credentials/agent-credential-injection.js';
import { DbGitHubCredentialStore } from '../credentials/github-credential-store.js';
import { spaceCredentialPort } from '../credentials/space-credential-port.js';
import type { ChatLaunchConfigInput, ResolveChatCredentialEnv } from './runtime.js';

/** Chat uses the same model credential ladder and policy gate as a fresh session. */
export interface ChatCredentialResolverOptions {
  db: Db;
  dataDir: string;
  memberCredentials?: AgentCredentialHomePort;
  spaceCredentials?: SpaceCredentialPort;
  /** The requester's own GitHub login (Settings → Agent logins); defaults to the DB store. */
  gitHubCredentials?: GitHubCredentialPort;
  parentEnv?: NodeJS.ProcessEnv;
}

export type ChatCredentialInput = ChatLaunchConfigInput & { readonly requesterAuthSessionId?: string };

export interface ChatCredentialRoute {
  readonly model: string;
  readonly agentTool: LaunchModelCatalogEntry['agentTool'];
  readonly harness: HarnessKind;
  readonly nativeProvider: 'anthropic' | 'openai' | 'antigravity' | 'deepseek';
  readonly inferenceProvider: ChatCredentialProvider;
  readonly policyProvider: 'anthropic' | 'openai' | 'antigravity' | 'deepseek';
  readonly catalogProvider: string;
}

export function chatHarnessForAgentTool(agentTool: string): HarnessKind | null {
  if (agentTool === 'claude-code') return 'claude';
  return agentTool === 'codex' || agentTool === 'antigravity' || agentTool === 'deepseek' ? agentTool : null;
}

/** Provider authority is the admitted catalog, never the request's provider text. */
export function chatCredentialRoute(input: { model: string; agentTool: string }): ChatCredentialRoute {
  const entry = storedLaunchModel(input.model);
  const native = agentCredentialProviderFor(input.agentTool);
  const harness = chatHarnessForAgentTool(input.agentTool);
  if (!entry || !harness || entry.agentTool !== input.agentTool || (native !== 'anthropic' && native !== 'openai' && native !== 'antigravity' && native !== 'deepseek')) {
    throw new SpawnError('The selected model and chat harness are not an admitted combination', 'invalid_input');
  }
  return {
    // A model sold by its own provider's API key (xAI's Grok, Moonshot's Kimi)
    // is called on that provider's API directly, never through another
    // vendor's coding CLI. Credentials still resolve by the catalog's tool.
    model: entry.model, agentTool: entry.agentTool, harness: isDirectApiProvider(entry.provider) ? 'api' : harness,
    nativeProvider: native, policyProvider: native,
    inferenceProvider: apiKeyBackendForModel(entry.agentTool, entry.model) ?? native,
    catalogProvider: entry.provider,
  };
}

export interface ChatCredentialBinding {
  readonly route: ChatCredentialRoute;
  readonly source: 'member' | 'space' | 'node';
  readonly credentialId: string | null;
  readonly requesterIdentityId: string;
  readonly requesterAuthKind: string | null;
  readonly spaceId: string;
  /** These readers do not yet prove vendor account/material revisions. */
  readonly accountGeneration: null;
  readonly materialRevision: null;
  readonly hotReuse: false;
}

/** Node-private selection. Only `binding` may be persisted/projected. */
export interface ResolvedChatCredential {
  readonly binding: ChatCredentialBinding;
  readonly credentialHome: AgentCredentialHome | null;
  readonly env: Readonly<Record<string, string>>;
}

/** Shared policy resolution without token mint, refresh or filesystem writes. */
export function createChatCredentialResolver(options: ChatCredentialResolverOptions) {
  const member = options.memberCredentials ?? new DbAgentCredentialHome(options);
  const space = options.spaceCredentials ?? spaceCredentialPort(options.db, options.dataDir);
  const applyChatGitHubEnv = chatGitHubEnvApplier({ ...options, spaceCredentials: space });
  return async (input: ChatCredentialInput): Promise<ResolvedChatCredential> => {
    const auth: DbClaims = {
      identityId: input.requesterIdentityId,
      ...(input.requesterAuthKind ? { authKind: input.requesterAuthKind } : {}),
      ...(input.requesterAuthSessionId ? { authSessionId: input.requesterAuthSessionId } : {}),
    };
    const selection = input.credentialSelection ?? { source: 'auto' };
    const route = chatCredentialRoute(input);
    const provider = route.nativeProvider;
    const source = selection.source === 'auto' ? null : selection.source;
    const launch: ResolvedLaunchConfig = {
      mode: 'worker', model: input.model, agentTool: input.agentTool,
      permissionMode: 'bypassPermissions', accessMode: 'fullAccess', reasoningEffort: null,
      credentialSource: null,
      credentialSources: Object.fromEntries(CREDENTIAL_PROVIDERS.map(p => [p, p === provider ? source : null])) as ResolvedLaunchConfig['credentialSources'],
      ...(selection.credentialId ? { spaceCredentialIds: { [provider]: selection.credentialId } } : {}),
    };
    const resolved = await resolveSessionCredentials({
      auth, spaceId: input.spaceId, launch, modelOnly: true,
      linkBound: auth.authKind === 'link',
    }, {
      spaceCredentials: space,
      resolveMemberHome: source => resolveMemberCredentialHome(member, auth, input.agentTool, input.model, source),
      resolveMemberGitHub: async () => null,
      materializeApiKeyHome: async grant => {
        const homeDir = join(options.dataDir, 'credentials', 'sessions', input.chatId);
        return { provider: grant.provider, homeDir, configDir: join(homeDir, grant.provider),
          space: { credentialId: grant.credentialId, apiKey: grant.apiKey } };
      },
    });
    // Match session precedence, with no other ambient secrets copied into chat.
    const env: Record<string, string> = {};
    if (provider !== 'antigravity' && provider !== 'deepseek') {
      const nodeKeyVar = provider === 'openai' ? 'OPENAI_API_KEY' : 'ANTHROPIC_API_KEY';
      const nodeKey = (options.parentEnv ?? process.env)[nodeKeyVar];
      if (nodeKey) env[nodeKeyVar] = nodeKey;
    }
    if (resolved.credentialHome) applyAgentCredentialEnv(env, resolved.credentialHome);
    // GitHub joins the env once per launch, never on a validation-only pass:
    // the boundary revalidates by re-running this resolver and must stay pure.
    if (!input.credentialValidationOnly) await applyChatGitHubEnv(env, input);
    return {
      binding: {
        route, source: resolved.launch.effectiveCredentialSources?.[provider] ?? 'node',
        credentialId: provider === 'antigravity' || provider === 'deepseek' ? null : resolved.launch.spaceCredentialIds?.[provider] ?? null,
        requesterIdentityId: input.requesterIdentityId, requesterAuthKind: input.requesterAuthKind,
        spaceId: input.spaceId, accountGeneration: null, materialRevision: null, hotReuse: false,
      },
      credentialHome: resolved.credentialHome, env,
    } satisfies ResolvedChatCredential;
  };
}

/**
 * The requester's own GitHub login (Settings → Agent logins), as a session gets
 * it, so chat can run `gh` and `git` against their repositories. Only the
 * caller's RLS-scoped row is read; no login means no token, never the node's.
 * A link-bound caller and a space whose GitHub policy excludes `member` get
 * none: the same gates a session launch applies.
 */
export function chatGitHubEnvApplier(options: ChatCredentialResolverOptions) {
  const gitHub = options.gitHubCredentials ?? new DbGitHubCredentialStore({ db: options.db, dataDir: options.dataDir });
  const space = options.spaceCredentials ?? spaceCredentialPort(options.db, options.dataDir);
  return async (env: Record<string, string>, input: Pick<ChatCredentialInput,
    'requesterIdentityId' | 'requesterAuthKind' | 'requesterAuthSessionId' | 'spaceId'>): Promise<void> => {
    if (input.requesterAuthKind === 'link') return;
    const auth: DbClaims = {
      identityId: input.requesterIdentityId,
      ...(input.requesterAuthKind ? { authKind: input.requesterAuthKind } : {}),
      ...(input.requesterAuthSessionId ? { authSessionId: input.requesterAuthSessionId } : {}),
    };
    let credential: GitHubCredential | null = null;
    try {
      const policy = (await space.readPolicies(auth, input.spaceId)).space.github;
      if (policy === undefined || policy.includes('member')) credential = await gitHub.resolve(auth);
    } catch {
      // An unreadable policy or credential row degrades to "no GitHub", never to a failed turn.
    }
    applyGitHubCredentialEnv(env, credential);
  };
}

/** Legacy env adapter; generation composition uses the pure resolver directly. */
export function createChatCredentialEnvResolver(options: ChatCredentialResolverOptions): ResolveChatCredentialEnv {
  const resolve = createChatCredentialResolver(options);
  return async input => {
    const selected = await resolve(input);
    const home = selected.credentialHome;
    const provider = selected.binding.route.nativeProvider;
    if (provider !== 'antigravity' && provider !== 'deepseek' && !input.credentialValidationOnly && home?.space?.apiKey) {
      const materialized = await materializeSpaceApiKeyHome({
        dataDir: options.dataDir, sessionId: input.chatId,
        provider,
        credentialId: home.space.credentialId, apiKey: home.space.apiKey,
      });
      const env = { ...selected.env };
      applyAgentCredentialEnv(env, materialized);
      return env;
    }
    return selected.env;
  };
}
