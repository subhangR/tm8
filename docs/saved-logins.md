# Saved logins (Settings, Secure vault)

A person saves a website login once. Their agents sign in with it, in their own browser, and are never shown the password.

Open this before changing how agents sign in to websites, before deploying migration 466, or when someone reports that an agent cannot sign in.

## What people see

- **Settings, Secure vault:** add, rename, share, change or delete a login, and see when an agent used it. A saved password can be replaced or deleted, never shown.
- **WhatsApp:** when an agent needs a login nobody has saved, its person gets a one-time link in the chat. That includes a session the WhatsApp agent started to do the browsing. The page saves the login, or hands it over once without saving. The same kind of link asks for the code a site texts.

## What agents get

| Tool | What it does |
| --- | --- |
| `browser_login` | Fills in and submits the sign-in form on the page the browser is on, then enters the code if the site asks for one. With no saved login it sends the link and waits up to 4 minutes. |
| `browser_add_login` | Sends the link for a site ahead of time. Does not wait. |

Agents without a WhatsApp chat are told where their person can add the login.

## The rules

1. **One exact address.** A login saved for `account.shop.com` is not used on `shop.com` or any other name. `www.` is the one exception. The address is part of the seal, so a row edited in the database does not open.
2. **Who asked last decides.** A session acts as the person who launched it, whoever writes to it, and anyone may write in a WhatsApp or Slack group. So its own person gets all their logins, another member only shared ones, someone outside the space none. A browser that is already signed in closes once an outsider asks for something. A chat turn acts for the member who asked; an outsider's turn has no browser. How tm8 tells is below.
3. **People manage, agents use.** Saving, sharing and deleting need a browser session. Agent tokens, terminal (`cli`) tokens and tool runs are refused, in the server and again in SQL.
4. **One try.** A refused sign-in is reported, not repeated. After 3 failures in a row a login is paused until it is saved again. 20 uses an hour at most.
5. **Not used on:** pages for creating an account or changing a password, card and payment pages, codes that approve a payment, http pages, and forms that send to another site.

### Who asked a session

A request is a message on the session, a message delivered to it from elsewhere (its task, or a group message addressed to it by handle or reply), an answer to a link its agent sent, or its start. The latest one counts.

- **Passed on by another agent,** by a message or by starting the session: whoever last asked that agent, at that moment, and so on back to a person.
- **A schedule:** the person who set it. One an agent set up has no person, so it gets no login. Neither does one that goes through a dispatcher.
- **Notices tm8 posts itself,** such as a failed CI check: nobody asked.
- **Typing in the session's terminal** is not recorded, so it does not count. Send a message instead.
- **When tm8 cannot tell,** no login is used. A handoff from an agent and an agent's answer to an attention request do not say which session they came from.

Only what the server recorded is followed: 399's bridge origins, and the `authored_from` edge it writes from the caller's token. `launched_by` is not, because whoever launches a session says what it is (343). The rule is `internal.saved_login_request` and `internal.saved_login_asker` in migration 466.

## What this protects against, and what it does not

The password never appears in an agent's context, a chat, a log, a screenshot or a message, and cannot be typed into another site.

**It is not a boundary against a hostile process on the server.** Agents run as the server's own OS user (migration 464). An agent that has been turned, and has a shell, can reach the node key and with it every credential stored on the node, these included. That is already true of the vendor keys and tokens tm8 stores. It ends when agents run as another OS user or in a container. Until then, tell people to leave out their main email and their bank; the page says so.

**The rule follows requests, not influence.** A web page, a document or a task description written by an outsider can still mislead an agent that reads it on its own person's behalf.

An agent that is signed in can do what the account allows. Paying, booking and checking in stay refused, as before.

## Deploy

- Migration **466** adds three tables and their functions, one lookup for WhatsApp bridges, and a trigger on `members`: a member who leaves takes their logins with them. It changes no existing column or row. Apply it before the new server starts.
- No new setting. It uses `TM8_BROWSER_SIMPLE=1`, and `TM8_PUBLIC_ORIGIN` with the same value in `TM8_BROWSER_CAPTURE_ORIGIN` for the links. With either missing, logins can be saved in Settings but no links are sent.

Check, replacing `<origin>`:

```sh
curl -s <origin>/browser-input | grep -c 'Add your login for'   # 1. If it is 0, links open the app instead of the form.
curl -s -o /dev/null -w '%{http_code}\n' <origin>/v2/spaces/00000000-0000-4000-8000-000000000000/saved-logins   # 401
```

Then, signed in: save a login for a test site in Settings, and ask an agent to sign in there. The entry should say "Last used just now: signed in".

## Undo

Deploy the previous build. The tables can stay; the older build ignores them. `db/rollback/466_saved_logins.down.sql` removes them and every saved login with them.

## Two older faults this fixes

- `/browser-input` was answered by the static handler with the app, so no one-time link ever opened its form on a node that serves the UI. The service worker had to leave the address alone too, or it would have stored the form as the app's start page.
- A WhatsApp chat's agent could never start a browser. The server looked up which bridges were ready as the bridges worker, whose claims name no identity, so row security returned nothing.
