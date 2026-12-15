import type { McpServer } from './port';

/**
 * The server's `detail` for a failed check ("HTTP 404", "ENOTFOUND",
 * "exited with code 1") as a sentence a person can act on. The server builds
 * `detail` from status and error codes only, so it is safe to show; an
 * unrecognised one is shown as it came, after "Cause:".
 */
export function failureCause(detail: string | undefined, server: Pick<McpServer, 'transport' | 'command' | 'args' | 'title'>): string[] {
  if (!detail) return [];
  const http = /^HTTP (\d{3})$/.exec(detail);
  if (http) {
    const status = Number(http[1]);
    if (status === 401 || status === 403) return [`It answered HTTP ${status}: the account or key was refused. Reconnect the account, or check the key has access.`];
    if (status === 404) return ['It answered HTTP 404: nothing is served at that path. Check the URL is the MCP endpoint (often /mcp).'];
    if (status === 429) return ['It answered HTTP 429: the provider is rate-limiting this account. Try again in a minute.'];
    if (status >= 500) return [`It answered HTTP ${status}: the provider had an error on its side. Try again later.`];
    return [`It answered HTTP ${status}.`];
  }
  const rpc = /^JSON-RPC error (-?\d+)$/.exec(detail);
  if (rpc) return [rpc[1] === '-32601' ? "It doesn't support the MCP method tm8 called (JSON-RPC -32601)." : `It returned a protocol error (JSON-RPC ${rpc[1]}).`];
  switch (detail) {
    case 'ENOTFOUND': return ["The host name doesn't resolve. Check the URL for typos."];
    case 'ECONNREFUSED': return ['Nothing is listening at that address. Check the server is running and the port is right.'];
    case 'ECONNRESET': return ['The connection was dropped before it answered.'];
    case 'ETIMEDOUT': case 'no response within 15s': return ["It didn't answer within 15 seconds."];
  }
  if (/^(CERT_|ERR_TLS_|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT|UNABLE_TO_VERIFY_LEAF_SIGNATURE)/.test(detail)) return [`Its TLS certificate was rejected (${detail}).`];
  if (server.transport === 'stdio' && /^exited with code \d+$/.test(detail)) {
    const command = [server.command, ...(server.args ?? [])].filter(Boolean).join(' ');
    return [`The command ${detail}.`, ...(command ? [`Run “${command}” in a terminal on the server to see its error output; sadhan hides it because it can contain the key.`] : [])];
  }
  return [`Cause: ${detail}.`];
}
