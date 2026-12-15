// @tm8/execution — the THIRD credential shape: a pasted, API-verified key.
//
// tm8 had two shapes before this file. FILE-shaped providers (anthropic,
// openai, gemini, hermes, cursor) run a vendor OAuth CLI in a login terminal
// and the CLI writes a credential the probe reads back. STRING-shaped GitHub
// runs `gh auth login` and then EXTRACTS a token from the result. Both begin
// with a vendor login command.
//
// KIMI AND GROQ HAVE NO LOGIN COMMAND TO RUN, AND THAT IS A FACT ABOUT THE
// VENDORS RATHER THAN A GAP IN OUR SURVEY.
//
// Both issue a long-lived API key from a web console. Neither publishes a
// device-code flow, a loopback OAuth flow, or any CLI whose `login` verb
// persists a credential this server could probe. Measured 2026-09-20: neither
// vendor ships a first-party CLI to npm at all, and the two obvious package
// names are BOTH FOREIGN SOFTWARE that would authenticate nothing —
//
//   * `groq-cli` is Sanity.io's CLI for GROQ, the Graph-Relational Object
//     Query language (`git+https://github.com/sanity-io/groq-cli.git`). A pure
//     name collision with Groq the inference provider.
//   * `kimi-cli@0.0.2` describes itself as "Quickly generate the project's
//     front-end tools" and has no relationship to Moonshot AI.
//
// Admitting either by plausible package name would have shipped a Connect tile
// whose login terminal installs an unrelated tool and can never succeed. This
// comment exists so that the next person to ask "why isn't there just a CLI
// for these?" gets the measurement instead of repeating it.
//
// SO THE MEMBER PASTES THE KEY, AND THE PASTE IS VERIFIED AGAINST THE VENDOR
// BEFORE IT IS STORED. That verification is not a formality: it is what keeps
// this shape as honest as the other two. A file-existence check would report
// "connected" for a typo. Both vendors answer an unauthenticated model list
// with a clean, distinguishable 401 — measured on this node, same date:
//
//   GET https://api.groq.com/openai/v1/models   → 401 {"code":"invalid_api_key"}
//   GET https://api.moonshot.ai/v1/models       → 401 {"type":"invalid_authentication_error"}
//
// which gives the probe three outcomes that map exactly onto the existing
// honesty doctrine: 200 → `active`, 401 → the key is wrong and must not be
// stored or must be marked stale, anything else (DNS, TLS, 5xx, timeout) →
// `unavailable`, meaning "cannot confirm", never silently "connected".
//
// WHY THESE TWO ARE BACKENDS AND NOT NEW AGENT TOOLS.
//
// `AGENT_TOOL_BINARIES` admits exactly three tools — `claude-code`, `codex` and
// `echo-agent` — and `schemas.ts` pins `agentTool` to the first two. There is
// no Kimi binary and no Groq binary for tm8 to launch, and inventing tool ids
// for CLIs that do not exist would repeat the cursor situation, where a
// provider row exists for a launch path nothing resolves to.
//
// What both vendors DO serve is a wire-compatible endpoint for a CLI tm8
// already launches: Kimi speaks the Anthropic message API, Groq speaks the
// OpenAI one. So a connected key does not add a tool — it points an existing
// tool at a different backend FOR THE MODELS THAT BACKEND SERVES, which is why
// the routing table below names both the tool and the catalog provider.

import { storedLaunchModel, type LaunchModelCatalogEntry } from '@tm8/contract';

import type { CredentialProvider } from './credential-env.js';

/**
 * The providers whose credential is a pasted API key rather than the product of
 * a vendor login command.
 *
 * A union of its own, not a boolean on the main table, because every site that
 * branches on shape should fail to compile when a new one is added rather than
 * fall through a default that silently treats it as file-shaped.
 */
export type ApiKeyCredentialProvider = 'kimi' | 'groq' | 'grok' | 'deepseek';

export const API_KEY_CREDENTIAL_PROVIDERS: readonly ApiKeyCredentialProvider[] = [
  'kimi',
  'groq',
  'grok',
  'deepseek',
];

/** Narrowing helper so callers branch on the union rather than on a string. */
export function isApiKeyCredentialProvider(
  provider: string,
): provider is ApiKeyCredentialProvider {
  return (API_KEY_CREDENTIAL_PROVIDERS as readonly string[]).includes(provider);
}

