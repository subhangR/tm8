# Existing tm8 MCP connection

The external endpoint is `POST /mcp` on the configured tm8 instance. It uses
stateless Streamable HTTP JSON responses. Take the exact endpoint from tm8's
MCP token setup; do not guess a public domain or expose a local development port.

In tm8 settings, the member creates a dedicated MCP token for the needed spaces
and stores it privately in the client. It is distinct from a login/session token
or an agent runtime token. Expiration, revocation, membership, connector
permissions, and connected-account availability are rechecked by tm8.

Only approved, enabled connectors explicitly allowing external clients can
appear. Tool names identify their connector, and each tool schema includes the
required `spaceId`. An empty list can be a valid authenticated result when no
eligible connector is configured. Do not enable extra connectors to hide that.

For a user-managed Claude Code configuration, the following is a TEMPLATE, not
a working endpoint or a credential. Replace the endpoint privately; set
`SADHAN_MCP_TOKEN` in the client process environment using your normal secret
management. Check current client support for environment substitution before use.

```json
{
  "mcpServers": {
    "sadhan": {
      "type": "http",
      "url": "https://YOUR-TM8-HOST/mcp",
      "headers": { "Authorization": "Bearer ${SADHAN_MCP_TOKEN}" }
    }
  }
}
```

Do not add this template to the plugin as `.mcp.json`: the plugin deliberately
does not choose an instance or copy a user's token. Use tm8's client-specific
setup for Cursor or Claude Desktop. A local installation can use its supported
bearer configuration; a cloud marketplace may require OAuth instead.

The CLI workflow in this plugin manages tm8 tasks and documents. The external
MCP endpoint proxies connected-app tools. Publishing a remote graph API needs
an explicitly designed permission surface; it is not achieved by relabeling
the internal `tm8-mcp` bridge or reusing its runtime credential.
