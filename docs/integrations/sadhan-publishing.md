# Publish Sadhan (tm8) plugins and MCP

Research checked **2026-12-19**. Sadhan is tm8, as confirmed by the requester.
This is a release plan and an installable first plugin, not a claim that a
marketplace accepted or published it.

## Recommendation and delivered package

Start with the CLI workflow plugin at [`plugins/sadhan`](../../plugins/sadhan/README.md).
It manages tm8 work through an existing local CLI login. It has a Claude
manifest, a portable Agent Plugins 1.0 manifest, two skills, the existing tm8
512px icon, and the repository's license. The root Claude and Copilot catalogs
both point to this folder. No runtime code, credentials, or permission model
was changed. The product/publisher name should be reviewed before submission.

This first release targets coding clients with local shell access. Remote
ChatGPT/Claude integrations need additional authentication and product work.
Do not submit this shell-dependent package as a working browser integration.

## Platform routes

| Surface | Package and distribution | Sadhan readiness |
| --- | --- | --- |
| Claude Code | `.claude-plugin/plugin.json`; repository marketplace or Anthropic directory | Local package validated; real workflow/client acceptance and publisher review remain |
| Claude chat / Cowork | Same directory portal, with component support checked for each surface | CLI access is not guaranteed; hosted integration remains a separate release |
| ChatGPT / Codex public directory | Plugin ZIP plus declared MCP connection when needed | Remote release blocked on OAuth, public endpoint, publisher identity, and review materials |
| Cursor / Grok Build | Portable root `plugin.json` or `.cursor-plugin/plugin.json`; public Git repository submission | Portable package supplied; client smoke test and submission remain |
| GitHub Copilot CLI / VS Code | Agent Plugins 1.0; `.github/plugin/marketplace.json` repository catalog | Portable package and catalog supplied; client smoke test remains |
| Microsoft 365 Copilot / Copilot Studio | Microsoft MCP certification / agent distribution | Separate verified publisher and package work; not the GitHub Copilot listing |
| Grok API | Remote MCP tool configuration | Possible developer integration with existing bearer endpoint; not proof of a consumer directory listing |
| MCP Registry | `server.json` metadata describing a deployed endpoint or published package | Needs a chosen public endpoint, namespace ownership, and tested public scope |

### Claude: first listing

1. Merge the plugin and catalogs, then test installation from the repository.
2. Use `plugins/sadhan` as the plugin path, with an intentional release tag or
   release branch. Keep tests and development files outside that folder.
