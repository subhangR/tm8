# Sadhan (tm8)

Connect your assistant to the work in one Sadhan space through browser sign-in.
No local tm8 CLI, repository checkout, pasted token, or password in chat is
required.

The plugin contains two skills and one remote MCP server, hosted at
`https://tm8.sh/sadhan/mcp`. It runs no local programs. You need an existing
Sadhan account, which is by invitation, and membership of a space. To request
access, email support@saadhana.io.

## Connect

1. Install Sadhan in a client supporting remote MCP and OAuth, or add
   `https://tm8.sh/sadhan/mcp` as a custom connector.
2. Select Connect or Authenticate. Sign in on Sadhan in the browser.
3. Choose your space, review the requested access, and select Allow connection.
4. Ask: "Show the blocked tasks in my connected Sadhan space."

Public installation does not create an account or make private spaces public.
Existing membership rules still apply. Use `https://tm8.sh` without `www`.
Reconnect to select another space.

In Claude Code, add the repository marketplace with
`/plugin marketplace add subhangR/tm8`, install with
`/plugin install sadhan@sadhan-plugins`, then run `/mcp` and sign in to Sadhan.
Use `/sadhan:manage-work` or `/sadhan:connect-tools`.

- Guide: <https://tm8.sh/connect/docs>
- Privacy: <https://tm8.sh/connect/privacy>

## Available work

- **Read:** find and read tasks, documents, channels, memories, skills, teammates,
  chats and agent sessions; comments, links, history, people and projects.
- **Create and edit** (`sadhan:write`): tasks and their status, documents,
  memories, channels, collections, labels, stories, crafts, diagrams, drawings,
  forms, text files, web pages, comments, links and moves. Deleted
  items go to the trash and can be restored.
- **Run agents** (`sadhan:agents`): start, message, stop and resume chats and
  agent sessions; create loops that run on a schedule; add GitHub projects; create
  and edit AI teammates and skills. The sign-in page shows this as a ticked box
  that the person can untick. Agents run on the Sadhan server and use that
  person's AI account.

The plugin cannot reach credentials, account settings, invites,
WhatsApp settings or server terminals. When asked, agents can commit, open and merge
pull requests and deploy, but only where the person's own account can. It can see
member roles but not change them. In a chat connected to WhatsApp, an agent's reply may be sent there.

## Data and permissions

`sadhan:read` enables reads, `sadhan:write` adds edits and `sadhan:agents` adds
running agents. All remain within the selected space and current membership.
The assistant receives the requested workspace content. The service encrypts
OAuth records and the space-scoped Sadhan session on the server; this plugin
contains no credentials or telemetry code.

Disconnect in your assistant, or revoke the Sadhan assistant connection session
in Sadhan. Access is rechecked on subsequent calls. See the
[connection guide](references/mcp-connection.md).

Report reproducible issues at [tm8 issues](https://github.com/subhangR/tm8/issues)
without passwords, tokens or private content. Licensed AGPL-3.0-only; the full
license and existing tm8 app icon are bundled.
