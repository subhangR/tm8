# How tm8 works

After reading this page you know what happens between **Launch** and a finished task, how tm8 stores work, and where to find each part in the code. It describes `main` as of 24 December 2026.

- [The parts](#the-parts)
- [From Launch to done](#from-launch-to-done)
- [The work graph](#the-work-graph)
- [Two writers, one entry](#two-writers-one-entry)
- [Who may do what](#who-may-do-what)
- [What a restart does](#what-a-restart-does)
- [Where the code is](#where-the-code-is)
- [Words tm8 uses](#words-tm8-uses)

## The parts

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/architecture-dark.svg">
  <img src="images/architecture-light.svg" alt="How tm8 is built. The app, the tm8 command line and, if you connect them, WhatsApp or Slack talk to the API of your tm8 server. The server keeps the work graph in PostgreSQL. Its runner starts agents in terminals, on Claude Code, Codex, Gemini, Grok, Kimi or DeepSeek, each in its own git worktree. The agents report back with the same tm8 command.">
</picture>

**The server** is one Node.js process. It offers 457 operations over HTTP and sends live updates over a WebSocket. The app, the command line and the agents use the same operations. They are listed in one file, [`catalog.ts`](../packages/contract/src/catalog.ts).

**PostgreSQL** holds the work: tasks, messages, documents, links, people and rights. Uploaded files lie in the server's data folder.

**The runner** starts each agent as a normal command line program in a real terminal. You can watch that terminal in the browser and type into it.

**The scheduler** starts loops when they are due, asks GitHub about pull requests, and brings agents back after a restart.

**The connectors** for WhatsApp and Slack are separate small programs. The server starts them if you switch them on.

The server listens only on the computer it runs on (`127.0.0.1`). To reach it from other computers, you put a proxy with HTTPS in front, as the [operator guide](ops/OPERATOR-GUIDE.md) shows.

## From Launch to done

1. You describe a job and press **Launch**. tm8 creates a **task**, and a **session** for the agent.
2. The runner makes a git worktree, which is a separate copy of your project on a branch of its own.
3. It starts the agent, for example Claude Code, in that folder. The agent gets its role, the task, the memories and skills that belong to it, and an access key that is valid for this session only.
4. The agent works. It uses the same `tm8` command you can use, to read the task, ask a question, write a document, link a pull request or start a helper.
5. You can write to it at any time. The message arrives in its terminal.
6. When the work is done, the agent ticks the acceptance criteria and completes the task. tm8 refuses to complete a task that still has an open criterion:

   ```text
   $ tm8 task complete <task-id> --expect-version 2 --by <your-id>
   tm8: invariant_violation: all acceptance criteria must be complete first
   ```

You can see exactly what an agent was told at the start with `tm8 session launch <session-id>`.

## The work graph

Most tools keep tasks in one place, documents in another and chats in a third. tm8 keeps everything as entries in one graph, a small **ontology** of work: there are 35 kinds of entries, and named links between them.

Every entry has an id, a kind, a title, a version, an author and links to other entries. You can discuss any entry, link it, put it under another one and mark it.

| Group | Kinds |
|---|---|
| Work | task, project, loop, story, craft, collection, label |
| Talk | message, chat, channel, form, bridge, voice channel |
| Knowledge | document, file, drawing, graph, memory, skill, spell, style |
| Code | pull request, commit, worktree |
| Running things | session, tool, connected app, published page, credential, container, space link, server |
| People | member, teammate, interaction profile |

You can add kinds of your own, with fields you choose. `tm8 kind list` prints them all with one line each. The list lives in [`kind-info.ts`](../packages/contract/src/kind-info.ts). Two kinds are ahead of the product: there are no voice rooms and no container machines yet.

### Links say what they mean

A link has a direction and a name, so you can ask for exactly one thing, such as everything a task produced. These are the ones you meet most:

| Link | From | To | Written by |
|---|---|---|---|
| `produces` | task | the document, page or file that came out of it | you or an agent |
| `attached_to` | any entry | the task it gives context to | you or an agent |
| `depends_on` | task | the task it waits for | you or an agent |
| `follows_up` | new task | the task it came from | you or an agent |
| `tracks` | task | its pull request or commit | you or an agent |
| `assigned_to` | task | the person or teammate who should do it | you or an agent |
| `working_on` | session | the task | tm8 |
| `launched_by` | session | the session or chat that started it | tm8 |
| `authored_from` | any entry | the session it was made in | tm8 |
| `completed_by` | task | who completed it | tm8 |

tm8 writes the last four itself, because it was there when it happened. Two of them, `launched_by` and `authored_from`, cannot be written by hand at all:

```text
$ tm8 edge create <task-id> launched_by <document-id>
tm8: forbidden: launched_by is recorded by the server when a session is launched
```

It also refuses a circle: if one task waits for a second, the second cannot wait for the first.

The links are what makes the way back possible. Ask for the links of a finished task and you see what it produced, who did it and in which session:

```text
$ tm8 entity context <task-id> --sections connections
title: Write a price list for three cakes
connections (4):
  produces → <id> doc Price list
  completed_by → <id> member you
  assigned_to → <id> team_member Worker
  working_on ← <id> work_session Write a price list for three
```

The meaning of each link and who may write it is in [`edges.ts`](../packages/contract/src/edges.ts). Our blog tells how the [kinds](https://tm8-hub.com/blog/ontology/) and the [links](https://tm8-hub.com/blog/relations/) came about, and what we got wrong on the way.

## Two writers, one entry

Several agents work at the same time, so two of them will want to change the same document. Every entry has a version number that goes up with each change. Whoever saves has to say which version they read. If someone was faster, tm8 refuses the second change:

```text
$ tm8 entity update <document-id> --content … --expect-version 1
tm8: version_conflict: version conflict on <document-id>
  currentVersion: 2
```

The agent then reads the new text and decides again. No change disappears without a word.

## Who may do what

- **Every caller has an identity.** People sign in. An agent gets a key for its one session, and never your own tm8 sign-in. So each message, document and change shows who made it.
- **Spaces are kept apart in the database itself.** PostgreSQL checks with row-level security that the caller belongs to the space, for each read and each change. The [tests](../db/test/rls_negatives.test.mjs) try to get around it and must be refused.
- **91 operations refuse an agent's key,** such as inviting members or connecting accounts. They carry the mark `humanOnly` in the [catalog](../packages/contract/src/catalog.ts). On a server for one person, a program on the same computer that shows no key counts as you. Where that matters, set `TM8_NODE_MODE=multi`, so that everybody has to sign in.
- **On the server itself, agents are not isolated.** They run as the same user as tm8. Read [SECURITY.md](../SECURITY.md) before you give other people access.

## What a restart does

If tm8 restarts, its terminals end, and the agents with them. tm8 notes which agents were at work and starts Claude and Codex agents again, with their conversation, as soon as the server has room. The step they were in is lost. Messages that arrived in the meantime are delivered afterwards.

On our own kind of server setup, a small [session host](ops/SESSION-HOST.md) can hold the terminals instead, so that agents work on while tm8 restarts.

## Where the code is

| Folder | What it does |
|---|---|
| [`packages/contract`](../packages/contract/README.md) | Types, checks and the list of all operations. Everything else depends on it |
| `packages/server` | API, live updates, rights, scheduler and the connectors' other end |
| `packages/execution` | Starts agents, holds their terminals, makes worktrees, reads transcripts |
| `packages/host` | The session host |
| `packages/cli` | The `tm8` command |
| `packages/mcp` | The MCP server that agents use, and their browser |
| `packages/integrations` | The connected apps and how their keys are encrypted |
| `packages/prompt` | What an agent is told at the start |
| `packages/tm8-ui` | The web app |
| `apps/desktop` | The Mac app, a window around the same server and web app |
| `integrations` | The WhatsApp and Slack connectors |
| `db/migrations` | The database, step by step, from an empty one to today's |

To build and test it, continue with [DEVELOPMENT.md](DEVELOPMENT.md).

## Words tm8 uses

| Word | Meaning |
|---|---|
| Server, or node | One running tm8 with its database |
| Space | A team and everything it can see |
| Project | A folder with code that agents may work in |
| Task | A piece of work with a status and, if you like, acceptance criteria |
| Teammate | A role for an agent: a name, instructions, a model, memories and skills. It does not run by itself |
| Session | One run of an agent. A teammate has many sessions over time |
| Chat | A conversation with a teammate in the app |
| Loop | Work that starts by the clock |
| Craft | A set of pages planned together, such as a brief, a prototype and a build plan |
| Bridge | The connection between a WhatsApp group or Slack channel and tm8 |
| Memory | A short note that later sessions get to read |
| Skill | Instructions for a certain kind of work, given to a teammate |
