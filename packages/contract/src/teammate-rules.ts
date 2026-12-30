/**
 * A TEAMMATE'S RULES: who may change its memories, and which tools it goes
 * without. Both are kept in the teammate's `capabilities`, so they travel with
 * every read and write a teammate already has:
 *
 *   capabilities.memory.rule        MemoryRule
 *   capabilities.launch.toolsOff    ToolSwitch[]
 *
 * Migration 513 checks the words and holds the memory rule in the database; the
 * launch holds the tool switches. A rule is the teammate's own. It does not come
 * down from the teammate it builds on, as memories and skills do.
 */
import { storedLaunchModel } from './launch-models.js';

/**
 * - `self`: an agent may change what this teammate remembers. What an unset
 *   rule means, because it is what every teammate did before there were rules.
 * - `ask`: an agent's new memory waits as a suggestion until a person keeps it.
 * - `owner`: only a person changes what it remembers.
 */
export const MEMORY_RULES = ['self', 'ask', 'owner'] as const;
export type MemoryRule = (typeof MEMORY_RULES)[number];

/** The edge a waiting suggestion is, beside `remembers` (513). */
export const SUGGESTED_MEMORY_EDGE = 'may_remember';

type Capabilities = Readonly<Record<string, unknown>> | null | undefined;

const bag = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** The rule as it was set, or null where nobody set one. */
export function statedMemoryRule(capabilities: Capabilities): MemoryRule | null {
  const rule = bag(bag(capabilities).memory).rule;
  return MEMORY_RULES.find((known) => known === rule) ?? null;
}

export function memoryRuleOf(capabilities: Capabilities): MemoryRule {
  return statedMemoryRule(capabilities) ?? 'self';
}

/**
 * What a switch takes away is the tool. Commands stay on, because an agent
 * reaches tm8 itself through them, and a command can still write a file or fetch
 * a page: this narrows what an agent reaches for, it does not confine it.
 *
 * - `edit`: the tools that change files.
 * - `web`: searching the web and reading pages.
 * - `helpers`: helper agents it starts inside its own session, unseen by tm8.
 */
export const TOOL_SWITCHES = ['edit', 'web', 'helpers'] as const;
export type ToolSwitch = (typeof TOOL_SWITCHES)[number];

/** The switched-off tools, in the vocabulary's own order. */
export function toolsOffOf(capabilities: Capabilities): ToolSwitch[] {
  const off = bag(bag(capabilities).launch).toolsOff;
  return Array.isArray(off) ? TOOL_SWITCHES.filter((tool) => off.includes(tool)) : [];
}

/**
 * Which switches each agent program can really hold. A launch on a program that
 * cannot hold one is refused: a switch that reads "off" and is not would be
 * worse than none.
 */
const HELD_BY: Readonly<Record<string, readonly ToolSwitch[]>> = {
  'claude-code': TOOL_SWITCHES,
  // Codex edits files through its shell, and its read-only sandbox also cuts the
  // session off from tm8 (docs/features/CODEX-COMMAND-NETWORK.md).
  codex: ['web', 'helpers'],
};

/** Models that run on their vendor's own API, whatever program they are filed under, with the vendor's tools. */
const OWN_TOOLS: ReadonlySet<string> = new Set(['grok', 'moonshot']);

export function toolSwitchesHeldBy(agentTool: string | null | undefined, model?: string | null): readonly ToolSwitch[] {
  if (OWN_TOOLS.has(storedLaunchModel(model)?.provider ?? '')) return [];
  return HELD_BY[agentTool ?? ''] ?? [];
}

const SAID: Readonly<Record<ToolSwitch, string>> = {
  edit: 'changing files', web: 'the web', helpers: 'helper agents',
};

/**
 * Why this launch cannot go ahead, or null when every switch holds. `held` is
 * the caller's to narrow: a program can run a model that brings its own tools.
 */
export function toolSwitchRefusal(
  off: readonly ToolSwitch[], agentTool: string, held: readonly ToolSwitch[] = toolSwitchesHeldBy(agentTool),
): string | null {
  const loose = off.filter((tool) => !held.includes(tool));
  if (loose.length === 0) return null;
  return `This teammate goes without ${loose.map((tool) => SAID[tool]).join(' and ')}, and ${agentTool} has no way to switch ${loose.length === 1 ? 'that' : 'those'} off with this model. Pick another model, or switch it back on for the teammate.`;
}
