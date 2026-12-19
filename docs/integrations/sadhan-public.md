# Sadhan public connector

Status: implementation prepared and locally verified; not deployed or listed in a marketplace.

## Intended experience

Add Sadhan in an assistant, follow its browser sign-in to `https://tm8.sh`,
choose one space, review read/write access, and approve. No local tm8 checkout,
CLI, password in chat, or pasted bearer token is required.

## Implementation plan

- [x] Add an independently deployable Node service in `services/sadhan-connect`.
  Use the current MCP SDK and `oidc-provider` for OAuth authorization code,
  mandatory PKCE, exact resource audience, refresh rotation, and revocation.
  Keep the existing connector-only `/mcp` unchanged; serve the graph connector
  at `/sadhan/mcp`, with issuer `/connect` on the same public origin.
- [x] Implement browser sign-in and consent against tm8's existing authentication
  API. Mint a space-pinned human session with `auth.space.enter`. Never give it
  to the assistant; store it encrypted on the server and bind it to an OAuth
  connection. Recheck tm8 identity, session pin, membership and expiry on calls.
- [x] Expose an explicit set of task/document tools, with separate read/write
  scopes, bounded results, strict input schemas, optimistic version checks and
  caller-supplied mutation IDs. Do not expose arbitrary catalog operations,
  account administration, shell execution, credentials, or agent spawning.
- [x] Test authorization, consent, scope isolation, cross-space denial, token
  expiry/revocation, persistence, and the MCP HTTP flow with synthetic accounts.
- [x] Build the public plugin package, operator deployment instructions and
  reviewer scenarios; prepare the source changes and PR handoff.
- [ ] Push the prepared branch and raise the authorized PR once the existing
  space GitHub credential is available to the session. Deployment and directory
  listing remain separate steps with recorded evidence.

## Design constraints

One service replica initially; encrypted SQLite persistence on a private volume.
OAuth implementation belongs to `oidc-provider`, not custom grant/token code.
JWE encryption uses `jose`; keys and provider signing material are supplied by
the operator outside the repository. Public metadata never contains secrets.
The service only calls the configured first-party tm8 HTTPS origin and never
follows upstream redirects. A signed-in browser must explicitly approve each
connection and select a space. Denial issues no OAuth grant.

The existing tm8 account/invitation rules remain in force: public installation
does not create an account or make private spaces public.

References: [MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization),
[SDK authorization](https://ts.sdk.modelcontextprotocol.io/v2/serving/authorization.md),
[oidc-provider](https://github.com/panva/node-oidc-provider/tree/main/docs).

## Verification and handoff

The TypeScript build passes. Eleven automated tests pass, covering the HTTP
OAuth sign-in/consent/token/MCP path, isolated read/write permissions, replay,
refresh rotation/revocation, independent client grants, expired/revoked access,
space membership, cross-space denial, persistence, and optimistic edits. The
production dependency audit reports zero vulnerabilities. Claude's strict
directory checks and the portable manifest/MCP schemas pass.

The tests use synthetic accounts and a mocked tm8 API. No production login,
deployment, real assistant connection, directory approval or live publication
is claimed. The service lives outside the monorepo workspaces and has its own
locked install and CI workflow.

Before launch: review and merge the PR, deploy using the
[operator guide](../../services/sadhan-connect/README.md), approve publisher
privacy/support details, run the public probe and real-client scenarios, then
submit the listing. The current session cannot access the existing space GitHub
credential because its GitHub source is routed to Node; a session launched with
GitHub source Space can push the prepared branch and open the PR.