/**
 * The filename a verified key is written to, beneath the member's per-provider
 * credential directory — `<dataDir>/credentials/<identityId>/<provider>/api-key`.
 *
 * A bare file with no envelope, holding the key and a trailing newline. There
 * is no JSON wrapper because there is exactly one field, and a format with one
 * field is a format someone will later add a second field to without migrating
 * the first. The containing directory is already 0700 via `ensureCredentialHome`
 * and the file itself is written 0600 — see the paste harness.
 */
export const API_KEY_FILENAME = 'api-key';

interface ApiKeyProviderDefinition {
  /** What the member sees in the login terminal and on the credential card. */
  readonly displayName: string;
  /** Where the member obtains a key, printed by the paste prompt. */
  readonly consoleUrl: string;
  /**
   * The endpoint the paste harness and the probe both call to verify a key.
   * A model LIST rather than a completion: it costs the member nothing, needs
   * no model name that might be retired, and still requires real authentication.
   */
  readonly verifyUrl: string;
  /**
   * The key prefix, used ONLY to catch an obvious paste error before spending a
   * network round trip — a copied console URL, or the other vendor's key.
   *
   * Deliberately advisory: a prefix check is not authentication, the vendors may
   * change it, and the 401 above is the real answer. A mismatch therefore warns
   * and still verifies rather than refusing outright.
   */
  readonly keyPrefix: string;
}

const XAI_API_BASE_URL = 'https://api.x.ai/v1';

const API_KEY_PROVIDER_DEFINITIONS = {
  deepseek: {
    displayName: 'DeepSeek',
    consoleUrl: 'https://platform.deepseek.com/api_keys',
    verifyUrl: 'https://api.deepseek.com/models',
    keyPrefix: 'sk-',
  },
  kimi: {
    displayName: 'Kimi (Moonshot AI)',
    consoleUrl: 'https://platform.moonshot.ai/console/api-keys',
    verifyUrl: 'https://api.moonshot.ai/v1/models',
    keyPrefix: 'sk-',
  },
  groq: {
    displayName: 'Groq',
    consoleUrl: 'https://console.groq.com/keys',
    verifyUrl: 'https://api.groq.com/openai/v1/models',
    keyPrefix: 'gsk_',
  },
  grok: {
    displayName: 'Grok (xAI)',
    consoleUrl: 'https://console.x.ai/team/default/api-keys',
    verifyUrl: `${XAI_API_BASE_URL}/models`,
    keyPrefix: 'xai-',
  },
} as const satisfies Record<ApiKeyCredentialProvider, ApiKeyProviderDefinition>;

export const API_KEY_PROVIDER_DISPLAY_NAME: Readonly<
  Record<ApiKeyCredentialProvider, string>
> = Object.freeze(
  Object.fromEntries(
    Object.entries(API_KEY_PROVIDER_DEFINITIONS).map(([p, d]) => [p, d.displayName]),
  ),
) as Readonly<Record<ApiKeyCredentialProvider, string>>;

export const API_KEY_PROVIDER_CONSOLE_URL: Readonly<
  Record<ApiKeyCredentialProvider, string>
> = Object.freeze(
  Object.fromEntries(
    Object.entries(API_KEY_PROVIDER_DEFINITIONS).map(([p, d]) => [p, d.consoleUrl]),
  ),
) as Readonly<Record<ApiKeyCredentialProvider, string>>;

export const API_KEY_PROVIDER_VERIFY_URL: Readonly<
  Record<ApiKeyCredentialProvider, string>
> = Object.freeze(
  Object.fromEntries(
    Object.entries(API_KEY_PROVIDER_DEFINITIONS).map(([p, d]) => [p, d.verifyUrl]),
  ),
) as Readonly<Record<ApiKeyCredentialProvider, string>>;

export const API_KEY_PROVIDER_KEY_PREFIX: Readonly<
  Record<ApiKeyCredentialProvider, string>
> = Object.freeze(
  Object.fromEntries(
    Object.entries(API_KEY_PROVIDER_DEFINITIONS).map(([p, d]) => [p, d.keyPrefix]),
  ),
) as Readonly<Record<ApiKeyCredentialProvider, string>>;

// ---------------------------------------------------------------------------
// ROUTING — which existing agent tool a connected key redirects, and how.
// ---------------------------------------------------------------------------

