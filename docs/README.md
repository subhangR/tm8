# tm8 documentation

New to tm8? Start with [Getting started](GETTING-STARTED.md). It takes you from a fresh install to your first finished task.

## Use tm8

| Document | What you get from it |
|---|---|
| [Getting started](GETTING-STARTED.md) | Your first hour, in the browser and in the terminal |
| [Features and limits](FEATURES.md) | Everything tm8 does today, what needs setup, and what it does not do |
| [How tm8 works](HOW-IT-WORKS.md) | The parts, the work graph with its kinds and links, and what a restart does |

## Run a server

| Document | What you get from it |
|---|---|
| [Install](ops/INSTALL.md) | What the installer does, its options and what to do when it fails |
| [Operator guide](ops/OPERATOR-GUIDE.md) | A server for several people: HTTPS, accounts, backups and upgrades |
| [Environments](ops/ENVIRONMENTS.md) and [settings](ops/CONFIG.md) | Ports, databases, folders and every setting |
| [Security](../SECURITY.md) | What tm8 protects, what it does not, and safer settings |
| [Session host](ops/SESSION-HOST.md) | Restart tm8 without ending its agents, on servers set up like ours |
| [WhatsApp](FEATURES.md#set-up-whatsapp) and [Slack](../integrations/slack-bridge/SETUP.md) | Connect a chat to your agents |
| [Browser](FEATURES.md#set-up-the-browser) and [saved logins](saved-logins.md) | Let agents use websites |
| [Connected apps (MCP)](mcp-connectors.md) | Give agents access to Notion, Jira, your own servers and others |

## Work on tm8

| Document | What you get from it |
|---|---|
| [Contributing](../CONTRIBUTING.md) | How to report, suggest and send a change |
| [Development](DEVELOPMENT.md) | Run from source, test, find your way around the code, and the hard rules |
| [Architecture laws](architecture/01-LAWS.md) | The rules every design has to follow |
| [Operations by group](api-and-cli/API-CATALOG-GROUPED-GUIDE.md) | What the API offers |
| [How an agent session is put together](harness/HARNESS-ARCHITECTURE-EXPLAINED.md) | What an agent is told, and how it finds its commands |

## Design documents

These were written while tm8 was built, and they explain why things are the way they are. Some describe plans that changed later. When a document and `packages/contract` disagree, the contract is right.

| Topic | Index | Read first |
|---|---|---|
| What tm8 is, its laws and decisions | [architecture](architecture/README.md) | [01-LAWS.md](architecture/01-LAWS.md) |
| Operations and the command line | [api-and-cli](api-and-cli/README.md) | [API-CATALOG-GROUPED-GUIDE.md](api-and-cli/API-CATALOG-GROUPED-GUIDE.md) |
| How agents are started and prompted | [harness](harness/README.md) | [HARNESS-ARCHITECTURE-EXPLAINED.md](harness/HARNESS-ARCHITECTURE-EXPLAINED.md) |
| Messages, channels and chats | [chat-and-messaging](chat-and-messaging/README.md) | [CHAT-SYSTEM-DESIGN.md](chat-and-messaging/CHAT-SYSTEM-DESIGN.md) |
| Single features: memory, loops, worktrees, bridges and more | [features](features/README.md) | |
| The web app | [ui](ui/README.md) | [UI-SPEC-FINAL.md](ui/UI-SPEC-FINAL.md) |
| Who is acting: accounts and agent identity | [identity](identity/README.md) | [IDENTITY-DESIGN.md](identity/IDENTITY-DESIGN.md) |
| Several tm8 servers | [remote](remote/README.md) | [REMOTE-END-TO-END-DESIGN.md](remote/REMOTE-END-TO-END-DESIGN.md) |
| Plugins for Claude and other assistants | [integrations](integrations/README.md) | |
| Closed programs and inherited designs | [history](history/README.md) | |
| Exports from the design tool | [design-canvases](design-canvases/README.md) | |

Documents that belong to a single change:

- **Browser and shopping for agents:** [browser on our own server](browser-simple-mode.md), [browser design](general-browser-runtime.md), [safety](browse-safety-design.md), [chat](browse-chat-design.md), [later phases](browse-phase-cd-design.md), [agent surface](general-browser-agent-surface.md)
- **WhatsApp:** [payment links](whatsapp-payment-path.md), [acceptance](whatsapp-browser-acceptance.md), [comparison of runtimes](whatsapp-browser-runtime-comparison.md), seat changes: [requirements](whatsapp-seat-change-requirements.md), [review](whatsapp-seat-agent-independent-review.md), [evidence 1](whatsapp-seat-bridge-evidence.md), [evidence 2](whatsapp-seat-browser-evidence.md)
- **Connected apps:** [credential boundary](adr/0297-mcp-credential-boundary.md), [apps in tasks and documents](connect-apps-entity-access.md), [release check](verification/connect-apps-release.md)
- **Accounts:** [credentials of a space](credentials/space-credential-share.md), [credentials of a chat](credentials/chat-model-credentials.md)

## In the repository root

- [`HOW-TO-TEST.md`](../HOW-TO-TEST.md) is a hand test for contributors, not a user manual. Its numbers are old.
- [`STATE.md`](../STATE.md) records how the first phase was delivered. Treat it as history.

## How these documents are kept

- Numbered files (`00-`, `01-`) are meant to be read in order.
- A file whose name ends in `-REVIEW`, `-EVIDENCE`, `-VERIFICATION` or `-LEDGER` records what was checked on one day. It is only as fresh as its date.
- Link to a file, not to a folder. Search engines may not open GitHub's folder pages.
- Paths have changed twice. [MOVED-PATHS.md](MOVED-PATHS.md) lists old and new ones. Applied migrations still name old paths, because their checksums must not change.
