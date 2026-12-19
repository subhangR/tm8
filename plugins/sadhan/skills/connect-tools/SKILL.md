---
name: connect-tools
description: Explain or troubleshoot connecting Sadhan (tm8) connected-app tools to an external MCP client, including token scope, endpoint setup, and empty tool lists. Use for tm8 MCP setup questions.
---

# Connect Sadhan tools

Read [the connection guide](../../references/mcp-connection.md) first.
The existing external endpoint exposes connected-app tools, not tm8 graph
operations. Do not promise task editing through it or route an external MCP
token through the CLI REST API.

Identify the client and whether the user wants local installation, private
remote use, or public directory publication. Use the installed `tm8 help` for
commands and current official client docs for configuration. Keep these three
outcomes separate: valid package, working authenticated connection, approved
directory listing.

Use only the endpoint the user's tm8 instance reports. Have the user create
and store their scoped MCP token through tm8's normal private interface; never
ask them to send it in chat. Do not copy the current agent session's credentials
or create a token on their behalf.

For an empty tool list, check the selected spaces, live membership, connector
approval/enabled state, external-client setting, account connection, and provider
availability. Read-only inspection is enough; do not broaden access automatically.

When testing a connection, initialize and list tools first. Choose a harmless
read-only tool only if the user requested a live test. Supply the `spaceId`
declared in its schema. Do not test by sending a message, making a purchase, or
changing records. Report the observed protocol response without tokens or
private tool output.
