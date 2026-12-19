---
name: connect-tools
description: Help connect or troubleshoot Sadhan (tm8) browser sign-in, selected space, and remote MCP access. Use for Sadhan public plugin setup questions.
---

# Connect Sadhan

Read [the connection guide](../../references/mcp-connection.md). The prepared
public task/document endpoint is `https://tm8.sh/sadhan/mcp` and uses OAuth
browser sign-in. Do not send users to a terminal for passwords or install a
local tm8 checkout. Never accept credentials in chat.

A validated ZIP does not prove the endpoint is deployed or a directory listing
approved. This is a release candidate until the hosted deployment is verified.
Report the observed stage accurately.

Guide the user through Connect/Authenticate, Sadhan sign-in, space selection
and permission review. Test with `sadhan_connected_space`, without creating or
editing records. Distinguish expired login, missing membership, wrong space,
missing write scope, unsupported OAuth client, and incomplete deployment.
Never broaden membership or permissions automatically.

The older `/mcp` endpoint is for connected-app tools using dedicated member MCP
tokens. It is separate from this task/document connector. Internal runtime
credentials and those member MCP tokens cannot replace this OAuth sign-in.
