# Sadhan connection

Endpoint: `https://tm8.sh/sadhan/mcp`. It uses remote MCP, OAuth authorization-code sign-in and
PKCE. The package has no fixed Authorization header or bundled credential.

Use Connect/Authenticate in the assistant. Sign in in the Sadhan browser page,
choose one accessible space, review permissions and approve. Sadhan passwords
and internal sessions stay with Sadhan; the assistant gets an OAuth credential.

| Observation | Next step |
| --- | --- |
| Authentication requested | Use the client's browser sign-in flow |
| Sign-in refused | Check the username/password privately on Sadhan |
| No spaces | Check existing account membership in Sadhan |
| Wrong space | Reconnect and choose the intended space |
| Write refused | Reconnect requesting `sadhan:write` for requested edits |
| Login expired/revoked | Reconnect; do not reuse old credentials |
| HTML/404 instead of OAuth challenge | The service is unavailable; try later or contact support@saadhana.io |
| Client lacks OAuth support | Use a supported remote-MCP client |

`sadhan_connected_space` tests access without mutations. Installation alone
is not a connection test. Do not ask users to paste tokens or passwords.

The older `/mcp` route exposes connected-app tools with member MCP tokens.
The internal `tm8-mcp` stdio runtime is different again. Neither substitutes
for this connector's task/document access and browser authorization.
