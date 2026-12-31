import { describe, expect, it } from 'vitest';

import { memoryRuleOf, statedMemoryRule, toolSwitchRefusal, toolsOffOf } from '../src/index.js';

describe('a teammate’s rules, read off its capabilities', () => {
  it('an unset or unknown memory rule is what teammates always did', () => {
    for (const capabilities of [null, undefined, {}, { memory: 'ask' }, { memory: { rule: 'later' } }]) {
      expect(statedMemoryRule(capabilities as never)).toBeNull();
      expect(memoryRuleOf(capabilities as never)).toBe('self');
    }
    expect(memoryRuleOf({ memory: { rule: 'ask' } })).toBe('ask');
  });

  it('reads known switches once each, in one order', () => {
    expect(toolsOffOf({ launch: { toolsOff: ['web', 'edit', 'web', 'shell', 4] } })).toEqual(['edit', 'web']);
    expect(toolsOffOf({ launch: { toolsOff: 'web' } })).toEqual([]);
  });

  it('refuses only what the program cannot hold, by name', () => {
    expect(toolSwitchRefusal(['edit', 'web', 'helpers'], 'claude-code')).toBeNull();
    expect(toolSwitchRefusal(['web', 'helpers'], 'codex')).toBeNull();
    expect(toolSwitchRefusal([], 'antigravity')).toBeNull();
    expect(toolSwitchRefusal(['edit', 'web'], 'codex')).toContain('goes without changing files, and codex has no way');
    expect(toolSwitchRefusal(['edit', 'web'], 'antigravity')).toContain('changing files and the web');
    expect(toolSwitchRefusal(['web'], 'codex', [])).toContain('the web');
  });
});