interface ApiKeyBackendRouting {
  /** The already-launchable tool this key backs. */
  readonly agentTool: string;
  /**
   * The `LAUNCH_MODEL_CATALOG` provider whose models this key serves. A
   * session is routed here only when its model is one of those rows.
   */
  readonly servesCatalogProvider: LaunchModelCatalogEntry['provider'];
  /**
   * The native provider of `agentTool`: the one that keeps serving every
   * OTHER model on that tool. Named on the card so the member reads that their
   * native login is still in use.
   */
  readonly nativeProvider: CredentialProvider;
  /** Base-URL variable for backends that select their endpoint through the environment. */
  readonly baseUrlVar: string | null;
  readonly baseUrl: string;
  /** The variable carrying the key itself. */
  readonly keyVar: string;
  /**
   * The variable through which the tool sends extra request headers, used to
   * tell a Headroom proxy which upstream to forward to. Null when the tool has
   * no environment-only way to send a header, in which case a Headroom opt-in
   * for this backend is refused rather than routed somewhere unintended.
   */
  readonly customHeadersVar: string | null;
}

// NOTE ON WHAT IS DELIBERATELY ABSENT HERE: the node-key suppression list.
//
// It belongs to `AGENT_CREDENTIAL_SUPPRESSED_ENV_KEYS` in
// `spawn/agent-credentials.ts`, which already holds one row per provider and
// which `composeEnv` already applies. Repeating it here would create two lists
// that must agree, and for Groq the two would have to disagree in a way nobody
// could see: its suppression list and its injection variable are BOTH
// `OPENAI_API_KEY`, so the only thing keeping the injection alive is ORDER —
// suppression first, routing last. Ordering is a property of the composer, not
// of a facts table, so the composer owns it.

/**
 * Which backend each pasted key serves, and for which models.
 *
 * ROUTING IS PER MODEL, NOT PER ACCOUNT. A Kimi key serves the Kimi models in
 * the launch catalog (`provider: 'moonshot'`) and nothing else: a `claude-code`
 * session launched on a Claude model keeps authenticating with the member's
 * Anthropic login whether or not a Kimi key is connected, and a session
 * launched on a Kimi model uses the Kimi key and never the Anthropic login.
 * The same holds for Grok and legacy Groq on Codex. See `apiKeyBackendForModel`.
 *
 * This replaced an account-wide override (#638) under which a connected Kimi
 * key outranked the Anthropic login for EVERY `claude-code` session. That sent
 * `claude --model claude-opus-…` to Moonshot, a server that does not serve it,
 * and sent a Kimi model to Anthropic whenever the key was not connected.
 */
const API_KEY_BACKEND_ROUTING = {
  deepseek: {
    agentTool: 'deepseek',
    servesCatalogProvider: 'deepseek',
    nativeProvider: 'deepseek',
    baseUrlVar: null,
    baseUrl: 'https://api.deepseek.com',
    keyVar: 'DEEPSEEK_API_KEY',
    customHeadersVar: null,
  },
  kimi: {
    agentTool: 'claude-code',
    servesCatalogProvider: 'moonshot',
    nativeProvider: 'anthropic',
    // Moonshot serves an Anthropic-wire-compatible surface at this path; the
    // plain `/v1` base is the OpenAI-compatible one and is NOT what Claude Code
    // speaks. Pointing the Anthropic SDK at `/v1` yields 404s on every message.
    baseUrlVar: 'ANTHROPIC_BASE_URL',
    baseUrl: 'https://api.moonshot.ai/anthropic',
    // `ANTHROPIC_AUTH_TOKEN`, not `ANTHROPIC_API_KEY`: the SDK sends the former
    // as a bearer `Authorization` header, which is what a third-party
    // Anthropic-compatible endpoint authenticates, while the latter goes out as
    // the vendor-specific `x-api-key` header.
    keyVar: 'ANTHROPIC_AUTH_TOKEN',
    // Claude Code reads newline-separated `Name: value` pairs from here.
    customHeadersVar: 'ANTHROPIC_CUSTOM_HEADERS',
  },
  groq: {
    agentTool: 'codex',
    servesCatalogProvider: 'groq',
    nativeProvider: 'openai',
    baseUrlVar: 'OPENAI_BASE_URL',
    baseUrl: 'https://api.groq.com/openai/v1',
    keyVar: 'OPENAI_API_KEY',
    // Codex takes extra headers only from `config.toml` provider tables, not
    // from a plain environment variable, so there is no header seam here.
    customHeadersVar: null,
  },
  grok: {
    agentTool: 'codex',
    servesCatalogProvider: 'grok',
    nativeProvider: 'openai',
    baseUrlVar: null,
    baseUrl: XAI_API_BASE_URL,
    keyVar: 'XAI_API_KEY',
    customHeadersVar: null,
  },
} as const satisfies Record<ApiKeyCredentialProvider, ApiKeyBackendRouting>;

