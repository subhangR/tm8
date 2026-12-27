// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { LAUNCH_MODEL_CATALOG } from '@tm8/contract';
import { describe, expect, it } from 'vitest';
import { AgentToolIcon, agentToolKind } from './AgentToolIcon';

describe('AgentToolIcon', () => {
  it('follows the company of the model, not the tool that runs it', () => {
    // Grok runs on Codex and Kimi on Claude Code: by the tool, one looked like GPT and the other like Claude.
    expect(agentToolKind({ model: 'grok-4.7', tool: 'codex' })).toBe('grok');
    expect(agentToolKind({ model: 'gpt-6.2-sol', tool: 'codex' })).toBe('codex');
    expect(agentToolKind({ model: 'kimi-k3.1-pro', tool: 'claude-code' })).toBe('kimi');
    expect(agentToolKind({ model: 'claude-opus-5-6', tool: 'claude-code' })).toBe('claude');
    // An id the catalog dropped, as old sessions carry it.
    expect(agentToolKind({ model: 'kimi-k2-thinking', tool: 'claude-code' })).toBe('kimi');
  });

  it('draws every offered model as an SVG mark, and no two companies alike', () => {
    const drawn = new Map<string, string>();
    for (const { model, provider, agentTool } of LAUNCH_MODEL_CATALOG) {
      const { container } = render(<AgentToolIcon model={model} tool={agentTool} size={22} />);
      const svg = container.querySelector('svg');
      expect(svg?.getAttribute('width'), model).toBe('22');
      expect(svg?.getAttribute('aria-hidden'), model).toBe('true');
      expect(container.textContent, model).toBe('');
      drawn.set(provider, svg!.innerHTML);
    }
    expect(new Set(drawn.values()).size).toBe(drawn.size);
  });

  it('asks the tool when the model is not on record or nobody knows it, and a terminal is never an agent', () => {
    expect(agentToolKind({ model: null, tool: 'claude-code' })).toBe('claude');
    expect(agentToolKind({ model: 'sonnet', tool: 'claude-code' })).toBe('claude');
    expect(agentToolKind({ model: null, tool: 'Codex' })).toBe('codex');
    expect(agentToolKind({ model: null, tool: 'antigravity' })).toBe('antigravity');
    expect(agentToolKind({ model: null, tool: null })).toBe('agent');
    expect(agentToolKind({ model: 'grok-4.7', tool: 'codex', shell: true })).toBe('shell');
    expect(render(<AgentToolIcon model={null} tool="hermes" />).container.textContent).toBe('✣');
    expect(render(<AgentToolIcon model={null} tool={null} />).container.textContent).toBe('✦');
  });
});
