---
name: connect-tools
description: Help connect Sadhan (tm8) or fix a connection problem with browser sign-in, the chosen space or permissions. Use for questions about getting the Sadhan plugin connected.
---

# Connect Sadhan

Sadhan is tm8. This plugin reaches it through one remote connector that uses
browser sign-in. Nothing has to be set up on the computer. Do not ask the user
to run anything or to keep a local copy of tm8. Never ask for a password, a
token or a key in chat, and do not use one if it is offered.

## How connecting works

1. The user opens the connect or authenticate control for Sadhan in the client.
2. A Sadhan page opens in the browser. The user signs in there.
3. The user chooses one space they belong to.
4. The user reviews the permissions and allows the connection.

The password stays with Sadhan. The client receives its own access for the
chosen space and nothing else.

There are three permissions. They are reading, creating and editing, and
running agents and chats. The last one is a ticked box on the sign-in page, and
the user can untick it.

Accounts are by invitation. Adding the plugin does not create an account or
give access to a space. Someone without an account can ask the person who
manages their Sadhan space, or Saadhana support.

## Check a connection

Use the tool that shows the connected space. It changes nothing. It returns the
space and what the connection may do. Adding the plugin does not prove a
connection. Say that a connection works only after a tool call has succeeded.
Do not create or edit anything as a test.

## When something is wrong

Work out which case applies before you suggest a fix. Report only what you
observe.

- The client asks for authentication. The user completes the browser sign-in.
- Sign-in is refused. The user checks the username and password on Sadhan
  itself, in private.
- No spaces are offered. The account is not a member of a space. The space
  administrator manages membership.
- The wrong space is connected. The user connects again and chooses the right
  one.
- A change is refused because editing is not allowed. If the user wants the
  change, they connect again and allow creating and editing.
- Agent work is refused. If the user wants it, they connect again and leave the
  box for running agents and chats ticked.
- The connection worked and then stopped. A connection lasts up to seven days,
  and the user can also revoke it. The user connects again. Old sign-in details
  are not reused.
- The service answers with a web page or an error in place of a sign-in
  request. The service is unavailable. Try later, or contact Saadhana support.
- The client cannot do browser sign-in for remote connectors. A client that can
  is needed.

Never try to widen membership or permissions yourself. Only the user can do
that, by connecting again or by asking the space administrator.

Sadhan has two other kinds of connection. One is an older connection for
connected apps. The other is an internal connection for its own agents. Both
are separate from this connector, and nothing from them can stand in for this
browser sign-in.
