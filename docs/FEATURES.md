# What tm8 does today, and where it ends

This page lists what works in tm8, what you have to set up first, and the limits you should know. Every line was checked against the code on 24 December 2026. If something here is not true for you, please [open an issue](https://github.com/subhangR/tm8/issues/new/choose).

"Ready" means it works after a fresh install, on the computer that runs tm8, once Claude Code or Codex is installed there and signed in.

- [Two settings after a plain install](#two-settings-after-a-plain-install)
- [Agents](#agents)
- [Teams of agents](#teams-of-agents)
- [Knowing what happens](#knowing-what-happens)
- [Planning and approval](#planning-and-approval)
- [Tasks, documents and the work graph](#tasks-documents-and-the-work-graph)
- [Scheduled work](#scheduled-work)
- [Code and pull requests](#code-and-pull-requests)
- [Chats and channels](#chats-and-channels)
- [Websites, logins and connected apps](#websites-logins-and-connected-apps)
- [People and access](#people-and-access)
- [Running it](#running-it)
- [What tm8 does not do](#what-tm8-does-not-do)

## Two settings after a plain install

A plain `./install.sh` leaves two things undone. Put these lines into the env file it wrote, `.env.dev.local` in your copy of the repository, and restart tm8. The second line is already there with a `0`: change it.

```bash
TM8_PUBLIC_ORIGIN=http://127.0.0.1:4611
TM8_PREVIEW_ENABLED=1
```

- The first line tells tm8 at which address you open it. Connected apps send you back there after you sign in to them.
- Together, the two lines let tm8 show the web pages that agents publish.

On a server with a public HTTPS address, the first line is that address. Published pages then also need a second host name, `TM8_PREVIEW_PUBLIC_ORIGIN`. Without it, a `prod` server with `TM8_PREVIEW_ENABLED=1` does not start.

## Agents

| What you get | Ready? | Limits |
|---|---|---|
| Agents on Claude (with Claude Code) and GPT (with Codex), side by side | Ready | You need a login for each. These two are what we have used most |
| Agents on Grok and Kimi | Needs your own key | No program to install: tm8 calls the provider directly. We have used them only a few times |
| Agents on Gemini | Needs Google's Antigravity command line (`agy`) and an account | We have little experience with it yet |
| Agents on DeepSeek | Needs its command line (`dsh`) and your own key | We have little experience with it yet |
| Agents on different models working on one job | Ready | You can choose from the [models in this list](../packages/contract/src/launch-models.ts) |
| A model and an effort level for each job | Ready | Some models have no effort levels |
| Access modes: Plan (read only), Safe, Accept edits, Auto, Full access | Ready | Auto is the default. The agent runs what it judges safe. Full access asks nothing. The app calls it Bypass ([code](../packages/tm8-ui/src/domain/launch.ts)) |
| A separate copy of the code for each agent (a git worktree) | Ready | It keeps changes apart. It is not a sandbox |
| A live terminal in the browser, in which you can type | Ready | On a server, agents go on when you close the browser. If you quit the Mac app, they stop |
| A readable transcript, and the changes an agent made | Ready | DeepSeek agents have only the terminal |
| Stop an agent, and resume it later with its conversation | Ready | Resuming works for Claude and Codex agents |
| Teammates: a role, memories and skills that you give to an agent | Ready | A new space starts with nine, such as Worker, Reviewer and Coordinator ([list](../packages/contract/src/house-teammates.ts)). A memory is a note that somebody writes. Agents do not learn by themselves |

## Teams of agents

| What you get | Ready? | Limits |
|---|---|---|
| A lead agent that starts helpers, hands out tasks and collects results | Ready | Start the teammate Coordinator, or choose the coordinator mode. The lead can be wrong, so look at the result |
| A dispatcher that picks who should do a task | Ready | It chooses among the teammates you have |
| Messages between agents | Ready | A message waits until the other agent can read it. If that agent has ended, the message does not arrive and the sender is told |

## Knowing what happens

| What you get | Ready? | Limits |
|---|---|---|
| The Agents page: who asks you, who works, who has ended | Ready | The current step is known for Claude Code agents only ([code](../packages/tm8-ui/src/agents-board/AgentsList.tsx)) |
| Needs you: every open question to you on one page | Ready | Inside tm8 only. There is no email and no phone alert |
| Talk: which agents talk to each other, and what they say | Ready | You read only what you may open. Helpers that run inside one session show up for Claude Code only. A space admin can switch that recording off |
| Tokens and cost by day, model and teammate | Ready | Cost is the list price, not your bill. Codex reports no cost |

## Planning and approval

| What you get | Ready? | Limits |
|---|---|---|
| Craft: plan with an agent while the pages grow beside the chat | Ready | |
| A product with a brief, a prototype, a design and a build plan, and three approvals | Ready | If an approved page changes, tm8 asks again. It refuses an approval from an agent, [as far as that goes](#people-and-access). After the third approval nothing starts by itself ([code](../packages/contract/src/craft-product.ts)) |
| Approve on your phone | Needs [a server with HTTPS](ops/OPERATOR-GUIDE.md) | Writing or rearranging a plan needs a computer |

## Tasks, documents and the work graph

| What you get | Ready? | Limits |
|---|---|---|
| Tasks with acceptance criteria | Ready | A task cannot be completed while a criterion is open. Whoever does the work ticks them, often the agent, so they are no proof of quality |
| Documents, files, drawings and forms | Ready | One person writes at a time. Office files show a simple preview |
| Web pages that agents publish, with every version kept | Needs [two settings](#two-settings-after-a-plain-install) | The pages open only inside tm8 |
| The graph: what belongs to what, drawn as a picture | Ready | [How it works](HOW-IT-WORKS.md#the-work-graph) |
| Your own kinds of entries, with fields you choose | Ready | |
| Protection against overwriting each other | Ready | Every change names the version it was based on. If the entry has changed since, tm8 refuses the change |
| Search | Partly | It finds words in titles and short descriptions, not inside documents |

## Scheduled work

| What you get | Ready? | Limits |
|---|---|---|
| Loops: start an agent or a script every hour, every weekday, every Monday | Ready | By the clock only, not when something happens. After an outage a loop runs once, not once for every missed time ([code](../packages/contract/src/loops.ts)) |

## Code and pull requests

| What you get | Ready? | Limits |
|---|---|---|
| Pull requests with their checks, next to the task and the agent | Needs GitHub's command line `gh` and a login | GitHub only |
| A failed check, a conflict or a review comment goes back to the agent | Needs the same | While that agent runs |
| Merge from tm8 | Needs your own GitHub login | The Merge button is for people, and it refuses while a check is failing or running. An agent that has its own GitHub access can still merge outside tm8, if GitHub lets it |

## Chats and channels

| What you get | Ready? | Limits |
|---|---|---|
| Chat with an agent in tm8, and talk to people and agents in channels | Ready | For now, chats on Codex need version 0.161 to 0.169 of its command line (`npm install -g @openai/codex@0.169`). Sessions also run on newer ones |
| Agents in a WhatsApp group | Needs setup, see below | Groups and your own "message yourself" chat, no private chats with other people. At most 5 jobs in a message and 10 agents at once for a group ([code](../packages/server/src/bridges/commands/executor.ts)) |
| Agents in a Slack channel | Needs setup: [Slack guide](../integrations/slack-bridge/SETUP.md) | You create a Slack app of your own |

### Set up WhatsApp

tm8 links to a number the way WhatsApp Web does. It uses the open-source library [Baileys](https://github.com/WhiskeySockets/Baileys) and is not an official WhatsApp product, so use a number you could do without.

1. Install the connector:

   ```bash
   cd integrations/whatsapp-bridge
   npm ci
   ```

2. Add these lines to tm8's env file. The installer wrote it to `.env.dev.local` in your clone, or to `/etc/tm8/prod.env` on a server. Replace both paths with your own:

   ```bash
   TM8_BRIDGE_RUNTIME_COMMAND='["npm","run","runtime"]'
   TM8_BRIDGE_RUNTIME_CWD=/path/to/tm8/integrations/whatsapp-bridge
   TM8_BRIDGE_RUNTIME_TOKEN_FILE=/path/to/tm8-data/whatsapp-runtime.token
   ```

3. Restart tm8. The connector starts with it.
4. In tm8, open **Settings**, then **Bridges**. Press **Add an account** and link your number, then press **Add bridge** and choose the group.

The keys for your number lie in `integrations/whatsapp-bridge/runtime-data`, inside your copy of the repository. Keep that folder when you clone tm8 again, back it up and keep it private: whoever has it can read and write as your number.

## Websites, logins and connected apps

| What you get | Ready? | Limits |
|---|---|---|
| Agents that open websites, click and fill in forms | Needs setup, see below | An agent sends ordinary forms without asking you. Some sites refuse automated browsers |
| Saved logins that an agent can use without being shown the password | Needs the browser | Used only on the exact address it was saved for. A signed-in agent can do whatever that account allows, so do not save your main email or your bank ([details](saved-logins.md)) |
| Connected apps through MCP: 23, such as Notion, Jira, Linear, Sentry, Canva and Zapier | Needs [one setting](#two-settings-after-a-plain-install) after a plain `./install.sh` | You sign in to each app yourself. Tested end to end with real accounts: Notion and Jira ([list](../packages/integrations/src/providers.ts)) |
| Gmail, Google Calendar, Google Drive, GitHub, Slack and Figma as connected apps | Needs setup: [connectors](mcp-connectors.md) | You register tm8 with each company first |
| Other MCP servers, by address or by command | Ready | You can import the ones you already use in Claude Code or Codex |
| tm8 as a tool inside Claude | Needs an account on tm8.sh | A [plugin](../plugins/sadhan/README.md), published under the name Sadhan |

### Set up the browser

We run this on an Ubuntu server. On other systems we have not tried it.

1. In your copy of the repository, as the user that runs tm8, install the browser that fits this version:

   ```bash
   node packages/mcp/node_modules/playwright-core/cli.js install chromium --no-shell
   ```

   If system libraries are missing, `sudo node packages/mcp/node_modules/playwright-core/cli.js install-deps chromium` adds them.

2. Add `TM8_BROWSER_SIMPLE=1` to tm8's env file and restart tm8.
3. Ask an agent to open a public page and send you a picture of it.

If Chromium does not start on a newer Ubuntu, the system may forbid it to build its own sandbox. [Chromium's guide](https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md) shows how to allow that for Chromium alone. Do not switch the protection off for the whole computer.

## People and access

| What you get | Ready? | Limits |
|---|---|---|
| Spaces, each with its own people and work | Ready | Inside a space, members see nearly everything. There are no private channels |
| The roles owner, admin and member | Ready | There is no read-only role |
| Invite links that you can limit and cancel | Needs [a server with HTTPS](ops/OPERATOR-GUIDE.md) | Whoever opens the link makes their own account and password. tm8 sends no email, so you pass the link on yourself |
| Actions that tm8 refuses to agents | Ready | 91 of them, such as inviting people, connecting accounts and approving a product plan ([list](../packages/contract/src/catalog.ts), marked `humanOnly`). This goes by the agent's own key. In the default mode for one person, any program on the same computer counts as you, so it guards against mistakes only. With `TM8_NODE_MODE=multi` everybody has to sign in, and the guard is much stronger |

## Running it

| What you get | Ready? | Limits |
|---|---|---|
| A Mac app that you build with one command | Ready | Apple silicon only. It runs a tm8 of its own, apart from any server |
| A server on Linux or macOS | Ready | [Install](ops/INSTALL.md). There is no Windows install and no Docker image |
| tm8 on a phone, added to the home screen | Needs [a server with HTTPS](ops/OPERATOR-GUIDE.md) | It needs a connection. A few screens are for computers only |
| Agents that go on after tm8 restarts | Ready | Claude and Codex agents start again by themselves while the server has room. The step they were in is lost |
| Backups | You set this up | [Operator guide, section 7](ops/OPERATOR-GUIDE.md#7-backups-and-restore) |

## What tm8 does not do

- It does not isolate agents from each other or from the server. See [SECURITY.md](../SECURITY.md).
- It does not limit what you spend.
- It does not start work when an event happens, such as a new email. Loops run by the clock.
- It has no voice rooms and no Telegram.
- It does not publish pages to the open internet.
- It works with GitHub, not with GitLab or Bitbucket.
