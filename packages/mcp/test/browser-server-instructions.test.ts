import { describe, expect, it } from 'vitest';
import { SIMPLE_BROWSER_SERVER_INSTRUCTIONS, handleGuardRequest } from '../src/browser/server.js';
import type { UpstreamMcp } from '../src/browser/guard.js';

const guard: UpstreamMcp = { listTools: async () => [], callTool: async () => ({ content: [] }) };
const init = async (instructions?: string) => (await handleGuardRequest(guard,
  { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, instructions) as { result: { instructions: string } }).result.instructions;

describe('browser MCP server instructions', () => {
  it('serves the simple-mode text by default: the approval-gated browser is gone', async () => {
    expect(await init()).toBe(SIMPLE_BROWSER_SERVER_INSTRUCTIONS);
  });
  it('tells a simple-mode agent it may submit ordinary forms, and keeps every boundary', async () => {
    const text = await init(SIMPLE_BROWSER_SERVER_INSTRUCTIONS);
    expect(text).not.toMatch(/approval token/i);
    expect(text).toMatch(/submit ordinary forms/);
    expect(text).toMatch(/browser_secure_input/);
    expect(text).not.toMatch(/browser_payment/);
    expect(text).toMatch(/paying, checking out, booking and checking in are refused/);
    expect(text).toMatch(/public internet/);
    expect(text).toMatch(/CAPTCHA/);
  });
});
