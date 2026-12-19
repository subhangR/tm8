# Sadhan (tm8)

Manage tasks, save documents, and hand off work in your existing tm8 space from
an assistant that can run your local `tm8` CLI. Sadhan is the product name for tm8.

Version 0.1.0 is a CLI workflow plugin. It supplies two skills and no executable
hooks, downloads, bundled server, or credentials. It does not install tm8.

## Prerequisites

- Install tm8 using the [repository instructions](https://github.com/subhangR/tm8#readme).
- Make `tm8` available on the assistant's PATH and sign in through tm8's own
  authentication flow. A plugin installation does not create a login or grant access.
- Use a client with local shell execution: Claude Code, a compatible Cursor/Grok
  Build client, or GitHub Copilot CLI/VS Code. Verify access with `tm8 help routine`.
- Use your existing authorized space. Read-only workflows need only read access;
  creating or changing work requires the corresponding tm8 permissions.

## Install and try

From a checkout containing this plugin, test Claude Code locally:

```sh
claude --plugin-dir ./plugins/sadhan
```

Then try `/sadhan:manage-work` or `/sadhan:connect-tools`.

After the marketplace files are merged into the repository's default branch:

```text
/plugin marketplace add subhangR/tm8
/plugin install sadhan@sadhan-plugins
```

Copilot CLI can test the local portable plugin:

```sh
copilot plugin install ./plugins/sadhan
```

After merge, register the repository with `copilot plugin marketplace add
subhangR/tm8` and install `sadhan@sadhan-plugins`. Cursor/Grok Build supports the
root Agent Plugins manifest; follow its local or marketplace installation flow.
Other clients may load the manifest but still lack the shell access this version
requires. ChatGPT web and Claude web are not supported by this CLI workflow.

## Example requests

- "Show the blocked tasks in my tm8 space and explain what each is waiting for."
- "Save these meeting notes as a tm8 document and link it to this task."
- "Update this task with the completed work and a clear handoff."
- "Explain how to connect my tm8 apps to an external MCP client."

`manage-work` discovers the installed CLI's commands, reads current versions,
and records requested changes and their entity IDs. `connect-tools` explains
the existing remote MCP connection and its limits without creating credentials.

## Data and permissions

The skills instruct the assistant to send requested operations to the tm8 server
already configured for the CLI. Reads can return workspace content to the host
assistant; writes can change tasks, documents, relationships, and messages.
The plugin adds no telemetry or storage service. tm8, connected services, and the
host assistant retain their own data handling and access policies. Never paste
passwords or tokens into a prompt, commit, plugin package, or public issue.

## MCP scope

tm8's `POST /mcp` endpoint uses a member's dedicated MCP token and exposes only
eligible connected-app tools. It does not expose the tm8 task/document graph.
The internal `tm8-mcp` stdio server and session runtime tokens are separate;
do not substitute them for an external MCP token. See the bundled
[connection guide](references/mcp-connection.md).

## Support and license

Report reproducible problems at [tm8 issues](https://github.com/subhangR/tm8/issues)
with client version, plugin version, and a redacted error. This plugin uses the
repository's AGPL-3.0-only license; a complete copy is included in `LICENSE`.
The bundled icon is the existing tm8 app icon, reused without modification.
No marketplace approval or public directory listing is implied by installation.
