import { describe, expect, it } from 'vitest';
import { failureCause } from './failure-cause';

const http = { transport: 'http' as const, title: 'Linear' };
const stdio = { transport: 'stdio' as const, title: 'files', command: 'npx', args: ['-y', '@acme/mcp'] };

describe('failureCause', () => {
  it('says nothing without a detail', () => {
    expect(failureCause(undefined, http)).toEqual([]);
  });

  it('turns HTTP statuses into the likely fix', () => {
    expect(failureCause('HTTP 401', http)[0]).toMatch(/account or key was refused/);
    expect(failureCause('HTTP 403', http)[0]).toMatch(/HTTP 403/);
    expect(failureCause('HTTP 404', http)[0]).toMatch(/often \/mcp/);
    expect(failureCause('HTTP 429', http)[0]).toMatch(/rate-limiting/);
    expect(failureCause('HTTP 503', http)[0]).toMatch(/error on its side/);
    expect(failureCause('HTTP 418', http)).toEqual(['It answered HTTP 418.']);
  });

  it('names network failures by what they mean', () => {
    expect(failureCause('ENOTFOUND', http)[0]).toMatch(/doesn't resolve/);
    expect(failureCause('ECONNREFUSED', http)[0]).toMatch(/Nothing is listening/);
    expect(failureCause('no response within 15s', http)[0]).toMatch(/15 seconds/);
    expect(failureCause('CERT_HAS_EXPIRED', http)[0]).toBe('Its TLS certificate was rejected (CERT_HAS_EXPIRED).');
  });

  it('reads JSON-RPC errors by code', () => {
    expect(failureCause('JSON-RPC error -32601', http)[0]).toMatch(/doesn't support the MCP method/);
    expect(failureCause('JSON-RPC error -32000', http)[0]).toBe('It returned a protocol error (JSON-RPC -32000).');
  });

  it('points a local server that exited at the command to run by hand', () => {
    expect(failureCause('exited with code 1', stdio)).toEqual([
      'The command exited with code 1.',
      'Run “npx -y @acme/mcp” in a terminal on the server to see its error output; sadhan hides it because it can contain the key.',
    ]);
  });

  it('shows any other cause as it came', () => {
    expect(failureCause("uvx: command not found on the server's PATH", stdio)).toEqual(["Cause: uvx: command not found on the server's PATH."]);
  });
});
