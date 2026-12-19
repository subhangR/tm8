# Publishing Sadhan (tm8)

Sadhan is tm8. The public product origin is `https://tm8.sh`, without `www`.
The 1.0.0 package replaces the earlier 0.1.0 CLI workflow starter with
a remote MCP connection. The connector is
deployed at `https://tm8.sh/sadhan/mcp`. **It is not yet listed in any directory.**

Public users add Sadhan, sign in in a browser, choose one space, and approve
access. They do not install the tm8 CLI or use a developer checkout path.
Existing accounts and private-space membership remain required.

## Deliverables

- `services/sadhan-connect`: independently deployable OAuth + MCP service, with
  encrypted persistent state, browser consent, scoped tools and tests.
- `plugins/sadhan`: portable and Claude plugin manifests, remote MCP definitions,
  icon, license and two skills. No credentials or local commands.
- `scripts/package-sadhan.py`: deterministic ten-file ZIP builder with an exact
  allowlist, endpoint checks, symlink rejection and overwrite protection.
- [Operator guide](../../services/sadhan-connect/README.md): deployment, verification,
  retention, permissions, limitations and rollback.

The new resource is `/sadhan/mcp`, with OAuth issuer `/connect`. Existing `/mcp`
continues to expose connected-app tools using dedicated member MCP tokens;
internal `tm8-mcp` runtime credentials remain separate.

## Publication paths

| Platform | Prepared integration | Remaining publication work |
| --- | --- | --- |
| Claude Code | `.claude-plugin`, `.mcp.json`, skills, repository marketplace | Submit the connector, then the plugin bundle (path `plugins/sadhan`) |
| Claude web/Desktop connectors | Hosted OAuth MCP URL | Verify actual client sign-in and submit connector separately as required |
| ChatGPT/Codex | Hosted OAuth MCP plus portable package | Verify publisher/domain, reviewer account, scopes and platform packaging; submit through current portal |
| Cursor / Grok Build | Portable plugin and HTTP MCP URL | Real-client OAuth test and current marketplace submission |
| GitHub Copilot CLI / VS Code | Portable package and repository marketplace | Verify OAuth support in the exact client; cloud-agent support is separate |
| Grok API | Hosted MCP resource with OAuth-issued access token | Client application must manage OAuth; this is not evidence of a consumer Grok directory |
| MCP Registry | Server metadata candidate | Publish only after deployment; registry metadata does not host the service |

Current primary references:
[Anthropic plugin submission](https://claude.com/docs/plugins/submit),
[Claude Code publishing](https://code.claude.com/docs/en/plugins/publish),
[OpenAI submission](https://developers.openai.com/plugins/deploy/submission),
[OpenAI packaging](https://developers.openai.com/plugins/build/plugins),
[Agent Plugins](https://agent-plugins.org/schemas/1.0.0/plugin.schema.json),
[Cursor/Grok Build plugin reference](https://docs.grok.com/build/agents-window/reference/plugins),
[Copilot plugins](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/plugins-creating),
[VS Code MCP](https://code.visualstudio.com/docs/agent-customization/mcp-servers),
[Grok remote MCP](https://docs.grok.com/developers/tools/remote-mcp),
[MCP Registry](https://modelcontextprotocol.io/registry/quickstart).

The supplied [Elastic publishing article](https://www.elastic.co/search-labs/blog/publish-claude-plugin-directory)
is useful context; vendor documentation determines current requirements.
OAuth capability and manifest validation alone do not establish client support.

## Release checks

```sh
claude plugin validate ./plugins/sadhan --strict --profile directory
claude plugin validate ./.claude-plugin/marketplace.json --strict
python3 scripts/package-sadhan.py --output /tmp/sadhan-1.0.0.zip
```

Also validate `plugin.json` and `mcp.json` against the official Agent Plugins 1.0
schemas, build/test the connector, and run the public probe after deployment.
The provider notice at `/connect/privacy` describes this connector; the publisher
must approve it and supply any required legal/support identity before submission.

Reviewer scenarios: sign in, allow one space, list blocked tasks, read a document,
create a sample document with write consent, reject a stale edit, cancel consent,
try a different space, revoke access, and reconnect. Record client/version and
actual results using sample data. Test repeated connections without losing the
previous assistant's grant. Do not publish a ZIP pointing to an undeployed route.

Running agents and chats needs the separate `sadhan:agents` permission, a box
the person can untick on the consent page. Credentials, member roles, bridges and terminals
are not exposed. The directory blocks text changes to a published plugin, so
collect plugin text changes into one version and appeal it once.

## The Claude directory build

`plugins/sadhan-directory` is what the Claude directory serves, from the
`sadhan-plugin` branch. The directory refuses any text change to a plugin whose
files hold web addresses, commands or code, so this build is plain prose: the
only addresses are the connector and the privacy policy. Keep it that way.

To release: edit it, raise the version, run
`claude plugin validate plugins/sadhan-directory --strict --profile directory`,
then commit its contents to the `sadhan-plugin` branch. Describe every new
behaviour in its README. Never reword a disclosure to get past the check;
appeal instead.
