/**
 * Models the node deliberately offers for a new session.
 *
 * These are concrete provider/tool identifiers, not marketing aliases. The UI
 * renders `label`, and the execution layer passes the same model to that tool's
 * CLI builder. A model is a choice made on a teammate or per launch; it no
 * longer mints a teammate of its own (see `HOUSE_TEAMMATE_NAMES`).
 */
/**
 * Reasoning-effort stops a model accepts, in ascending order.
 *
 * Claude Code takes `--effort low|medium|high|xhigh|max` (asked of 2.1.322 for
 * every Claude model below); Codex takes the same as
 * `-c model_reasoning_effort=` and, for most GPT models, `ultra` on top. The
 * composer's model popover renders its effort dial over THIS list and disables
 * the control with a reason for a model whose list is empty — so a stop the
 * tool would reject is never offered at compose time.
 */
export type LaunchModelEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra';

export const CLAUDE_CODE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const satisfies readonly LaunchModelEffort[];
export const CODEX_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const satisfies readonly LaunchModelEffort[];
export const CODEX_ULTRA_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const satisfies readonly LaunchModelEffort[];
const GROK_EFFORTS = ['low', 'medium', 'high', 'xhigh'] as const satisfies readonly LaunchModelEffort[];
const KIMI_EFFORTS = ['low', 'medium', 'high', 'xhigh'] as const satisfies readonly LaunchModelEffort[];
/**
 * The three stops OpenAI's open-weight models accept when Codex is pointed at
 * Groq. Deliberately NOT `CODEX_EFFORTS`: `xhigh` and `max` are OpenAI-hosted
 * vocabulary, and offering them here would put a value in
 * `model_reasoning_effort` that the Groq endpoint rejects at the first turn.
 */
export const GROQ_GPT_OSS_EFFORTS = ['low', 'medium', 'high'] as const satisfies readonly LaunchModelEffort[];

export interface LaunchModelCatalogEntry {
  readonly model: string;
  readonly label: string;
  /**
   * The vendor that SERVES the model, which is not always the vendor whose
   * wire protocol carries it. `moonshot` is the case that makes the
   * distinction load-bearing: Kimi speaks Anthropic's protocol, so its
   * `agentTool` is `claude-code` while its provider is Moonshot. Spawn routes
   * on it: `apiKeyBackendForModel` in `@tm8/execution` sends Moonshot and Grok
   * models to the corresponding member key. The UI's own catalog widens it to a
   * free string so a browser-added model can name a vendor nobody here listed;
   * such a model is not in this catalog and runs on the native login.
   */
  readonly provider: 'anthropic' | 'openai' | 'moonshot' | 'groq' | 'grok' | 'antigravity' | 'deepseek';
  readonly agentTool: 'claude-code' | 'codex' | 'antigravity' | 'deepseek';
  readonly note: string;
  /** Effort stops this model accepts, ascending. Empty = effort not tunable. */
  readonly efforts: readonly LaunchModelEffort[];
  /** A retired model only: the model its maker names instead. */
  readonly replacedBy?: string;
}

