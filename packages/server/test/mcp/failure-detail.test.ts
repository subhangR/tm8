import { describe, expect, it } from 'vitest';
import { mcpFailureDetail } from '../../src/mcp/audit.js';
import { mcpSpawnErrorReason } from '../../src/mcp/stdio.js';

describe('mcpFailureDetail', () => {
  it('returns the cause after a known prefix', () => {
    expect(mcpFailureDetail(new Error('MCP upstream request failed: HTTP 404'))).toBe('HTTP 404');
    expect(mcpFailureDetail(new Error('MCP endpoint unavailable: ENOTFOUND'))).toBe('ENOTFOUND');
    expect(mcpFailureDetail(new Error('MCP subprocess unavailable: exited with code 1'))).toBe('exited with code 1');
    const notFound = Object.assign(new Error('spawn x ENOENT'), { code: 'ENOENT' });
    expect(mcpFailureDetail(new Error(`MCP subprocess unavailable: ${mcpSpawnErrorReason('/opt/bin/uvx', notFound)}`)))
      .toBe("uvx: command not found on the server's PATH");
  });

  it('says nothing for bare reasons, other errors, and non-errors', () => {
    expect(mcpFailureDetail(new Error('MCP upstream request failed'))).toBeUndefined();
    expect(mcpFailureDetail(new Error('MCP endpoint unavailable'))).toBeUndefined();
    expect(mcpFailureDetail(new Error('connect to sk-live-secret failed'))).toBeUndefined();
    expect(mcpFailureDetail('MCP upstream request failed: HTTP 404')).toBeUndefined();
    expect(mcpFailureDetail(undefined)).toBeUndefined();
  });

  it('caps a long cause at 200 characters, the contract limit', () => {
    expect(mcpFailureDetail(new Error(`MCP subprocess unavailable: ${'x'.repeat(500)}`))).toHaveLength(200);
  });
});
