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
 * Claude Code takes `--effort low|medium|high|max`; Codex takes
 * `-c model_reasoning_effort=` with `xhigh` in between and, for GPT-6 Astra,
 * `ultra` on top. The composer's model popover renders its effort dial over
 * THIS list and disables the control with a reason for a model whose list is
 * empty — so a stop the tool would reject is never offered at compose time.
 */
export type LaunchModelEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra';

export const CLAUDE_CODE_EFFORTS = ['low', 'medium', 'high', 'max'] as const satisfies readonly LaunchModelEffort[];
export const CODEX_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const satisfies readonly LaunchModelEffort[];
export const CODEX_ULTRA_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const satisfies readonly LaunchModelEffort[];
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
   * on it: `apiKeyBackendForModel` in `@tm8/execution` sends a `moonshot` row
   * to the member's Kimi key and a `groq` row to their Groq key, and every
   * other row to the tool's native login. The UI's own catalog widens it to a
   * free string so a browser-added model can name a vendor nobody here listed;
   * such a model is not in this catalog and runs on the native login.
   */
  readonly provider: 'anthropic' | 'openai' | 'moonshot' | 'groq' | 'antigravity';
  readonly agentTool: 'claude-code' | 'codex' | 'antigravity';
  readonly note: string;
  /** Effort stops this model accepts, ascending. Empty = effort not tunable. */
  readonly efforts: readonly LaunchModelEffort[];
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
    model: 'gpt-6.3-astra',
    label: 'OpenAI GPT 6.3 Astra',
    provider: 'openai',
    agentTool: 'codex',
    note: 'Complex coding, design and research via Codex — requires access to GPT 6.3 Astra',
    efforts: CODEX_EFFORTS,
  },
  {
    model: 'gpt-6.2-astra',
    label: 'OpenAI GPT 6.2 Astra',
    provider: 'openai',
    agentTool: 'codex',
    note: 'Coding, computer use and document editing via Codex — requires access to GPT 6.2 Astra',
    efforts: CODEX_EFFORTS,
  },
  {
    model: 'gpt-6.2-sol',
    label: 'OpenAI GPT 6.2 Sol',
    provider: 'openai',
    agentTool: 'codex',
    note: 'Everyday coding and agent workflows via Codex — requires access to GPT 6.2 Sol',
    efforts: CODEX_EFFORTS,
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
    model: 'gpt-6.1-sol',
    label: 'OpenAI GPT 6.1 Sol',
    provider: 'openai',
    agentTool: 'codex',
    note: 'Near-Astra coding model via Codex CLI',
    efforts: CODEX_EFFORTS,
  },
  // GPT-6.1 Terra, GPT-6 Sol and GPT-6 Luna are listed by Codex 0.161.0.
  {
    model: 'gpt-6.1-terra',
    label: 'OpenAI GPT 6.1 Terra',
    provider: 'openai',
    agentTool: 'codex',
    note: 'Fast, efficient model for visual reasoning and computer use via Codex CLI — needs Codex CLI 0.159.0 or newer',
    efforts: CODEX_EFFORTS,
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
    model: 'gpt-5.6-sol',
    label: 'OpenAI GPT 5.6',
    provider: 'openai',
    agentTool: 'codex',
    note: 'Sol coding variant via Codex CLI',
    efforts: CODEX_EFFORTS,
  },
  {
    model: 'gpt-5.6-terra',
    label: 'OpenAI GPT 5.6 Terra',
    provider: 'openai',
    agentTool: 'codex',
    note: 'Balanced coding variant via Codex CLI',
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
    model: 'claude-haiku-4-5-20251001',
    label: 'Claude Haiku 4.5',
    provider: 'anthropic',
    agentTool: 'claude-code',
    note: 'Version-pinned fast Anthropic model via Claude Code',
    efforts: CLAUDE_CODE_EFFORTS,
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
  // EFFORT IS EMPTY, not merely unspecified. Claude Code's `--effort` maps to
  // Anthropic's extended-thinking budget; Moonshot's models decide their own,
  // and Moonshot documents no reasoning-effort parameter for any of them. An
  // empty list makes the composer draw the dial disabled with "has one fixed
  // effort level" rather than offering four stops the backend would ignore.
  //
  // THESE IDS ROT. The four K2 rows this replaces (`kimi-k2-thinking`,
  // `-thinking-turbo`, `kimi-k2-turbo-preview`, `kimi-k2-0905-preview`) were
  // discontinued with the whole K2 series on 2026-05-25, and every launch on
  // them had been failing at the provider since — unnoticed here, because these
  // rows only ever run on a member's own key. Check
  // platform.kimi.ai/docs/models rather than assuming a once-correct id is
  // still served.
  //
  // WHY ONLY TWO OF MOONSHOT'S FOUR CURRENT MODELS. `kimi-k2.7-code` and
  // `kimi-k2.7-code-highspeed` are live and are deliberately NOT offered: they
  // are reported to reject a request with thinking disabled, Moonshot documents
  // no reasoning-effort parameter we could use to guarantee the other mode, and
  // our Kimi rows send no effort at all. The two kept rows have no such
  // question — `kimi-k2.6` is documented for thinking AND non-thinking modes,
  // and `kimi-k3` is the model Moonshot's own Claude Code guide points at this
  // very endpoint. Re-test the K2.7 pair with a real key before adding them.
  {
    model: 'kimi-k3',
    label: 'Kimi K3',
    provider: 'moonshot',
    agentTool: 'claude-code',
    note: "Moonshot's flagship, 1M context and native vision — runs on your own Kimi key (Settings → Connections)",
    efforts: [],
  },
  {
    model: 'kimi-k2.6',
    label: 'Kimi K2.6',
    provider: 'moonshot',
    agentTool: 'claude-code',
    note: 'General model with thinking and non-thinking modes, 256k — runs on your own Kimi key (Settings → Connections)',
    efforts: [],
  },

  // ---------------------------------------------------------------------
  // Groq — the same cross-provider arrangement on the Codex side.
  //
  // `API_KEY_BACKEND_ROUTING.groq` points OPENAI_BASE_URL at
  // api.groq.com/openai/v1 for these rows only, so they run on the
  // Codex binary: `codex --model openai/gpt-oss-120b`. The same per-model
  // rule applies: only these rows use the Groq key, and the GPT rows above
  // keep running on the member's OpenAI login.
  //
  // THE MODEL IDS CARRY THEIR VENDOR PREFIX (`openai/`) because that is
  // literally what Groq's API expects; it is not decoration and must not be
  // tidied away. Note that `llama-3.3-70b-versatile` genuinely has no prefix —
  // that is Groq's own spelling, not an omission. An `openai/`-named row
  // running on the GROQ key is also the clearest statement of the per-model
  // rule above: routing follows who SERVES a model, not what its id is named
  // after.
  //
  // THESE IDS ROT, AND GROQ PUBLISHES THE DATES. Three rows here previously
  // named models Groq had already shut down: `moonshotai/kimi-k2-instruct-0905`
  // (2026-04-15), `qwen/qwen3-32b` (2026-07-17) and
  // `deepseek-r1-distill-llama-70b` (2025-10-02). They are removed rather than
  // repointed: Groq no longer serves ANY Moonshot or DeepSeek model, and its
  // suggested replacement for all three is `openai/gpt-oss-120b`, already a row
  // here. Check console.groq.com/docs/deprecations before trusting a row.
  //
  // ONLY GROQ'S *PRODUCTION* MODELS BELONG HERE. Groq says preview models
  // "should not be used in production environments" and "may be discontinued at
  // short notice" — which is exactly the failure this catalog just suffered. So
  // `qwen/qwen3.8-27b`, `minimaxai/minimax-m2.7` and `meta-models/muse-spark-open`
  // are live, tool-use capable and still deliberately absent. `muse-spark-open`
  // is the only model on Groq that accepts `xhigh` effort, which is the one
  // thing worth revisiting if it is ever promoted to production.
  // `llama-3.1-8b-instant` IS production and simply not offered yet.
  {
    model: 'openai/gpt-oss-120b',
    label: 'GPT-OSS 120B (Groq)',
    provider: 'groq',
    agentTool: 'codex',
    note: 'OpenAI open-weight 120B on Groq — runs on your own Groq key (Settings → Connections)',
    efforts: GROQ_GPT_OSS_EFFORTS,
  },
  {
    model: 'openai/gpt-oss-20b',
    label: 'GPT-OSS 20B (Groq)',
    provider: 'groq',
    agentTool: 'codex',
    note: 'Smallest open-weight rung, for cheap mechanical work — runs on your own Groq key (Settings → Connections)',
    efforts: GROQ_GPT_OSS_EFFORTS,
  },
  {
    model: 'llama-3.3-70b-versatile',
    label: 'Llama 3.3 70B (Groq)',
    provider: 'groq',
    agentTool: 'codex',
    note: 'Meta Llama 3.3 70B on Groq — runs on your own Groq key (Settings → Connections)',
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
] as const satisfies readonly LaunchModelCatalogEntry[];

/** Effort stops for a catalog model; `[]` for a model the catalog does not know. */
export function launchModelEfforts(model: string | null | undefined): readonly LaunchModelEffort[] {
  return launchModel(model)?.efforts ?? [];
}

export function launchModel(model: string | null | undefined): LaunchModelCatalogEntry | undefined {
  return LAUNCH_MODEL_CATALOG.find((entry) => entry.model === model);
}