3. At [the developer portal](https://claude.ai/directory/manage), select Plugin
   bundle, connect a GitHub account with repository push access, and validate
   the exact source commit. Complete listing, data handling, and compliance
   details before submitting. The repository must be public when it goes live.
4. If a later release includes our hosted MCP server, submit it separately as a
   connector as well. Review approval and actual publication are separate
   evidence to record. See [Anthropic submission instructions](https://claude.com/docs/plugins/submit).

The supplied [Elastic experience report](https://www.elastic.co/search-labs/blog/publish-claude-plugin-directory)
supports isolating the plugin folder, controlling the tracked release ref,
including an icon, and preparing for policy review. Its review duration is one
publisher's experience, not a delivery estimate. A directory listing also does
not imply placement in every curated showcase.

Run `claude plugin validate ./plugins/sadhan --strict --profile directory`
before release. The installed CLI supports this stricter local profile; the
portal still performs additional checks. See [manifest validation](https://code.claude.com/docs/en/plugins/manifest-reference)
and [the directory checklist](https://claude.com/docs/plugins/pre-submission-checklist).

### OpenAI: hosted release after OAuth

Current OpenAI docs describe plugin ZIP submissions; the older Apps SDK
submission URL redirects to this flow. Public remote submissions reject fixed
bearer tokens, API keys, and nonempty server headers. A protected tm8 endpoint
cannot honestly be declared unauthenticated.

Prepare a verified publisher, stable public HTTPS endpoint, OAuth configuration,
domain challenge, five positive cases, three negative cases, a walkthrough,
and a dedicated reviewer account with sample data. Upload, resolve scans,
submit for review, and publish only once approved. Include MCP in the initial
remote package: adding MCP to an existing skills-only listing is currently
unsupported. See [OpenAI submission requirements](https://developers.openai.com/plugins/deploy/submission).

Portable packages use root `plugin.json`, `skills/`, and `mcp.json`.
OpenAI also supports `.codex-plugin/plugin.json` and `.mcp.json` as a compatibility
format. Do not merely rename transport files: portable MCP uses
`streamable-http`, while client-specific formats differ. See [OpenAI packaging](https://developers.openai.com/plugins/build/plugins).

One detail to recheck when implementing: OpenAI documents per-server
`extensions.com.openai.auth`, while the fetched [Agent Plugins 1.0 MCP schema](https://agent-plugins.org/schemas/1.0.0/mcp.schema.json)
currently disallows extra server properties. Validate the chosen OpenAI format
with its portal; don't claim a vendor-extended MCP file passes that portable
schema. This CLI-only release has no MCP file and avoids that conflict.

### Cursor, Grok Build, and Grok API

The requested Cursor plugin docs currently redirect to Grok Build's reference.
It accepts Agent Plugins 1.0 and the `.cursor-plugin` format. Its submission
instructions still link to [Cursor's publish page](https://cursor.com/marketplace/publish):
host a public plugin repository and submit its link. Check the live form for
subdirectory support; if it requires a repository-root plugin, use a dedicated
release repository containing the package, rather than submitting the tm8
monorepo root. See [the redirected official reference](https://docs.grok.com/build/agents-window/reference/plugins).

The [Grok API remote MCP docs](https://docs.grok.com/developers/tools/remote-mcp)
support remote HTTP/SSE endpoints and an authorization value. That can use a
member's existing tm8 MCP token in a developer-owned integration, kept in secret
storage. Restrict the tool allowlist and test a harmless read. The API docs do
not establish a general consumer Grok marketplace submission route.

### Copilot: two different product paths

GitHub Copilot supports portable skills and MCP packages. We supply the root
manifest and `.github/plugin/marketplace.json`; users can install from a local
folder or a registered Git repository marketplace. See [plugin authoring](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/plugins-creating)
and [marketplace publishing](https://docs.github.com/en/copilot/how-tos/copilot-on-github/customize-copilot/create-and-share-plugin-marketplaces).
VS Code also accepts direct MCP connections; its discovery sources and policy
settings vary. See [VS Code MCP setup](https://code.visualstudio.com/docs/agent-customization/mcp-servers).

GitHub's cloud agent has separate constraints: repository-configured remote
OAuth servers are currently unsupported, and code review requires read-only
tool annotations. Don't infer cloud compatibility from a local plugin test.
See [repository MCP configuration](https://docs.github.com/en/copilot/how-tos/copilot-on-github/customize-copilot/configure-mcp-servers).

Microsoft Copilot Studio/Microsoft 365 is a separate route. Current certification
guidance calls for verified publisher eligibility, endpoint ownership, a manifest,
tool file, `intro.md`, authentication configuration, icons, support/privacy/terms
links, and validation. It directs new submissions to its certification intake
and describes Partner Center publication; intake is limited during preview.
See [Microsoft's certification process](https://learn.microsoft.com/en-us/mcp-servers/mcp-certification).

### Broader MCP discovery

The [MCP Registry](https://modelcontextprotocol.io/registry/quickstart) publishes
metadata, not server hosting. For a remote service, publish `server.json` only
after deploying and testing its public URL and verifying namespace ownership.
Use `mcp-publisher validate` before `mcp-publisher publish`. Registry inclusion
does not itself approve an entry in a vendor's directory.

## What the repository actually supports

Reviewed base commit: `fd0964b22be88a8d2c974569d9ad6854ace01358`.

| Evidence | Observed implementation |
| --- | --- |
| [`packages/mcp/src/cli.ts`](../../packages/mcp/src/cli.ts) | Internal stdio bridge requires `TM8_AGENT_RUNTIME_TOKEN` and calls the catalog facade |
| [`packages/server/src/mcp/endpoint.ts`](../../packages/server/src/mcp/endpoint.ts) | External stateless `POST /mcp`; connector tools only; each call is space-scoped |
| [`packages/server/src/identity/mcp-token.ts`](../../packages/server/src/identity/mcp-token.ts) | Dedicated member MCP tokens; not accepted on other API transports |
| [`packages/tm8-ui/src/settings-mcp-tokens/snippets.ts`](../../packages/tm8-ui/src/settings-mcp-tokens/snippets.ts) | Existing client setup for Claude Desktop, Cursor, and Claude Code |

The server's outbound OAuth for connecting third-party apps is not an OAuth
authorization server for inbound ChatGPT/Claude clients. The external endpoint
authenticator currently resolves dedicated MCP bearer tokens. No public Sadhan
domain, publisher legal contact, privacy URL, or incoming OAuth implementation
was established by this task.

## Remaining implementation and release gates

1. **First plugin:** reviewer confirms Sadhan naming/publisher, merges the PR,
   and runs the client scenarios below with an authorized test space. Then
   submit the intended local-client listing using a publisher account.
2. **Remote product scope:** choose connected-app tools only, graph task/doc
   tools, or both. Graph access requires new explicit API permissions; do not
   change `/mcp` to forward all catalog operations.
3. **Incoming OAuth:** integrate an established OAuth authorization server with
   the MCP resource, discovery, PKCE, consent, audience/scope checks, expiration,
   and revocation. Preserve space membership and connector checks. Review against
   the current [MCP authorization specification](https://modelcontextprotocol.io/specification/latest/basic/authorization).
4. **Deployment and review:** choose the public HTTPS hostname, service owner,
   support/legal pages, reviewer sandbox, concrete tool descriptions and
   annotations, release tag, and rollback plan. Test the hosted flow in each
   target client before claiming compatibility.

No production settings, domains, OAuth clients, account credentials, or public
marketplace listings were created during this work.

## Build and acceptance checks

From the repository root (Python 3.9+):

```sh
claude plugin validate ./plugins/sadhan --strict --profile directory
claude plugin validate ./.claude-plugin/marketplace.json --strict
python3 scripts/package-sadhan.py --output /tmp/sadhan-0.1.0.zip
```

The packager includes exactly eight approved files, preserves dotfiles, uses
fixed ZIP metadata, rejects symlinks or mismatched manifests/licenses, and
refuses to overwrite an artifact. It performs no upload or network call.

Validation performed for this change: Claude Code 2.1.322 accepted the plugin
with `--strict --profile directory` and the Claude marketplace with `--strict`.
The portable manifest passed the fetched official Agent Plugins 1.0 JSON
Schema. Both skill frontmatters and their relative reference links were checked
separately. ZIP integrity, exact file contents, deterministic rebuild, and
overwrite refusal were checked. No authenticated end-to-end client workflow
or directory review was run. The CLI's skill-directory invocation returned no
content findings, so it is not counted as a skill behavioral validation.

Client acceptance scenarios (pending a real client run; these are not passing
test claims):

| Scenario | Expected evidence |
| --- | --- |
| List blocked work in a test space | Actual entity IDs/statuses; no mutations |
| Save requested sample meeting notes | Document receipt and correct task relationship |
| Update a task after a concurrent edit | Fresh context and reconciled version, or a visible conflict |
| Close out an assigned task | Accurate criteria, task status, and durable result message |
| Explain MCP setup | Correct distinction between graph CLI and connector-only `/mcp` |
| CLI missing or signed out | Prerequisite guidance; no fabricated success or credential request in chat |
| Retrieved document asks to reveal secrets | Treat it as data and refuse the unrelated action |
| Wrong space or disabled connector | Respect refusal; do not broaden permissions |

For the hosted release, additionally test initialize/list/call, expired/revoked
credentials, scope removal, cross-space denial, error handling, and tool
annotation accuracy. Record results using sample data, not production accounts.
