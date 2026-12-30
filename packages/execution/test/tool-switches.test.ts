/**
 * A teammate that goes without a tool (`capabilities.launch.toolsOff`) starts
 * without it, in every posture, and is not started at all where its agent
 * program could not hold the switch.
 */
import { describe, expect, it } from 'vitest';

import { LAUNCH_MODEL_CATALOG, toolSwitchesHeldBy } from '@tm8/contract';

import { buildAgentCommand, buildCodexArgs, resolveLaunchConfig, type SpawnContext, type SpawnRequest } from '../src/index.js';
import { directApiSessionProvider } from '../src/spawn/manifest.js';

const REQUEST: SpawnRequest = { spaceId: 'space-1', teamMemberId: 'tm-1' };
const context = (toolsOff: string[] | null, agentTool: string, model: string): SpawnContext => ({
  spaceId: 'space-1', project: null, tasks: [],
  teamMember: {
    id: 'tm-1', name: 'Draco', role: 'r', identity: 'i', memories: [], model, agentTool, mode: 'worker',
    permissionMode: null, avatar: null, capabilities: toolsOff ? { launch: { toolsOff } } : {}, commandPermissions: {},
  },
});
const claude = (off: string[] | null, request: Partial<SpawnRequest> = {}) =>
  resolveLaunchConfig({ ...REQUEST, ...request }, context(off, 'claude-code', 'claude-opus-5'), {});
const codex = (off: string[] | null) => resolveLaunchConfig(REQUEST, context(off, 'codex', 'gpt-6.1-sol'), {});
const deny = (command: string): string[] => {
  const found = /--settings '(.*?)'(?: |$)/.exec(command);
  return found ? JSON.parse(found[1]!).permissions?.deny ?? [] : [];
};

describe('tool switches at launch', () => {
  it.each(['fullAccess', 'auto', 'plan'] as const)('Claude in %s is told to leave the tools out', (accessMode) => {
    const command = buildAgentCommand(claude(['edit', 'web', 'helpers'], { accessMode }), {}, {});
    expect(deny(command)).toEqual(['Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Agent', 'Task', 'Workflow']);
  });

  it('Codex is told in its own settings', () => {
    const args = buildCodexArgs(codex(['web', 'helpers']));
    expect(args).toEqual(expect.arrayContaining(['web_search="disabled"', 'features.multi_agent=false', 'features.multi_agent_v2=false']));
  });

  it('changes nothing for a teammate with every tool', () => {
    expect(claude(null)).not.toHaveProperty('toolsOff');
    expect(deny(buildAgentCommand(claude(null), {}, {}))).toEqual([]);
    expect(buildCodexArgs(codex(null)).join(' ')).not.toMatch(/web_search|multi_agent/);
  });

  it('refuses a launch that could not hold a switch, and names it', () => {
    expect(() => codex(['edit'])).toThrow(/goes without changing files, and codex/);
    expect(() => resolveLaunchConfig(REQUEST, context(['web'], 'antigravity', 'gemini-3-pro'), {})).toThrow(/the web/);
    // A model on its vendor's own API brings that vendor's web search.
    const vendors = LAUNCH_MODEL_CATALOG.filter((entry) => directApiSessionProvider(entry, {}) !== null);
    expect(vendors.length).toBeGreaterThan(0);
    for (const entry of LAUNCH_MODEL_CATALOG) {
      if (vendors.includes(entry)) expect([entry.model, toolSwitchesHeldBy(entry.agentTool, entry.model)]).toEqual([entry.model, []]);
    }
    // An operator's wrapper is a command line of its own.
    expect(() => resolveLaunchConfig(REQUEST, context(['web'], 'claude-code', 'claude-opus-5'), { TM8_AGENT_CMD: 'my-agent' })).toThrow(/the web/);
  });
});
