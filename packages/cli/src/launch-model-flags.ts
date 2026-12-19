import { LAUNCH_MODEL_CATALOG, type LaunchModelCatalogEntry } from '@tm8/contract';
import { CliError, EXIT_USAGE } from './exit.js';

/**
 * `--model` / `--agent-tool` / `--reasoning-effort` on `tm8 session spawn`.
 *
 * The server already lets one spawn override the teammate's model and agent
 * tool (`resolveLaunchConfig`: request > persona), and derives the tool from a
 * catalog model on its own. What it cannot do is tell a caller that a model id
 * is misspelled: an unknown id with no tool silently launches on the
 * TEAMMATE's tool and dies inside the wrong CLI. So the CLI resolves the
 * flags against `LAUNCH_MODEL_CATALOG` first and refuses, naming the real ids,
 * anything it cannot place.
 */

/** Spellings people and agents actually use for a tool, mapped to the server's names. */
const AGENT_TOOL_ALIASES: Readonly<Record<string, string>> = {
  agy: 'antigravity',
  antigravity: 'antigravity',
  claude: 'claude-code',
  'claude-code': 'claude-code',
  anthropic: 'claude-code',
  codex: 'codex',
  openai: 'codex',
  deepseek: 'deepseek',
  dsh: 'deepseek',
};

export interface LaunchModelFlags {
  model?: string;
  agentTool?: string;
}

function catalogIds(entries: readonly LaunchModelCatalogEntry[]): string {
  return entries.map((e) => e.model).join(', ');
}

function hintFor(agentTool: string | undefined): string {
  const pool = LAUNCH_MODEL_CATALOG.filter((e) => agentTool === undefined || e.agentTool === agentTool);
  return `model ids${agentTool ? ` for ${agentTool}` : ''}: ${catalogIds(pool.length > 0 ? pool : LAUNCH_MODEL_CATALOG)}`;
}

export function normalizeAgentTool(raw: string): string {
  return AGENT_TOOL_ALIASES[raw.trim().toLowerCase()] ?? raw.trim();
}

/**
 * Exact catalog id first; otherwise a short name that names exactly one
 * catalog model: a dash segment of its id (`neon` → `gemini-4-neon-medium`)
 * or its label (`Gemini 4 Carbon`). Narrowed to the requested tool when one
 * was named. Ambiguous short names are refused with the candidates.
 */
export function findLaunchModel(raw: string, agentTool?: string): LaunchModelCatalogEntry | undefined {
  const exact = LAUNCH_MODEL_CATALOG.find((e) => e.model === raw);
  if (exact) return exact;
  const needle = raw.trim().toLowerCase();
  const pool = LAUNCH_MODEL_CATALOG.filter((e) => agentTool === undefined || e.agentTool === agentTool);
  const hits = pool.filter(
    (e) => e.model.toLowerCase() === needle
      || e.label.toLowerCase() === needle
      || e.model.toLowerCase().split('-').includes(needle),
  );
  if (hits.length > 1) {
    throw new CliError(`--model ${JSON.stringify(raw)} matches more than one model: ${catalogIds(hits)}`, EXIT_USAGE, {
      hint: 'pass the full model id',
    });
  }
  return hits[0];
}

export function resolveLaunchModelFlags(
  rawModel: string | undefined,
  rawAgentTool: string | undefined,
  reasoningEffort: string | undefined,
): LaunchModelFlags {
  const agentTool = rawAgentTool === undefined ? undefined : normalizeAgentTool(rawAgentTool);
  if (rawModel === undefined) return agentTool === undefined ? {} : { agentTool };

  const entry = findLaunchModel(rawModel, agentTool);
  if (entry === undefined) {
    // A model outside the catalog can still be real (a browser-added model, a
    // fresh release). Pass it through only when the caller also named the
    // tool, so it cannot fall back to the teammate's tool by accident.
    if (agentTool !== undefined) return { model: rawModel.trim(), agentTool };
    throw new CliError(`--model ${JSON.stringify(rawModel)} is not a model this node offers`, EXIT_USAGE, {
      hint: `${hintFor(undefined)} (or name the tool too with --agent-tool to pass an unlisted id through)`,
    });
  }
  if (agentTool !== undefined && agentTool !== entry.agentTool) {
    throw new CliError(
      `--model ${entry.model} runs on --agent-tool ${entry.agentTool}, not ${agentTool}`,
      EXIT_USAGE,
      { hint: `drop --agent-tool (the model picks its tool) or choose from ${hintFor(agentTool)}` },
    );
  }
  if (reasoningEffort !== undefined && !entry.efforts.some((stop) => stop === reasoningEffort)) {
    throw new CliError(
      `--model ${entry.model} does not take --reasoning-effort ${reasoningEffort}`,
      EXIT_USAGE,
      { hint: entry.efforts.length > 0 ? `it takes ${entry.efforts.join('|')}` : 'its effort is not tunable; omit --reasoning-effort' },
    );
  }
  return { model: entry.model, agentTool: entry.agentTool };
}