/** Named Codex Responses providers for chat and Grok terminal sessions. */
export function codexApiKeyProviderConfig(provider: 'grok' | 'groq') {
  const routing = API_KEY_BACKEND_ROUTING[provider];
  return {
    name: API_KEY_PROVIDER_DISPLAY_NAME[provider],
    base_url: routing.baseUrl,
    env_key: routing.keyVar,
    wire_api: 'responses',
    requires_openai_auth: false,
    supports_websockets: false,
  } as const;
}

/**
 * The API-key backends that serve some of `agentTool`'s models. Which one a
 * given session uses is decided by its model; see `apiKeyBackendForModel`.
 *
 * A tool can serve multiple backends with the same wire protocol.
 */
export function apiKeyBackendsForAgentTool(
  agentTool: string | null | undefined,
): readonly ApiKeyCredentialProvider[] {
  if (!agentTool) return [];
  return API_KEY_CREDENTIAL_PROVIDERS.filter(
    (provider) => API_KEY_BACKEND_ROUTING[provider].agentTool === agentTool,
  );
}

/**
 * The API-key backend that must serve `model` on `agentTool`, or null when the
 * tool's native provider serves it.
 *
 * Decided by the launch catalog: a model is a Kimi model because its catalog
 * row says `provider: 'moonshot'`, not because of how its id is spelled. Groq's
 * ids have no common prefix (`llama-3.3-70b-versatile`, `openai/gpt-oss-120b`), so
 * a spelling rule could not work for both backends anyway.
 *
 * A model that is not in the catalog, or no model at all (the CLI's own
 * default), resolves to null — the native provider — because the native
 * provider is the one that serves the tool's own default model. The row's
 * `agentTool` must match too: a catalog model launched on a tool that cannot
 * speak its backend's wire protocol is not rerouted by guessing.
 */
export function apiKeyBackendForModel(
  agentTool: string | null | undefined,
  model: string | null | undefined,
): ApiKeyCredentialProvider | null {
  if (!agentTool || !model) return null;
  const entry = storedLaunchModel(model);
  if (!entry || entry.agentTool !== agentTool) return null;
  return API_KEY_CREDENTIAL_PROVIDERS.find((provider) => {
    const routing = API_KEY_BACKEND_ROUTING[provider];
    return routing.agentTool === agentTool
      && routing.servesCatalogProvider === entry.provider;
  }) ?? null;
}

/** The native provider that keeps serving `provider`'s tool for other models. */
export function apiKeyBackendNativeProvider(
  provider: ApiKeyCredentialProvider,
): CredentialProvider {
  return API_KEY_BACKEND_ROUTING[provider].nativeProvider;
}

/** The environment variable a materialized `provider` credential carries its key in. */
export function apiKeyBackendKeyVar(provider: ApiKeyCredentialProvider): string {
  return API_KEY_BACKEND_ROUTING[provider].keyVar;
}

/** The tool a connected `provider` key runs its models on, for display. */
export function apiKeyBackendAgentTool(provider: ApiKeyCredentialProvider): string {
  return API_KEY_BACKEND_ROUTING[provider].agentTool;
}

/**
 * The environment fragment that points an agent tool at an API-key backend.
 *
 * Takes the key as a VALUE rather than reading the file itself: this module is
 * pure vendor facts, and a secret read belongs to the server layer that already
 * owns the member's credential home and its permissions. That also keeps the
 * function synchronous, which is what lets `composeEnv` stay synchronous.
 */
export function apiKeyBackendEnv(
  provider: ApiKeyCredentialProvider,
  apiKey: string,
  options: ApiKeyBackendEnvOptions = {},
): Record<string, string> {
  const routing = API_KEY_BACKEND_ROUTING[provider];
  const headroom = options.headroomProxy;
  if (!headroom?.enabled) {
    return {
      ...(routing.baseUrlVar ? { [routing.baseUrlVar]: routing.baseUrl } : {}),
      [routing.keyVar]: apiKey,
    };
  }
  const proxyUrl = parseHeadroomProxyUrl(headroom.proxyUrl);
  if (routing.baseUrlVar === null || routing.customHeadersVar === null) {
    throw new HeadroomProxyConfigError(
      `Headroom routing is not supported for ${provider}: ${routing.agentTool} `
        + 'has no environment variable for the upstream header.',
    );
  }
  return {
    [routing.baseUrlVar]: proxyUrl,
    [routing.keyVar]: apiKey,
    [routing.customHeadersVar]: appendHeadroomHeader(
      options.baseEnv?.[routing.customHeadersVar],
      `${HEADROOM_UPSTREAM_HEADER}: ${routing.baseUrl}`,
    ),
  };
}

