# Getting started with tm8

After this guide you have an agent that has done a job for you, and you know how to watch it, write to it and check its work. It takes about half an hour.

Every screen and every command below was tried on 24 December 2026, on a tm8 with an empty database, and the output is what came back. The agent in that test was a stand-in, so what yours writes will differ. If anything else behaves differently, please [open an issue](https://github.com/subhangR/tm8/issues/new/choose).

**Not installed yet?** On a Mac, run `bun run desktop` in a copy of this repository. On a server, run `./install.sh`. The [install guide](ops/INSTALL.md) has the details.

- [Six words](#six-words)
- [Your first hour in the browser](#your-first-hour-in-the-browser)
- [The same in the terminal](#the-same-in-the-terminal)
- [If something does not work](#if-something-does-not-work)
- [Where to go next](#where-to-go-next)

## Six words

| Word | Meaning |
|---|---|
| **Server** | The tm8 you installed |
| **Space** | A team and everything it can see |
| **Project** | A folder with code that agents may work in |
| **Task** | A piece of work |
| **Teammate** | A role for an agent, such as Worker or Reviewer. It does not run by itself |
| **Session** | One run of an agent |

A teammate is *who*, a session is *now*. One teammate has many sessions over time.

## Your first hour in the browser

### 1. Create your account

Open tm8. After `./install.sh` the address is <http://127.0.0.1:4611>.

The first page says **Welcome to tm8**. Enter your name and a password of at least 8 characters, and press **Create account**. Both stay on your server. You need the password again when you sign in from another device.

### 2. Create a Space with a project

1. Press **Create Space & add project** and give the Space a name.
2. Tick **Add a project to this Space**, give the project a name and choose the folder.
3. Tick **Trust this folder for agent execution**. Without it, agents may not work in the folder.

**The folder has to be a git repository with at least one commit.** tm8 gives each agent its own copy of the code, and git makes that copy from a commit. For a new, empty folder:

```bash
git init ~/tm8-hello
git -C ~/tm8-hello commit --allow-empty -m "First commit"
```

### 3. Connect an agent

tm8 works with Claude, GPT, Gemini, Grok, Kimi and DeepSeek ([what each one needs](FEATURES.md#agents)). For Claude or GPT, install its program on the computer that runs tm8:

```bash
npm install -g @anthropic-ai/claude-code   # Claude Code
npm install -g @openai/codex               # Codex
```

tm8 now asks you to **set up your agent tools**. Press **Set up** and sign in, or add your key for Grok or Kimi in the settings under **Agent logins**. If you also connect GitHub, your agents can push branches and open pull requests. That needs GitHub's command line, [`gh`](https://cli.github.com).

You can skip this step if `claude` or `codex` is already logged in on the computer that runs tm8, as the user that runs it. New sessions can use that login.

### 4. Start your first agent

Press **New session** and write what you want, for example:

> Write a price list for three cakes. Each cake has a name, a price and one line of description.

Check the row under the text. There you choose the model, the effort, how freely the agent may act, and the teammate. Then press **Launch**. tm8 creates a task and starts an agent on it.

### 5. Watch it and write to it

- **Agents**, in the bar on the left, says in one sentence who needs you, who is working and who has ended.
- **Open the session** to see the agent's terminal live. You can type into it.
- **Write to it** at any time. Your message arrives as its next input, so you can correct the course without starting again.

### 6. Check the result

Open the task. You see what the agent wrote and what it changed. If the task has acceptance criteria, you also see which ones are ticked. The agent ticks them itself, so look at the result before you rely on it.

## The same in the terminal

Everything above also works with the `tm8` command. If your shell does not find it, use `packages/cli/dist/tm8` in your copy of the repository. It talks to `http://127.0.0.1:4610`. If your tm8 runs elsewhere, set `TM8_BASE_URL` to its address.

### Claim the server

Skip this if you have already made an account in the browser: a server can be claimed only once. On a new server you create the first account like this, on the computer it runs on:

```bash
tm8 auth claim --username you --password '<a password>'
```

```
claimed this Server as you (you)  id_cf84c1ee-…  [owner node-admin]
the claim token is now burned — this node cannot be claimed again
```

From another computer you also need the one-time code: run `tm8 auth claim --show` on the server and add `--token <code>`.

### Create a Space

```bash
tm8 space create "My workspace"
```

```
01a2a9af-0188-7abe-b0ea-a7c02e542889  My workspace
```

The first id is the Space. The commands below need it, so keep it at hand:

```bash
SPACE=01a2a9af-0188-7abe-b0ea-a7c02e542889
```

A new Space already has ten teammates:

```bash
tm8 teammate list --space $SPACE
```

```
01a2a9af-01f9-…  team_member  Dispatcher  v1
01a2a9af-01f6-…  team_member  Dreamer  v1
01a2a9af-01f3-…  team_member  TM8 Helper  v1
01a2a9af-01ed-…  team_member  Crafter  v1
01a2a9af-01e8-…  team_member  Tester  v1
01a2a9af-01e3-…  team_member  Reviewer  v1
01a2a9af-01de-…  team_member  Researcher  v1
01a2a9af-01d9-…  team_member  Planner  v1
01a2a9af-01d4-…  team_member  Coordinator  v1
01a2a9af-01d0-…  team_member  Worker  v1
```

**Worker** does a job itself. **Coordinator** splits it up and starts helpers. **Planner** writes the plan first. **Researcher** finds things out and changes nothing. **Reviewer** reads finished work, and **Tester** runs it. **Dispatcher** looks for the right teammate and starts it.

### Add a project

```bash
git init ~/tm8-hello
git -C ~/tm8-hello commit --allow-empty -m "First commit"
tm8 project add --working-dir ~/tm8-hello --name "Hello" --trust trusted --space $SPACE
```

The answer names two ids. For the next steps you need the `folderId`.

### Create a task

```bash
tm8 task create "Write a price list for three cakes" --space $SPACE \
  --criterion "Each cake has a name, a price and one line" \
  --criterion "Prices are in euros"
```

```
01a2a9af-5f36-…  task  Write a price list for three cakes  v1
```

The criteria say what "done" means. tm8 does not let anyone complete the task while one of them is open. The `v1` at the end is the task's version. It goes up with every change.

### Start an agent on it

```bash
tm8 session spawn --space $SPACE \
  --teammate <teammate-id> \
  --task <task-id> \
  --launch-project <folder-id> \
  --workdir worktree
```

```
session 01a2a9cf-138f-…: admitted
session 01a2a9cf-138f-…: agent
session 01a2a9cf-138f-…: live
01a2a9cf-138f-… access:auto(default) parent:none · credentials anthropic=node github=node
```

Useful options:

| Option | What it does |
|---|---|
| `--workdir worktree` | The agent works in its own copy of the code, on its own branch. Without it, it works in your folder |
| `--model <model-id>` | Another model than the teammate's |
| `--access-mode plan\|safe\|acceptEdits\|auto\|fullAccess` | How freely it may act, from read-only to everything |
| `--mode coordinator` | It splits the work and starts helpers |

You do not know who should do it? Let the dispatcher choose:

```bash
tm8 session dispatch <task-id> --space $SPACE
```

### Watch it

| Question | Command |
|---|---|
| Which sessions are there? | `tm8 session list --space $SPACE` |
| What did the agent say? | `tm8 session transcript <session-id>` |
| What was it told at the start? | `tm8 session launch <session-id>` |
| Which tm8 commands did it run? | `tm8 session journal <session-id>` |

If an agent does something odd, look at `tm8 session launch` first. It shows what the agent really knew.

### Write to it

```bash
tm8 message send --to <session-id> "Prices in euros, please. Rounded to 50 cents."
```

You can write to anything in tm8, not only to sessions. A message on the task stays there for whoever comes next:

```bash
tm8 message send --to <task-id> "Went with euros: the shop has no foreign customers yet."
```

### Finish the task

Often the agent does this itself. By hand it goes like this. If you try too early, tm8 tells you why not:

```bash
tm8 task complete <task-id> --expect-version 2 --by <your-member-id>
```

```
tm8: invariant_violation: all acceptance criteria must be complete first
  tick them first: tm8 task tick <task-id> <criterion-id>... --expect-version <n>
```

Tick the criteria, then complete it. `--expect-version` is the version you read last. If someone has changed the task since, tm8 refuses, so nobody overwrites anybody.

```bash
tm8 task tick <task-id> ac1 ac2 --expect-version 2
tm8 task complete <task-id> --expect-version 3 --by <your-member-id>
```

You find your member id with `tm8 space member list --space $SPACE`.

### The command to remember

```bash
tm8 entity context <any-id>
```

It shows what something is, what belongs to it and the latest messages, for a task, a document or a session. Agents use the same command to find their way.

For everything else, ask the command line itself:

```bash
tm8 help                       # all commands
tm8 help session spawn         # one command, with every option
tm8 help --query "spawn agent" # search, if you do not know the name
```

## If something does not work

| You see | Why, and what to do |
|---|---|
| `base ref not found: HEAD` | The project has no commit yet. Make one: `git commit --allow-empty -m "First commit"` |
| `not a git repository` | The project folder is not under git. Run `git init` and make a first commit, or start the agent without `--workdir worktree` |
| `spawning into an untrusted project requires explicit confirmation` | The project was added without trust. Add it with `--trust trusted` |
| `this session runs on the node's own claude login, and the node has none` | Connect an account in tm8, or run `claude auth login` as the user that runs tm8 |
| The address from the server's log does not open the app | After a plain `./install.sh`, the app is on port 4611. The log may name 4610, which is only the API |
| A published page stays empty, or a connected app sends you to an address that does not open | Add [two settings](FEATURES.md#two-settings-after-a-plain-install) |
| `version_conflict` | Someone changed the entry after you read it. Read it again, then repeat your change |

`tm8 doctor` checks the agent command lines and their logins, the database, git and the server, and says what to do about each problem. More cases are in the [install guide](ops/INSTALL.md#troubleshooting).

## Where to go next

| If you want to | Read |
|---|---|
| see everything tm8 can do, and its limits | [Features](FEATURES.md) |
| understand the graph behind it | [How tm8 works](HOW-IT-WORKS.md) |
| run tm8 for other people, with HTTPS and backups | [Operator guide](ops/OPERATOR-GUIDE.md) |
| connect WhatsApp or Slack | [Chats and channels](FEATURES.md#chats-and-channels) |
| find a design document | [All documents](README.md) |