export const LAUNCH_MODEL_CATALOG = [
  {
    model: 'claude-opus-5',
    label: 'Claude Opus 5',
    provider: 'anthropic',
    agentTool: 'claude-code',
    note: 'Anthropic model via Claude Code',
    efforts: CLAUDE_CODE_EFFORTS,
  },
  {
    model: 'claude-opus-5[1m]',
    label: 'Claude Opus 5 (1M)',
    provider: 'anthropic',
    agentTool: 'claude-code',
    note: '1M-context variant via Claude Code',
    efforts: CLAUDE_CODE_EFFORTS,
  },
  {
    model: 'claude-opus-5-5',
    label: 'Claude Opus 5.5',
    provider: 'anthropic',
    agentTool: 'claude-code',
    note: 'Anthropic model via Claude Code',
    efforts: CLAUDE_CODE_EFFORTS,
  },
  {
    model: 'claude-opus-5-5[1m]',
    label: 'Claude Opus 5.5 (1M)',
    provider: 'anthropic',
    agentTool: 'claude-code',
    note: '1M-context variant via Claude Code',
    efforts: CLAUDE_CODE_EFFORTS,
  },
  // Opus/Sonnet 5.6 probed 2026-12-22 on Claude Code 2.1.319 (`claude -p --model`):
  // both ids and both `[1m]` variants answered; a bogus id was refused.
  {
    model: 'claude-opus-5-6',
    label: 'Claude Opus 5.6',
    provider: 'anthropic',
    agentTool: 'claude-code',
    note: 'Anthropic model via Claude Code',
    efforts: CLAUDE_CODE_EFFORTS,
  },
  {
    model: 'claude-opus-5-6[1m]',
    label: 'Claude Opus 5.6 (1M)',
    provider: 'anthropic',
    agentTool: 'claude-code',
    note: '1M-context variant via Claude Code',
    efforts: CLAUDE_CODE_EFFORTS,
  },
  {
    model: 'claude-fable-5',
    label: 'Claude Fable 5',
    provider: 'anthropic',
    agentTool: 'claude-code',
    note: 'Anthropic model via Claude Code',
    efforts: CLAUDE_CODE_EFFORTS,
  },
  {
    model: 'claude-fable-5[1m]',
    label: 'Claude Fable 5 (1M)',
    provider: 'anthropic',
    agentTool: 'claude-code',
    note: '1M-context variant via Claude Code',
    efforts: CLAUDE_CODE_EFFORTS,
  },
  {
    model: 'claude-fable-5-1',
    label: 'Claude Fable 5.1',
    provider: 'anthropic',
    agentTool: 'claude-code',
    note: 'Anthropic model via Claude Code — needs Claude Code 2.1.251 or newer',
    efforts: CLAUDE_CODE_EFFORTS,
  },
  {
    model: 'claude-fable-5-1[1m]',
    label: 'Claude Fable 5.1 (1M)',
    provider: 'anthropic',
    agentTool: 'claude-code',
    note: '1M-context variant via Claude Code — needs Claude Code 2.1.251 or newer',
    efforts: CLAUDE_CODE_EFFORTS,
  },
  {
    model: 'claude-fable-5-2',
    label: 'Claude Fable 5.2',
    provider: 'anthropic',
    agentTool: 'claude-code',
    note: 'Anthropic model via Claude Code — verified on Claude Code 2.1.319',
    efforts: CLAUDE_CODE_EFFORTS,
  },
  {
    model: 'claude-fable-5-2[1m]',
    label: 'Claude Fable 5.2 (1M)',
    provider: 'anthropic',
    agentTool: 'claude-code',
    note: '1M-context variant via Claude Code — verified on Claude Code 2.1.319',
    efforts: CLAUDE_CODE_EFFORTS,
  },
  // Released Codex models, verified against https://learn.chatgpt.com/docs/models
  // on 2026-12-14. A node's cached/bundled CLI catalog can lag a release;
  // selection passes the documented id through and does not guarantee account
  // access. Keep that requirement visible in the notes for the newest models.
  {
    // Levels: `model/list` of Codex 0.177.4, asked 2026-12-24. It also lists `persistent`, which tm8 leaves out.
    model: 'gpt-6.3-astra',
    label: 'OpenAI GPT 6.3 Astra',
    provider: 'openai',
    agentTool: 'codex',
    note: 'Complex coding, design and research via Codex — requires access to GPT 6.3 Astra',
    efforts: CODEX_ULTRA_EFFORTS,
  },
  {
    // Levels: `model/list` of Codex 0.177.4, asked 2026-12-24.
    model: 'gpt-6.2-astra',
    label: 'OpenAI GPT 6.2 Astra',
    provider: 'openai',
    agentTool: 'codex',
    note: 'Coding, computer use and document editing via Codex — requires access to GPT 6.2 Astra',
    efforts: CODEX_ULTRA_EFFORTS,
  },
  {
    // Levels: `model/list` of Codex 0.177.4, asked 2026-12-24.
    model: 'gpt-6.2-sol',
    label: 'OpenAI GPT 6.2 Sol',
    provider: 'openai',
    agentTool: 'codex',
    note: 'Everyday coding and agent workflows via Codex — requires access to GPT 6.2 Sol',
    efforts: CODEX_ULTRA_EFFORTS,
  },
  {
    model: 'gpt-6-astra',
    label: 'OpenAI GPT 6 Astra',
    provider: 'openai',
    agentTool: 'codex',
    note: 'GPT-6 Astra via Codex CLI — low, medium, high, xhigh, max and ultra effort',
    efforts: CODEX_ULTRA_EFFORTS,
  },
  {
    // Levels: `model/list` of Codex 0.177.4, asked 2026-12-24.
    model: 'gpt-6.1-sol',
    label: 'OpenAI GPT 6.1 Sol',
    provider: 'openai',
    agentTool: 'codex',
    note: 'Near-Astra coding model via Codex CLI',
    efforts: CODEX_ULTRA_EFFORTS,
  },
  // GPT-6.1 Terra, GPT-6 Sol and GPT-6 Luna are listed by Codex 0.161.0.
  {
    // Levels: `model/list` of Codex 0.177.4, asked 2026-12-24.
    model: 'gpt-6.1-terra',
    label: 'OpenAI GPT 6.1 Terra',
    provider: 'openai',
    agentTool: 'codex',
    note: 'Fast, efficient model for visual reasoning and computer use via Codex CLI — needs Codex CLI 0.159.0 or newer',
    efforts: CODEX_ULTRA_EFFORTS,
  },
  {
    model: 'gpt-6-sol',
    label: 'OpenAI GPT 6 Sol',
    provider: 'openai',
    agentTool: 'codex',
    note: 'Earlier Sol model for coding and everyday work via Codex CLI',
    efforts: CODEX_ULTRA_EFFORTS,
  },
  {
    model: 'gpt-6-luna',
    label: 'OpenAI GPT 6 Luna',
    provider: 'openai',
    agentTool: 'codex',
    note: 'Fast, low-cost model for focused, high-volume tasks via Codex CLI',
    efforts: CODEX_EFFORTS,
  },
  {
    model: 'gpt-5.6-luna',
    label: 'OpenAI GPT 5.6 Luna',
    provider: 'openai',
    agentTool: 'codex',
    note: 'Lowest-cost coding variant via Codex CLI',
    efforts: CODEX_EFFORTS,
  },
  {
    model: 'claude-sonnet-5',
    label: 'Claude Sonnet 5',
    provider: 'anthropic',
    agentTool: 'claude-code',
    note: 'Anthropic model via Claude Code',
    efforts: CLAUDE_CODE_EFFORTS,
  },
  {
    model: 'claude-sonnet-5-5',
    label: 'Claude Sonnet 5.5',
    provider: 'anthropic',
    agentTool: 'claude-code',
    note: '1M-context Anthropic model via Claude Code',
    efforts: CLAUDE_CODE_EFFORTS,
  },
  {
    model: 'claude-sonnet-5-6',
    label: 'Claude Sonnet 5.6',
    provider: 'anthropic',
    agentTool: 'claude-code',
    note: '1M-context Anthropic model via Claude Code',
    efforts: CLAUDE_CODE_EFFORTS,
  },
  {
    // No levels: https://code.claude.com/docs/en/model-config, checked 2026-12-24.
    model: 'claude-haiku-4-5-20251001',
    label: 'Claude Haiku 4.5',
    provider: 'anthropic',
    agentTool: 'claude-code',
    note: 'Version-pinned fast Anthropic model via Claude Code',
    efforts: [],
  },
  {
    model: 'claude-haiku-5-5',
    label: 'Claude Haiku 5.5',
    provider: 'anthropic',
    agentTool: 'claude-code',
    note: 'Fast 1M-context Anthropic model via Claude Code',
    efforts: CLAUDE_CODE_EFFORTS,
  },

  // ---------------------------------------------------------------------
  // Kimi (Moonshot AI) — the cross-provider rungs.
  //
  // WHY THEY SAY `claude-code`. Moonshot serves an Anthropic-wire-compatible
  // surface at api.moonshot.ai/anthropic, so these run on the SAME binary as
  // the Anthropic rows above: `claude --model kimi-k3`. The redirect
  // is `API_KEY_BACKEND_ROUTING.kimi` in the execution package, which sets
  // ANTHROPIC_BASE_URL and ANTHROPIC_AUTH_TOKEN for the session.
  //
  // THE REDIRECT IS PER MODEL. `apiKeyBackendForModel` applies it only to the
  // rows below (`provider: 'moonshot'`), so a Kimi row runs on the member's
  // Kimi key and the Anthropic rows above keep running on their Anthropic
  // login whether or not a Kimi key is connected. A Kimi row launched by a
  // member with no Kimi key is refused at spawn, naming the key. The catalog
  // cannot see credential state (a per-member fact), so each `note` says which
  // key the row needs, and the picker renders the note.
  //
  // EFFORT. Moonshot's Responses API takes `reasoning.effort`, and the direct
  // provider runner (chat and sessions) sends it, so each Kimi row offers the
  // stops Moonshot accepted when measured (see below).
  //
  // THESE IDS ROT. The four K2 rows this replaces (`kimi-k2-thinking`,
  // `-thinking-turbo`, `kimi-k2-turbo-preview`, `kimi-k2-0905-preview`) were
  // discontinued with the whole K2 series on 2026-05-25, and every launch on
  // them had been failing at the provider since — unnoticed here, because these
  // rows only ever run on a member's own key. Check
  // platform.kimi.ai/docs/models rather than assuming a once-correct id is
  // still served.
  //
  // EVERY ROW BELOW WAS MEASURED ON 2026-12-15 with a real member key against the
  // provider's own Responses API (the route chat and sessions use for these
  // providers): each model answered, completed a function-tool round trip, and
  // took the efforts listed. A row with a source of its own was corrected since:
  // accepting a level is not the same as having it. Moonshot accepts low|medium|high|xhigh on
  // all six Kimi models and refuses `minimal`; xAI takes efforts on Grok 4.3-4.7
  // and refuses the parameter outright on the two Grok 4.20 rows. Not offered:
  // `grok-4.20-multi-agent-0309` (client-side tools need xAI beta access) and
  // the grok-imagine image/video models (not chat models).
  {
    // Levels: https://platform.kimi.ai/docs/guide/use-reasoning-effort.md, checked 2026-12-24. The page covers this Kimi model only.
    model: 'kimi-k3.1-pro',
    label: 'Kimi K3.1 Pro',
    provider: 'moonshot',
    agentTool: 'claude-code',
    note: "Moonshot's newest flagship, 1M context, vision and reasoning, on Moonshot's own API with your Kimi key (Settings → Agent logins)",
    efforts: ['low', 'high', 'max'],
  },
  {
    model: 'kimi-k3.1-pro-highspeed',
    label: 'Kimi K3.1 Pro Highspeed',
    provider: 'moonshot',
    agentTool: 'claude-code',
    note: "K3.1 Pro on faster serving, 1M context, vision and reasoning, on Moonshot's own API with your Kimi key (Settings → Agent logins)",
    efforts: KIMI_EFFORTS,
  },
  {
    model: 'kimi-k3',
    label: 'Kimi K3',
    provider: 'moonshot',
    agentTool: 'claude-code',
    note: "1M context, vision and reasoning, on Moonshot's own API with your Kimi key (Settings → Agent logins)",
    efforts: KIMI_EFFORTS,
  },
  {
    model: 'kimi-k2.7-code',
    label: 'Kimi K2.7 Code',
    provider: 'moonshot',
    agentTool: 'claude-code',
    note: "Coding model, 256k context, vision and reasoning, on Moonshot's own API with your Kimi key (Settings → Agent logins)",
    efforts: KIMI_EFFORTS,
  },
  {
    model: 'kimi-k2.7-code-highspeed',
    label: 'Kimi K2.7 Code Highspeed',
    provider: 'moonshot',
    agentTool: 'claude-code',
    note: "K2.7 Code on faster serving, 256k context, vision and reasoning, on Moonshot's own API with your Kimi key (Settings → Agent logins)",
    efforts: KIMI_EFFORTS,
  },
  {
    model: 'kimi-k2.6',
    label: 'Kimi K2.6',
    provider: 'moonshot',
    agentTool: 'claude-code',
    note: "General model, 256k context, vision and reasoning, on Moonshot's own API with your Kimi key (Settings → Agent logins)",
    efforts: KIMI_EFFORTS,
  },

  {
    model: 'grok-4.7',
    label: 'Grok 4.7',
    provider: 'grok',
    agentTool: 'codex',
    note: 'Grok 4.7 on xAI\'s own API with your Grok key (Settings → Agent logins)',
    efforts: GROK_EFFORTS,
  },
  {
    model: 'grok-4.6',
    label: 'Grok 4.6',
    provider: 'grok',
    agentTool: 'codex',
    note: 'Grok 4.6 on xAI\'s own API with your Grok key (Settings → Agent logins)',
    efforts: GROK_EFFORTS,
  },
  {
    // Levels: https://docs.grok.com/docs/guides/reasoning, checked 2026-12-24. It runs `xhigh` as `high`.
    model: 'grok-4.5',
    label: 'Grok 4.5',
    provider: 'grok',
    agentTool: 'codex',
    note: 'Grok 4.5 on xAI\'s own API with your Grok key (Settings → Agent logins)',
    efforts: ['low', 'medium', 'high'],
  },
  {
    // Levels: https://docs.grok.com/docs/guides/reasoning, checked 2026-12-24.
    model: 'grok-4.3',
    label: 'Grok 4.3',
    provider: 'grok',
    agentTool: 'codex',
    note: 'Grok 4.3 on xAI\'s own API with your Grok key (Settings → Agent logins)',
    efforts: ['low', 'medium'],
  },
  {
    model: 'grok-4.20-0309-reasoning',
    label: 'Grok 4.20 Reasoning',
    provider: 'grok',
    agentTool: 'codex',
    note: 'xAI reasoning model; xAI fixes its reasoning depth on xAI\'s own API with your Grok key (Settings → Agent logins)',
    efforts: [],
  },
  {
    model: 'grok-4.20-0309-non-reasoning',
    label: 'Grok 4.20 Non-reasoning',
    provider: 'grok',
    agentTool: 'codex',
    note: 'xAI fast model without reasoning on xAI\'s own API with your Grok key (Settings → Agent logins)',
    efforts: [],
  },

  // Stable slugs listed by agy models, with the default medium effort pinned.
  {
    model: 'gemini-4-hydrogen-medium',
    label: 'Gemini 4 Hydrogen',
    provider: 'antigravity',
    agentTool: 'antigravity',
    note: 'Google Antigravity CLI model available on all plans',
    efforts: ['low', 'medium', 'high', 'xhigh'],
  },
  {
    model: 'gemini-4-neon-medium',
    label: 'Gemini 4 Neon',
    provider: 'antigravity',
    agentTool: 'antigravity',
    note: 'Google Antigravity CLI model requiring an eligible paid plan',
    efforts: ['low', 'medium', 'high', 'xhigh'],
  },
  {
    model: 'gemini-4-carbon-medium',
    label: 'Gemini 4 Carbon',
    provider: 'antigravity',
    agentTool: 'antigravity',
    note: 'Google Antigravity CLI model requiring an eligible paid plan',
    efforts: ['low', 'medium', 'high'],
  },
  {
    // Listed by `agy models` on 1.6.1 (2026-12-19) as gemini-helium-{low,medium,high,xhigh}; no `4-` in the slug.
    model: 'gemini-helium-medium',
    label: 'Gemini Helium',
    provider: 'antigravity',
    agentTool: 'antigravity',
    note: 'Google Antigravity CLI model',
    efforts: ['low', 'medium', 'high', 'xhigh'],
  },
  {
    model: 'deepseek-v4-flash',
    label: 'DeepSeek V4 Flash',
    provider: 'deepseek',
    agentTool: 'deepseek',
    note: 'DeepSeek Harness with a personal DeepSeek API key',
    efforts: ['low', 'high', 'max'],
  },
  {
    model: 'deepseek-v4-pro',
    label: 'DeepSeek V4 Pro',
    provider: 'deepseek',
    agentTool: 'deepseek',
    note: 'DeepSeek Harness with a personal DeepSeek API key',
    efforts: ['low', 'high', 'max'],
  },
] as const satisfies readonly LaunchModelCatalogEntry[];