// ---------------------------------------------------------------------------
// HEADROOM — an opt-in, per-credential context-compression proxy.
// ---------------------------------------------------------------------------
//
// Headroom (headroomlabs-ai/headroom, read at 6a50f22c) is a local proxy that
// compresses a request's context before forwarding it. A client points its
// base URL at the proxy and names the real upstream in the
// `x-headroom-base-url` request header; the proxy's `/v1/messages` route
// forwards to `<that header>/v1/messages` (`headroom/providers/proxy_routes.py`).
//
// OFF UNLESS THE CREDENTIAL SAYS SO. The opt-in is an argument, carried per
// credential by the caller; this module reads no environment variable and
// keeps no state, so there is no global switch and one credential's opt-in
// cannot leak into another's environment.
//
// FAILS CLOSED. An opted-in credential whose proxy URL is missing or malformed,
// or whose tool cannot send the upstream header, throws. It never falls back to
// the direct backend: a member who opted in must not get an uncompressed,
// differently-billed session without being told.

/** The request header that tells a Headroom proxy where to forward. */
export const HEADROOM_UPSTREAM_HEADER = 'x-headroom-base-url';

/** Hosts for which plain http is allowed: traffic never leaves the machine. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', '[::1]', 'localhost']);

/** A credential's Headroom opt-in. `enabled: false` is the same as absent. */
export interface HeadroomProxyOptIn {
  readonly enabled: boolean;
  /** The proxy's base URL, e.g. `http://127.0.0.1:8787`. Required when enabled. */
  readonly proxyUrl?: string | null;
}

export interface ApiKeyBackendEnvOptions {
  /** This credential's Headroom opt-in. Absent means direct to the vendor. */
  readonly headroomProxy?: HeadroomProxyOptIn | null;
  /**
   * The environment the result will be merged into. Read only for the tool's
   * custom-headers variable, so a member's own headers are kept, never
   * overwritten. Never mutated.
   */
  readonly baseEnv?: Readonly<Record<string, string | undefined>>;
}

/**
 * Appends the Headroom upstream line to a member's existing custom headers.
 *
 * A member who already names `x-headroom-base-url` themselves is refused:
 * two values for the one header that picks the upstream is ambiguous, and
 * either winner sends the request somewhere one of the two did not ask for.
 */
export function appendHeadroomHeader(existing: string | undefined, line: string): string {
  const current = existing ?? '';
  for (const header of current.split(/\r?\n/)) {
    const name = header.split(':', 1)[0]?.trim().toLowerCase();
    if (name === HEADROOM_UPSTREAM_HEADER) {
      throw new HeadroomProxyConfigError(
        `Custom headers already set ${HEADROOM_UPSTREAM_HEADER}; refusing to route through Headroom.`,
      );
    }
  }
  const trimmed = current.replace(/(\r?\n)+$/, '');
  return trimmed === '' ? line : `${trimmed}\n${line}`;
}

/** An opted-in credential whose Headroom configuration cannot be honoured. */
export class HeadroomProxyConfigError extends Error {
  override readonly name = 'HeadroomProxyConfigError';
}

/**
 * Validates a Headroom proxy URL and returns it without a trailing slash.
 *
 * Accepts only an absolute URL with no embedded credentials, query or
 * fragment: anything else would either not reach a proxy or put a secret in a
 * process environment that other tools print. Plain `http:` is accepted only
 * for a loopback host; any other host must be `https:`, because the proxy
 * receives the member's key in the clear.
 */
export function parseHeadroomProxyUrl(raw: string | null | undefined): string {
  const value = raw?.trim() ?? '';
  if (value === '') {
    throw new HeadroomProxyConfigError('Headroom is enabled but no proxy URL is set.');
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new HeadroomProxyConfigError('Headroom proxy URL is not a valid URL.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new HeadroomProxyConfigError('Headroom proxy URL must use http or https.');
  }
  if (url.protocol === 'http:' && !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new HeadroomProxyConfigError(
      'Headroom proxy URL must use https unless the host is loopback.',
    );
  }
  if (url.username !== '' || url.password !== '') {
    throw new HeadroomProxyConfigError('Headroom proxy URL must not embed credentials.');
  }
  if (url.search !== '' || url.hash !== '') {
    throw new HeadroomProxyConfigError(
      'Headroom proxy URL must not carry a query or fragment.',
    );
  }
  return url.href.replace(/\/+$/, '');
}
