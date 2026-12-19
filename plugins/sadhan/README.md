# Sadhan (tm8)

Connect your assistant to tasks and documents in one Sadhan space through
browser sign-in. No local tm8 CLI, repository checkout, pasted token, or
password in chat is required.

**0.2.0 release candidate: deploy and verify the hosted connector before public
distribution. This package does not imply a live endpoint or directory listing.**

## Connect after deployment

1. Install Sadhan in a client supporting remote MCP and OAuth, or add
   `https://tm8.sh/sadhan/mcp` as a custom connector.
2. Select Connect or Authenticate. Sign in on Sadhan in the browser.
3. Choose your space, review the requested access, and select Allow connection.
4. Ask: "Show the blocked tasks in my connected Sadhan space."

Public installation does not create an account or make private spaces public.
Existing membership rules still apply. Use `https://tm8.sh` without `www`.
Reconnect to select another space.

For a Claude Code package preview, unzip and run
`claude --plugin-dir /path/to/unpacked/sadhan`, then authenticate its MCP server
through the client UI. Use `/sadhan:manage-work` or `/sadhan:connect-tools`.
After merge, deployment and verification, add the repository marketplace with
`/plugin marketplace add subhangR/tm8` and install
`/plugin install sadhan@sadhan-plugins`. Portable and Claude manifests are
included; each target client still needs an authenticated acceptance run.

## Available work

- Show the connected space; list and search task/document titles.
- Read task descriptions and documents, with paging for large text.
- With `sadhan:write`: create tasks/documents, rename them, and replace Markdown
  document content using optimistic version checks.

This release does not change task lifecycle states, send messages, execute
agents, expose credentials, or provide arbitrary API access.

## Data and permissions

`sadhan:read` enables curated reads. `sadhan:write` additionally enables the
listed edits. Both remain within the selected space and current membership.
The assistant receives the requested workspace content. The service encrypts
OAuth records and the space-scoped Sadhan session on the server; this plugin
contains no credentials or telemetry code.

Disconnect in your assistant, or revoke the Sadhan assistant connection session
in Sadhan. Access is rechecked on subsequent calls. See the
[connection guide](references/mcp-connection.md).

Report reproducible issues at [tm8 issues](https://github.com/subhangR/tm8/issues)
without passwords, tokens or private content. Licensed AGPL-3.0-only; the full
license and existing tm8 app icon are bundled.
