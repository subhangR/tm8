<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.png">
    <img src="docs/images/logo-light.png" alt="tm8" width="132">
  </picture>
</p>

<h1 align="center">tm8: a shared workspace for people and AI agents</h1>

<p align="center">
  Give a job to a team of AI agents. They run on Claude, GPT, Gemini, Grok, Kimi or DeepSeek.<br>
  See who is working, answer the one that needs you, and find every result in one place.
</p>

<p align="center">
  <a href="#quick-start"><b>Quick start</b></a> &nbsp;·&nbsp;
  <a href="#what-you-can-do-with-tm8">Features</a> &nbsp;·&nbsp;
  <a href="docs/README.md">Docs</a> &nbsp;·&nbsp;
  <a href="#questions">Questions</a> &nbsp;·&nbsp;
  <a href="https://tm8-hub.com">Website</a> &nbsp;·&nbsp;
  <a href="https://tm8-hub.com/blog/">Blog</a> &nbsp;·&nbsp;
  <a href="https://tm8.sh">Sign in</a>
</p>

<p align="center">
  <a href="https://github.com/subhangR/tm8/actions/workflows/ci.yml"><img src="https://github.com/subhangR/tm8/actions/workflows/ci.yml/badge.svg?branch=main" alt="Status of the automated tests on main"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="License: AGPL-3.0"></a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/agents-dark.webp">
  <img src="docs/images/agents-light.webp" alt="The Agents page of tm8. Its first sentence says: 1 agent asks you something, 5 are working, 3 ended in the last day. Below it are the question, the five agents with their current step, and the finished ones.">
</picture>

<p align="center"><sub>The Agents page: one sentence tells you who needs you. The screen is real, the bakery in it is made up.</sub></p>

## What is tm8?

An AI agent does a whole job by itself. It reads your files, writes code or text, runs commands and tells you when it is done. Claude Code and Codex are two well-known ones.

One agent is easy to follow. With five, you have five terminal windows. None of them knows about the others, and you notice too late that one has been waiting for your answer.

**tm8 puts your agents and your colleagues into one workspace.**

- **You describe a job, an agent does it.** For a bigger job, a lead agent splits the work and starts helpers.
- **One page shows who needs you,** who is working and who is done.
- **The work outlives the window.** Tasks, messages, documents and pull requests are kept, linked to the job they belong to.
- **You are not tied to one AI company.** Each agent can run on a different model: Claude, GPT, Gemini, Grok, Kimi or DeepSeek.

tm8 runs on your own Mac or server and uses your own AI accounts. It is open source. The name is short for *teammate*.

