import { describe, expect, it } from 'vitest';

import { mcpSpawnErrorReason, mcpStdio } from '../../src/mcp/stdio.js';

const call = (command: string, args: string[] = []) =>
  mcpStdio({ command, args, env: {}, method: 'tools/list', params: {}, beforeSend: async () => {} });

describe('mcpStdio failure reasons', () => {
  it('names a missing command instead of a bare "unavailable"', async () => {
    await expect(call('tm8-no-such-mcp-binary')).rejects.toThrow(
      /MCP subprocess unavailable: tm8-no-such-mcp-binary: command not found/,
    );
  });

  it('reports the exit status of a server that dies before answering', async () => {
    await expect(call(process.execPath, ['-e', 'process.exit(3)'])).rejects.toThrow(
      /MCP subprocess unavailable: exited with code 3/,
    );
  });

  it('says so when a server answers once and reads nothing more', async () => {
    const once = `read -r line; exec 0<&-; echo '{"jsonrpc":"2.0","id":1,"result":{}}'; sleep 1`;
    await expect(call('/bin/sh', ['-c', once])).rejects.toThrow('MCP subprocess unavailable: stdin closed');
  });

  it('never echoes stderr, which may hold an injected secret', async () => {
    const error = await call(process.execPath, ['-e', 'console.error("sk-secret-value");process.exit(1)']).catch((e: Error) => e);
    expect(String(error)).not.toContain('sk-secret-value');
  });

  it('maps the macOS wrong-architecture errno', () => {
    const error = Object.assign(new Error('spawn Unknown system error -86'), { errno: -86, code: 'Unknown system error -86' });
    expect(mcpSpawnErrorReason('/usr/local/bin/uvx', error)).toBe(
      'uvx: built for a different CPU architecture (install the native build for this machine)',
    );
  });
});