// Existing sessions and chats still need their original provider and model metadata.
const RETIRED_LAUNCH_MODELS = [
  {
    // OpenAI retired it on 2026-12-23 and names the replacement: https://learn.chatgpt.com/docs/models, checked 2026-12-24.
    model: 'gpt-5.6-sol',
    label: 'OpenAI GPT 5.6',
    provider: 'openai',
    agentTool: 'codex',
    note: 'Sol coding variant via Codex CLI',
    replacedBy: 'gpt-6.2-sol',
    efforts: CODEX_EFFORTS,
  },
  {
    // OpenAI retired it on 2026-12-23 and names the replacement: https://learn.chatgpt.com/docs/models, checked 2026-12-24.
    model: 'gpt-5.6-terra',
    label: 'OpenAI GPT 5.6 Terra',
    provider: 'openai',
    agentTool: 'codex',
    note: 'Balanced coding variant via Codex CLI',
    replacedBy: 'gpt-6.1-terra',
    efforts: CODEX_EFFORTS,
  },
  {
    model: 'openai/gpt-oss-120b',
    label: 'GPT-OSS 120B (Groq)',
    provider: 'groq',
    agentTool: 'codex',
    note: 'OpenAI open-weight 120B on Groq — runs on your own Groq key',
    efforts: GROQ_GPT_OSS_EFFORTS,
  },
  {
    model: 'openai/gpt-oss-20b',
    label: 'GPT-OSS 20B (Groq)',
    provider: 'groq',
    agentTool: 'codex',
    note: 'Smallest open-weight rung, for cheap mechanical work — runs on your own Groq key',
    efforts: GROQ_GPT_OSS_EFFORTS,
  },
  {
    model: 'llama-3.3-70b-versatile',
    label: 'Llama 3.3 70B (Groq)',
    provider: 'groq',
    agentTool: 'codex',
    note: 'Meta Llama 3.3 70B on Groq — runs on your own Groq key',
    efforts: [],
  },
] as const satisfies readonly LaunchModelCatalogEntry[];

