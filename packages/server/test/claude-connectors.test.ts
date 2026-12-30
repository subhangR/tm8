/** The list of a person's own claude.ai connectors: asked slowly, answered at once. */
import { describe, expect, it, vi } from 'vitest';
import { ClaudeConnectorsMemory, claudeConnectorRows } from '../src/launch/claude-connectors.js';

const login = { configDir: '/home/a', env: {} };
const gmail = { name: 'claude.ai Gmail', url: 'https://gmailmcp.googleapis.com/mcp/v1', label: 'Gmail', state: 'ready' as const, tools: 31 };
const settle = () => new Promise((resolve) => { setTimeout(resolve, 0); });

describe('claudeConnectorRows', () => {
  it('keeps the account’s connectors, says what a session finds, and drops ids and other servers', () => {
    const rows = claudeConnectorRows([
      { name: 'claude.ai Gmail', status: 'connected', scope: 'claudeai', config: { url: gmail.url, id: 'mcpsrv_1' }, tools: new Array(31).fill({}) },
      { name: 'claude.ai Drive', status: 'needs-auth', scope: 'claudeai', config: { url: 'https://drivemcp.googleapis.com/mcp/v1' } },
      { name: 'claude.ai Slow', status: 'pending', scope: 'claudeai', config: { url: 'https://slow.example/mcp' } },
      { name: 'tm8', status: 'connected', scope: 'user', config: { url: 'https://x.example' } },
    ]);
    expect(rows.map(({ label, state, tools }) => [label, state, tools])).toEqual([['Drive', 'needs-sign-in', null], ['Gmail', 'ready', 31], ['Slow', 'no-answer', null]]);
    expect(JSON.stringify(rows)).not.toContain('mcpsrv');
  });
});

describe('ClaudeConnectorsMemory', () => {
  it('starts one check, answers at once, then remembers with its age', async () => {
    let now = 1_000;
    const read = vi.fn(async () => [gmail]);
    const memory = new ClaudeConnectorsMemory(read, () => now);
    expect(memory.view(login, false)).toEqual({ connectors: [], checkedAt: null, checking: true, problem: null });
    memory.view(login, false);
    expect(read).toHaveBeenCalledTimes(1);
    await settle();
    expect(memory.view(login, false)).toEqual({ connectors: [gmail], checkedAt: new Date(1_000).toISOString(), checking: false, problem: null });
    now += 11 * 60_000;
    // Old, so it is asked again, and the old answer is still there meanwhile.
    expect(memory.view(login, false)).toMatchObject({ connectors: [gmail], checking: true });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('says why a check failed, and does not try again until asked', async () => {
    const read = vi.fn(async () => { throw new Error('Claude Code did not answer in time.'); });
    const memory = new ClaudeConnectorsMemory(read);
    memory.view(login, false);
    await settle();
    expect(memory.view(login, false)).toMatchObject({ checking: false, problem: 'Claude Code did not answer in time.' });
    expect(read).toHaveBeenCalledTimes(1);
    expect(memory.view(login, true).checking).toBe(true);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('keeps two logins apart', async () => {
    const memory = new ClaudeConnectorsMemory(async (dir) => (dir === '/home/a' ? [gmail] : []));
    memory.view(login, false); memory.view({ configDir: null, env: {} }, false);
    await settle();
    expect(memory.view({ configDir: null, env: {} }, false).connectors).toEqual([]);
    expect(memory.view(login, false).connectors).toEqual([gmail]);
  });
});
