import type { ChatMode } from '@tm8/contract';

export type ToolPermission = 'allow' | 'ask' | 'deny';

export const CHAT_MODES: readonly ChatMode[] = ['ask', 'explain', 'plan', 'build', 'orchestrate', 'craft'];

export const DIRECT_TOOL_NAMES = [
  // search (docs/features/search/DESIGN.md §13.2) is listed first because it is
  // the tool to reach for first: one ranked lookup across the whole Space.
  'search',
  'repo_read_file', 'repo_glob', 'repo_grep',
  'repo_write', 'repo_edit', 'repo_multi_edit',
  // session_list is DIRECT for the reason the transcript tools are: "which
  // sessions are running, and who launched them" is asked in a loop while a
  // coordinator waits, and the answer is a typed row per session — process,
  // work, who, launcher — not a `collections.query` body to assemble.
  'session_list',
  'session_transcript', 'session_tail', 'session_followup', 'session_stop',
  'explain_diagram', 'explain_graph', 'explain_code', 'file_create', 'explain_asset',
  // form_create (FORMS-DESIGN §9) is direct so the question list is a TYPED
  // schema the model fills in, checked against the contract registry before
  // any call, rather than a free-form `tm8_act` body it learns by rejection.
  'form_create', 'doc_create', 'doc_update', 'artifact_create',
  'web_fetch', 'web_search',
  'memory_write', 'memory_search',
  'git_branch', 'git_status', 'git_diff', 'git_pr',
  // Containers (TM8-CONTAINERS-DESIGN §14.1). DIRECT rather than `tm8_act`
  // guides because agents call these in tight loops and need TYPED results —
  // a screenshot as an image block, an exit code as a number — not a template
  // to fill in. Every other containers.* operation stays a guide row.
  'python_run', 'skill_catalog',
  'container_computer', 'container_run', 'container_screenshot',
] as const;

export type DirectToolName = (typeof DIRECT_TOOL_NAMES)[number];

/**
 * Central mode policy — now fully unified.
 *
 * A chat mode states INTENT, not permission — except PLAN, which is read-only
 * (see PLAN IS READ-ONLY below). Every other mode carries the SAME full
 * tool surface — repository reads/edits, web, the whole tm8 graph including
 * mutation and delegation, docs, artifacts, memory, git, and the `explain_*`
 * inline presentation tools — so no mode is crippled by its own label. What
 * separates the modes is the system prompt (`chatSystemPrompt`), which says how
 * to work, not what may be touched.
 *
 * The last two carve-outs are gone:
 *
 * - `repo_bash` (Build-only, and it failed closed even there because a headless
 *   provider cannot settle an approval) is removed entirely; Claude's native
 *   Bash covers shell work under the runtime's own permission posture.
 * - The `explain_*` presentation tools were Explain's alone; they are now
 *   allowed in every mode, so Plan can draw an inline diagram just as Explain
 *   can. They remain a rendering contract, not a new capability — every mode
 *   already had the durable equivalents (doc_create/doc_update, artifact_create).
 *
 * The `operation` argument is retained for interface stability (the router still
 * calls through this one entry point) but no mode narrows anything any more, so
 * every tool in every mode resolves to `allow`.
 *
 * ---
 *
 * SINCE 276, THIS `allow` IS LOAD-BEARING FOR A SECOND REASON. The composer can
 * now change a chat's mode MID-CONVERSATION: the pick rides one turn as
 * `messages.requested_chat_mode` (153) -> `chat_turns.mode` (154) and reaches the
 * agent as that turn's `[mode: x]` envelope line. Nothing is respawned, and that
 * is only safe because the mode's two SPAWN-TIME consumers are both mode-blind
 * today:
 *
 *   - `TM8_CHAT_MODE` (compose.ts) is stamped into the child's env at spawn and
 *     parsed back here by `parseChatMode` (env.ts) — so a running child's MCP
 *     mode is forever the mode it LAUNCHED with, not the mode of the turn it is
 *     currently answering.
 *   - the provider's `--allowedTools` list is computed once, at spawn, from
 *     `exposedToolNames(launchMode, …)` in `chatProviderToolPolicy`.
 *
 * Both reduce to the identity while this function returns `allow` unconditionally,
 * which is why a per-turn switch is complete without a restart. NARROW A MODE HERE
 * AND YOU BREAK THAT: the envelope line would tell the agent to `build` while the
 * env var and the argv still carried `ask`'s tool surface — instructed to do one
 * job holding another's tools, with no error anywhere. Whoever re-introduces a
 * per-mode narrowing owns making the switch respawn (as a model change does, via
 * `ensureRuntime` + resume) or refusing the mid-chat switch for that mode.
 */
/**
 * PLAN IS READ-ONLY (2026-12-17). Every other mode keeps the whole surface and
 * states intent only. Plan is the one exception: a plan turn may read anything
 * and write its plan (docs, artifacts, forms, inline explain_* renders), but it
 * cannot edit the repository, run code, change the graph, delegate, steer a
 * session, post messages, or touch git refs.
 *
 * This keeps the per-turn switch above honest because the two spawn-time
 * consumers now follow the switch across the plan boundary. A live runtime is
 * reused only while "plan or not plan" is unchanged; crossing it relaunches and
 * resumes the native session. The legacy port compares it in
 * `ensureRuntime`. The fenced port gets a new tool policy hash, so it starts a
 * new generation. Switching between the other modes still costs nothing.
 */
export const PLAN_DENIED_DIRECT_TOOLS: ReadonlySet<string> = new Set([
  'repo_write', 'repo_edit', 'repo_multi_edit',
  'session_followup', 'session_stop',
  'file_create', 'memory_write',
  'git_branch', 'git_pr',
  'python_run', 'container_computer', 'container_run',
]);

/** Graph groups a plan turn may not call at all: commands and delegation. */
export const PLAN_DENIED_GROUPS: ReadonlySet<string> = new Set(['tm8_act', 'tm8_delegate']);

/** Operations refused inside an otherwise allowed group during a plan turn. */
export const PLAN_DENIED_OPERATIONS: ReadonlySet<string> = new Set(['messages.post']);

/** Whether this mode runs with the read-only plan surface. */
export function isReadOnlyMode(mode: ChatMode): boolean {
  return mode === 'plan';
}

export function toolPermission(mode: ChatMode, tool: string, operation?: string): ToolPermission {
  if (!isReadOnlyMode(mode)) return 'allow';
  if (PLAN_DENIED_DIRECT_TOOLS.has(tool) || PLAN_DENIED_GROUPS.has(tool)) return 'deny';
  if (operation && PLAN_DENIED_OPERATIONS.has(operation)) return 'deny';
  return 'allow';
}

export function exposedToolNames(mode: ChatMode, names: readonly string[]): string[] {
  // The identity filter in every mode but plan, which drops its denied tools.
  return names.filter((name) => toolPermission(mode, name) === 'allow');
}

export function parseChatMode(raw: string | undefined): ChatMode {
  const mode = raw?.trim().toLowerCase();
  return CHAT_MODES.includes(mode as ChatMode) ? mode as ChatMode : 'ask';
}
