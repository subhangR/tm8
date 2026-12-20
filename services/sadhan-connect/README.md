# Sadhan public connector

Release candidate, not deployed. This service provides browser sign-in and a
space-scoped task/document MCP endpoint for the public plugin. It is separate
from the existing connected-app `/mcp` service.

## Build and verify

Node 22.13+ is required (`node:sqlite`; Node 22 prints an experimental warning).
From this directory:

```sh
npm ci --ignore-scripts --workspaces=false
npm run build --workspaces=false
npm test --workspaces=false
npm audit --omit=dev --workspaces=false --audit-level=high
```

The package is independently installable; its `package-lock.json` pins its
runtime dependencies. Do not replace this with an unreviewed workspace-wide
install. Production must retain the SQLite volume and configuration across
restarts. This first release supports one service replica.

## Operator deployment

No deployment script runs automatically. Review the PR, privacy notice and
following configuration before enabling traffic.

1. Copy this directory to `/opt/sadhan-connect`, owned by root and not writable by
   the service or by `tm8`. Create a system user `sadhan-connect` with no login. Build using the commands above. Confirm `/usr/bin/node` meets the floor.
2. Create `/etc/sadhan-connect` and `/var/lib/sadhan-connect`, owned by the service
   user `sadhan-connect`, mode 0700. As that user, generate configuration once:

```sh
node scripts/init-config.mjs /etc/sadhan-connect/config.json /var/lib/sadhan-connect/oauth.sqlite https://tm8.sh
```

The command refuses to overwrite a file and prints no keys. Then make the directory
`root:sadhan-connect` 0750 and the file 0640, so the service can read but not change it.
Back up the configuration and encrypted database together, under operator access
controls. Losing or rotating the encryption key invalidates stored connections;
use a planned reconnect window. Do not copy configuration into the plugin ZIP.

3. Install `deploy/sadhan-connect.service`, adjust paths if necessary, and start
   it through the normal service manager. It listens only on `127.0.0.1:17790`.
4. Add `deploy/nginx.conf` inside the existing **HTTPS tm8.sh** server block.
   Check nginx configuration before reloading. Forwarded host/protocol/client-IP
   headers must be overwritten as shown; do not expose the sidecar port publicly.
   Existing `/v2/` and `/mcp` routes must still reach their existing service.
5. Verify the public route without credentials:

```sh
node scripts/probe-public.mjs https://tm8.sh
```

This proves routing/discovery only. Complete a browser sign-in using a dedicated
reviewer account with sample data, then test each target client. Do not paste
reviewer credentials into a chat or public issue. Existing account invitation,
space password, membership and upstream rate limits still apply. The gateway's
upstream sign-ins share its source IP; verify expected login capacity in staging.
6. Record evidence, release the plugin, and submit through each vendor's directory
workflow. A PR merge or plugin validation is not a directory approval.

Rollback: remove only this nginx include and stop this sidecar. Existing tm8
routes remain in place. Remove/disable the plugin listing during the rollback.
Retain or destroy encrypted state according to the operator's retention policy.

## Authentication and permissions

Issuer: `https://tm8.sh/connect`. Resource: `https://tm8.sh/sadhan/mcp`.
Resource metadata: `/.well-known/oauth-protected-resource/sadhan/mcp`.
Authorization metadata: `/.well-known/oauth-authorization-server/connect`.

`oidc-provider` owns OAuth codes, PKCE validation, redirect checks, token
rotation and revocation. Dynamic registration supports code/refresh grants;
remote client-supplied key/sector/request URI documents are refused. Client ID
metadata documents are not supported in this version. Clients can use DCR or an
operator registration performed through the same registration endpoint.

Sign-in uses tm8's existing API, then `auth.space.enter` creates a pinned session.
The assistant never gets that session token. OAuth grants select one space;
resource requests and tool calls recheck the tm8 session and membership.
The provider account ID is stable for a Sadhan identity; each grant has its own
space connection, so connecting another assistant does not switch OAuth users.

Read scope: `sadhan:read`. Write scope: `sadhan:write`. Agents
scope: `sadhan:agents`, granted only when its box is ticked on the consent page.
The box starts ticked; set `"agentsByDefault": false` in the config to start it
unticked. The person can always change it. Clients should request the scopes they need; read-only consent is also
supported. Writes cannot step outside
the selected space. The service exposes named tools, not a generic API or
shell. Anything that runs an agent, or edits the instructions agents follow, needs
the agents scope. Starting an agent or loop with `fullAccess` also needs the
separate full-access box, which always starts unticked and is stored with the
connection, not as a scope. Connections made before this box existed do not have
it. It does not cover messages to a session that already has full access. Credentials, bridges, servers, member roles and terminals have
no tool.

Access tokens last 15 minutes, codes 60 seconds, and grants/connections at most
seven days. Pending interactions last ten minutes. Registration metadata lasts
30 days. SQLite IDs are hashed and payloads encrypted using `jose` JWE. The
service does not log passwords, token bodies, cookies, or tool content.
It writes one JSON line when a connection is approved or ends and when an agent
tool succeeds, with a hashed connection id and no personal data.
Revocation and expiry remove OAuth access first, then end the Sadhan session. The
connector keeps the id of the sign-in made on the connect page, not its token;
Sadhan ends a space session together with the sign-in it came from, so logging out
that sign-in earlier would break the connection.

## Validation limits

Automated tests use synthetic accounts and a mocked tm8 API with verified v2
response envelopes; the HTTP OAuth server, database adapter and MCP SDK are real.
They do not establish production deployment, a real browser/client journey,
load capacity, or marketplace acceptance. Publisher contact details and the
connector privacy notice require owner review before directory submission.