**Try it:** in a copy of this repository, run `bun run desktop` on a Mac with Apple silicon, or `./install.sh` on a Linux or macOS server. The [quick start](#quick-start) has the details.

## What you can do with tm8

The pictures follow one made-up job: a bakery wants a page where customers can order a cake.

### Run Claude Code, Codex and other agents side by side

Write down what you want and press **Launch**. That creates a task and starts an agent on it. Each agent gets its own copy of your code, in a folder and on a branch of its own (a [git worktree](https://git-scm.com/docs/git-worktree)). So several can work on one project at once. You pick the model, how freely the agent may act, and its role, such as Worker or Reviewer. tm8 calls a role a *teammate*.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/new-session-dark.webp">
  <img src="docs/images/new-session-light.webp" alt="The New session card. The job reads: Make a page where customers can order a cake. Below it you choose the project, the model, the effort, the access mode and the teammate, and press Launch.">
</picture>

### Read what your agents tell each other

Agents hand out work, ask and report by message. **Talk** shows who talks to whom, and you can open a conversation and read it. Here the agent that builds the page asks something only the owner can decide, and the lead passes the question on.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/talk-dark.webp">
  <img src="docs/images/talk-light.webp" alt="The Talk page. Five agents are joined by lines, with the lead in the middle. Beside it is the conversation between the lead and the builder, who asks: Do customers pay online or at the counter?">
</picture>

### Approve the plan before anyone builds

For a new product, agents first write the brief, the prototype and the build plan. tm8 stops three times and asks for your approval. If a page changes after you approved it, tm8 asks you again.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/approve-dark.webp">
  <img src="docs/images/approve-light.webp" alt="An approval in tm8. It lists what you decide on, the brief in version 2 and the prototype in version 3, says what happens next, and has the buttons Approve, Ask for changes and Add a note.">
</picture>

### Follow a result back to its reason

tm8 keeps one graph of the work. A task, the agent on it, the document it wrote and the message that started it are all entries in this graph, and tm8 links them while the work happens. Open one, and you can walk back to who asked for it. This is the bakery job a little later, with two tasks done. [How the work graph works](docs/HOW-IT-WORKS.md#the-work-graph)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/graph-dark.webp">
  <img src="docs/images/graph-light.webp" alt="The work graph of the bakery job. Four agents were launched by the lead. Two finished tasks produced a price list and a drawing, and both are attached to the task that is still open, the order form.">
</picture>

### Start work from WhatsApp

Connect a WhatsApp group and send a list. Each line becomes a task with an agent of its own, and you can ask how it is going, read the result or stop an agent in the same chat.

```text
You   /work
      fix the login timeout on mobile
      add retries to the upload client

tm8   2 workers on it
      1 Fix the login timeout on mobile (keen-otter) — starting
      2 Add retries to the upload client (calm-heron) — starting
      Reply to a line, or @handle, to ask one directly. /workers to check.
```

This needs [some setup on your server](docs/FEATURES.md#chats-and-channels). tm8 links to a number the way WhatsApp Web does and is not an official WhatsApp product. Slack works too.

### Put routine work on a schedule

Some work comes back every day or every Monday. Write it down once as a **loop**, and tm8 starts an agent for it at the time you set. You see when it runs next and how the last run went.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/schedule-dark.webp">
  <img src="docs/images/schedule-light.webp" alt="A list of three loops: a morning report on weekdays at 08:00, flour prices from three suppliers on Mondays at 09:00, and drafts of answers to new reviews every day at 16:00. Each shows its next run and its last run.">
</picture>

### Let agents use websites and your other tools

Agents can open websites, click and fill in forms. You save a login once; the agent signs in with it and is not shown the password. Agents also reach apps you already use, through the [Model Context Protocol](https://modelcontextprotocol.io) (MCP), a common way to connect tools to AI. You can choose from 23, such as Notion, Jira, Linear and Zapier, and add other MCP servers by their address.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/logins-dark.webp">
  <img src="docs/images/logins-light.webp" alt="The Secure vault with two saved logins, one for a flour supplier and one for a delivery service. A note says: do not save your main email or bank login.">
</picture>

The browser is off after a fresh install, and connected apps may need one setting. [How to set them up](docs/FEATURES.md#websites-logins-and-connected-apps)

### And also

| You want to | What tm8 has |
|---|---|
| follow pull requests | Their checks and comments, next to the task |
| know what it costs | What your agents used, in tokens and in dollars at list price |
| work with colleagues | A shared space, invite links, and the roles owner, admin and member |
| look in from your phone | The same app, in the phone's browser |
| use tm8 from Claude | A [plugin](plugins/sadhan/README.md) that connects Claude to a space on tm8.sh |

Colleagues and phones reach tm8 only on a server with HTTPS. The [operator guide](docs/ops/OPERATOR-GUIDE.md) shows how to set one up.

**[All features, with the limits of each](docs/FEATURES.md)**

## Quick start

First choose the AI. You need your own account or key for at least one model, because tm8 does not include AI usage.

| Model | What you need |
|---|---|
| Claude | Claude Code, `npm install -g @anthropic-ai/claude-code`, and an account |
| GPT | Codex, `npm install -g @openai/codex`, and an account |
| Grok or Kimi | Only a key from xAI or Moonshot |
| Gemini | Google's Antigravity command line (`agy`) and an account |
| DeepSeek | Its command line (`dsh`) and a key |

### On a Mac with Apple silicon

```bash
git clone https://github.com/subhangR/tm8.git
cd tm8
bun run desktop
```

Needs [bun](https://bun.sh) and Node 22. The first run builds tm8, downloads a PostgreSQL of its own and opens tm8 in a window.

### On a Linux or macOS server

```bash
git clone https://github.com/subhangR/tm8.git
cd tm8
./install.sh
```

Needs Node 22, bun, git and curl. The installer sets up PostgreSQL, builds tm8 and starts it. Then open <http://127.0.0.1:4611>. To see every step before anything changes, run `./install.sh --dry-run`.

For a server that your team reaches from other computers, follow the [operator guide](docs/ops/OPERATOR-GUIDE.md).

### Your first agent

1. Open tm8 and choose a name and a password. They stay on your server.
2. Create a **Space**, which is a team and everything it shares. Add your project folder and tick **Trust this folder for agent execution**. The folder has to be a git repository with at least one commit.
3. Connect your AI account or key when tm8 asks you to set up your agent tools.
4. Press **New session**, describe the job and press **Launch**.

[Getting started](docs/GETTING-STARTED.md) walks through your first hour, in the browser and in the terminal.

Prefer not to run a server? [tm8.sh](https://tm8.sh) is ours. Accounts are by invitation: see the [plans](https://tm8-hub.com/plans/) or write to support@saadhana.io.

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/architecture-dark.svg">
  <img src="docs/images/architecture-light.svg" alt="How tm8 is built. The app, the tm8 command line and, if you connect them, WhatsApp or Slack talk to the API of your tm8 server. The server keeps the work graph in PostgreSQL. Its runner starts agents in terminals, on Claude Code, Codex, Gemini, Grok, Kimi or DeepSeek, each in its own git worktree. The agents report back with the same tm8 command.">
</picture>

- **One server, one database.** The app, the command line and the agents all use the same API, and everything they do ends up in PostgreSQL.
- **Real tools in real terminals.** tm8 runs the Claude Code or Codex you already know, and agents on other models beside them. You can open the terminal, watch and type.
- **You can see who did what.** Each agent acts under its own name, not under yours.

[How tm8 works inside](docs/HOW-IT-WORKS.md)

## Good to know before you start

- **tm8 is young.** This is version 0.1.0, and there are no releases yet. `main` is what we use ourselves, and it changes daily.
- **Agents are not in a sandbox.** They have the rights of the user that runs tm8. For a first try, use a separate user account or a virtual machine. [More on security](SECURITY.md)
- **You decide how freely an agent acts,** from read-only to full access. By default it runs what it judges safe and asks about the rest.
- **Search is basic.** It looks at titles and short descriptions, not yet at the text inside a document.
- **The server does not run on Windows.** You can open it from any computer with a browser.

## We build tm8 with tm8

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/agent-map-dark.webp">
  <img src="docs/images/agent-map-light.webp" alt="A map of our own agent sessions from August to December 2026: 1,980 on Claude, 392 on GPT, 8 on other models, and 7 people in the middle. Lines are the messages between them. One marked team is a lead with 66 helpers on Claude and GPT.">
</picture>

From 1 August to 24 December 2026 we ran 2,380 agent sessions in our own tm8. Other agents started 1,459 of them. In the same time, [1,379 pull requests](https://github.com/subhangR/tm8/pulls?q=is%3Apr+is%3Amerged+merged%3A2026-08-01..2026-12-24) were merged into this repository.

## Questions

<details>
<summary><b>How is this different from running several Claude Code sessions in terminals?</b></summary>
<br>

In separate terminals, each session knows only its own window. In tm8 the sessions share tasks, documents and messages. One agent can start others and collect their results, a question for you shows up on one page, and what they made stays linked to the task after the session ends. The sessions themselves are still Claude Code, Codex or another agent you chose.

Claude Code can also start subagents inside one session. In tm8 each helper is a session of its own. You can open it and write to it, it can run on another company's model, and if it runs on Claude or Codex you can resume it later.
</details>

<details>
<summary><b>What if two agents change the same thing?</b></summary>
<br>

In code, each agent works on its own branch. If two branches change the same lines, git reports a conflict, as it does between two people. In tasks and documents, tm8 refuses the second change and tells that agent to read the new version first.
</details>

<details>
<summary><b>Which AI agents and models can I use?</b></summary>
<br>

Claude (with Claude Code), GPT (with Codex), Gemini (with Google's Antigravity command line), Grok, Kimi and DeepSeek. You use your own account or key for each, and agents on different models can work on one job.

So far our own teams have mostly used Claude and GPT, and Grok and Kimi only a few times.
</details>

<details>
<summary><b>What does it cost?</b></summary>
<br>

tm8 is free to run yourself. You pay your AI provider for what your agents use, through a subscription or an API key. The hosted version on tm8.sh has its own [plans](https://tm8-hub.com/plans/).
</details>

<details>
<summary><b>Where do my code and data go?</b></summary>
<br>

On your own server, tasks, messages, documents and files stay in your database and on your disk. Agents send what they read to the AI provider you chose, as they do outside tm8. If you connect WhatsApp, Slack, GitHub or another app, data also goes there.
</details>

<details>
<summary><b>Can an agent do something without asking me?</b></summary>
<br>

Yes, within the access you gave it. In the default mode it runs what it judges safe, and it sends ordinary web forms without asking.

tm8 refuses some actions to agents, among them inviting members, connecting accounts, approving a product plan and pressing Merge. On your own computer this guards against mistakes, not against a program that means harm: there, every program counts as you. The guard is much stronger once everybody has to sign in. [More on security](SECURITY.md)
</details>

<details>
<summary><b>Do agents remember things?</b></summary>
<br>

They can write memories, which are short notes that tm8 gives to later sessions. You can read, correct and replace them. Agents do not learn by themselves.
</details>

<details>
<summary><b>What does the name mean?</b></summary>
<br>

tm8 (also written TM8) is short for <i>teammate</i>. It has nothing to do with the STM8 microcontrollers.
</details>

<details>
<summary><b>What is Sadhan?</b></summary>
<br>

You see this name on some folders here. It is what tm8's [plugins](plugins/sadhan/README.md) for Claude and other assistants are called. They connect an assistant to a space on tm8.sh.
</details>

## Documentation

| Read this | To |
|---|---|
| [Getting started](docs/GETTING-STARTED.md) | go from a fresh install to your first finished task |
| [Features and limits](docs/FEATURES.md) | see what works today and what needs setup |
| [How tm8 works](docs/HOW-IT-WORKS.md) | understand the work graph, sessions and restarts |
| [Install](docs/ops/INSTALL.md) and [operate](docs/ops/OPERATOR-GUIDE.md) | run a server, also for other people |
| [Develop](docs/DEVELOPMENT.md) | build, test and find your way around the code |
| [All documents](docs/README.md) | find the design documents behind each part |

On our website:

- **Guides:** [run several Claude Code agents in parallel](https://tm8-hub.com/workflows/parallel-ai-development/), [control Claude Code from your phone](https://tm8-hub.com/workflows/claude-code-from-phone/), [Codex and Claude Code compared](https://tm8-hub.com/workflows/codex-and-claude-code/)
- **Blog:** what we learned from our own agents about [finding out where a document came from](https://tm8-hub.com/blog/graph/), [35 kinds of entries](https://tm8-hub.com/blog/ontology/) and [links that say why](https://tm8-hub.com/blog/relations/)

## Contributing

Bug reports and ideas are welcome as [issues](https://github.com/subhangR/tm8/issues/new/choose). Before you write code, read [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems privately, as described in [SECURITY.md](SECURITY.md).

## License

tm8 is open source under the [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only). If you change tm8 and let others use it over a network, you have to offer them your changed source code. Companies that need other terms can ask for a [commercial license](COMMERCIAL-LICENSE.md).

<sub>Claude and Claude Code are trademarks of Anthropic. Codex and ChatGPT are trademarks of OpenAI. WhatsApp is a trademark of Meta. tm8 is not affiliated with these companies.</sub>
