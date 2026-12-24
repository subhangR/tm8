# Developing tm8

This page is for people who change tm8's code: how to run it from source, where things are, and the rules that keep it working. To use tm8, read [Getting started](GETTING-STARTED.md) instead.

- [Run it from source](#run-it-from-source)
- [Test it](#test-it)
- [Workspace layout](#workspace-layout)
- [Ports, databases and data folders](#ports-databases-and-data-folders)
- [Hard rules](#hard-rules)
- [The desktop app](#the-desktop-app)
- [Where decisions are written down](#where-decisions-are-written-down)

## Run it from source

You need Node 22 (exactly that major; on Linux 22.15 or newer), [bun](https://bun.sh), git and curl.

```bash
git clone https://github.com/subhangR/tm8.git
cd tm8
./install.sh             # once: PostgreSQL, database, dependencies, build, then it runs
bun run dev              # afterwards: server and web app, both reload on changes
```

Run the installer once before `bun run dev`. Without it there is no database, the server logs `graph: NOT CONFIGURED`, and every operation answers `501`.

The app is on <http://127.0.0.1:4611>, the API on port 4610. `./install.sh --status` says what is installed, migrated and running. `bun run doctor` finds the usual problems.

## Test it

```bash
bash tools/ci/check.sh --only typecheck                                    # types of every package
bash tools/ci/check.sh --only typecheck:packages/cli,test:packages/cli     # one package
bash tools/ci/check.sh                                                     # everything, as in CI
bun run hooks:install                                                      # run the fast checks before each push
```

CI runs the same script. Tests of the server, the command line and the migrations need a PostgreSQL that they may create databases in.

## Workspace layout

| Package | Role | Runs on |
|---|---|---|
| `packages/contract` | Types, zod schemas, the list of operations, events and errors. The only dependency that other packages share | any |
| `packages/server` | Graph engine, HTTP and WebSocket API, identity, scheduler. Serves the built web app | **Node** |
| `packages/execution` | Terminals, starting agents, worktrees, transcripts | **Node** |
| `packages/host` | Holds terminals beside tm8, so that a restart of tm8 ends none of them | **Node** |
| `packages/cli` | The `tm8` command | Node |
| `packages/mcp` | The MCP server for agents, and their browser | Node |
| `packages/integrations` | Connected apps and the encryption of their keys | Node |
| `packages/prompt` | What an agent is told when it starts | any |
| `packages/tm8-ui` | The web app, and the only one. Vite serves it in development, the server serves the build | bun, Vite |
| `apps/desktop` | The macOS app: an Electron window around the same server and the same web app | Electron |
| `integrations/whatsapp-bridge`, `integrations/slack-bridge` | The connectors. Each has its own lockfile and is not part of the bun workspace | Node |
| `services/sadhan-connect`, `plugins/` | The connector and plugins that let Claude and other assistants use a space on tm8.sh | Node |
| `db/migrations` | One sequence of migrations. Applied files are locked by checksum: never edit one | |
| `tools/conformance` | Contract tests that run against any tm8 address | bun |

## Ports, databases and data folders

There is one table, [`deploy/environments.sh`](../deploy/environments.sh). Print it with `bash deploy/environments.sh`. Everything reads the values from there.

| Slot | Server | You open | Vite | PostgreSQL | Database | Data |
|---|---|---|---|---|---|---|
| `dev` | **4610** | 4611 | 4611 | 5442 | `tm8_dev` | `~/.tm8-dev/` |
| `staging` | **8887** | 8888 | 18888 | 5443 | `tm8_staging` | `/var/lib/tm8/staging/` |
| `prod` | **17777** | 7777 | none | 5442 | `tm8_prod` | `/var/lib/tm8/prod/` |
| `private` | **7779** | none | none | 5444 | `tm8_private` | `/var/lib/tm8/private/` |

"Server" is the Node process. It always listens on this computer only. "You open" is the port a person uses: nginx in front of `prod`, Vite in front of `dev`.

## Hard rules

- **Contract first.** No package imports PostgreSQL types or server internals from another one. `packages/contract` is the only shared dependency.
- **Node, not bun, for the server.** `packages/server` and `packages/execution` run under Node, because node-pty does not work under bun. Everything else may use bun.
- **One web app.** It is `packages/tm8-ui`. The scripts find it through `scripts/lib/ui.mjs`.
- **`bun run build` does not build the web app.** It runs `tsc -b` only. The web app has its own `vite build`. If you skip it, you ship an old app with a new server, and nothing warns you.
- **Never run two Vite builds at once** in one checkout. They end each other.
- **Migrations only go forward.** Add a new file with the next number. `bun run check:migrations` applies all of them to an empty database.
- **No Firebase and no Supabase.**

## The desktop app

`bun run desktop` is the only way to start it. The app in `apps/desktop` is a thin Electron shell: it runs the same `packages/server/dist` and shows the same `packages/tm8-ui/dist` as a server install.

It is a tm8 of its own. It has its own PostgreSQL 18, which it downloads and verifies by checksum, a port that changes with every start, and its data in `~/Library/Application Support/tm8`. Quitting the app stops its server and its database and nothing else. This is the only profile in which tm8 starts PostgreSQL itself (`packages/server/src/sidecar`).

The icons are cut from the logo by `packages/tm8-ui/scripts/gen-pwa-icons.py`.

## Where decisions are written down

- [`architecture/01-LAWS.md`](architecture/01-LAWS.md): the rules every design has to follow. Read this one first.
- [`architecture/05-DECISIONS.md`](architecture/05-DECISIONS.md): decisions and their reasons.
- [`features/README.md`](features/README.md): one folder for each feature, with its design.
- [All documents](README.md)

When a document and `packages/contract` disagree, the contract is right.