/** Effort stops for a catalog model; `[]` for a model the catalog does not know. */
export function launchModelEfforts(model: string | null | undefined): readonly LaunchModelEffort[] {
  return launchModel(model)?.efforts ?? [];
}

/**
 * The level a turn runs on when its chat was saved with one the model no longer
 * has: the highest one below it, else the model's lowest. Null for a model
 * without levels. A model nobody here lists is not judged.
 */
export function fitLaunchModelEffort(model: string, wanted: string | null): string | null {
  const entry = storedLaunchModel(model);
  if (wanted === null || !entry || entry.efforts.some((stop) => stop === wanted)) return wanted;
  const ladder: readonly string[] = CODEX_ULTRA_EFFORTS;
  return entry.efforts.filter((stop) => ladder.indexOf(stop) < ladder.indexOf(wanted)).at(-1) ?? entry.efforts[0] ?? null;
}

export function launchModel(model: string | null | undefined): LaunchModelCatalogEntry | undefined {
  return LAUNCH_MODEL_CATALOG.find((entry) => entry.model === model);
}

/** Look up a model already recorded in a chat, persona or session. */
export function storedLaunchModel(model: string | null | undefined): LaunchModelCatalogEntry | undefined {
  return launchModel(model) ?? RETIRED_LAUNCH_MODELS.find((entry) => entry.model === model);
}

/**
 * Whose model it is, for showing it. An id the catalog dropped or never listed goes by
 * its family: every other `kimi-` is Moonshot's, so `kimi-k2-thinking` is too. That is a
 * guess, so no launch and no key may depend on it: those ask `storedLaunchModel`.
 */
export function launchModelProvider(model: string | null | undefined): LaunchModelCatalogEntry['provider'] | null {
  const family = (id: string | null | undefined) => id?.split('-')[0];
  const entry = storedLaunchModel(model) ?? LAUNCH_MODEL_CATALOG.find((known) => family(known.model) === family(model));
  return entry?.provider ?? null;
}
