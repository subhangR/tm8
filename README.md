# tm8

Unified entity-graph rebuild of Maestro. Phase 1 (v1: the node) — one from-contract build (graph engine + facade) + one transplant (execution), shipping a full local-maestro replacement that is natively a collab space.

**Execution bible:** `docs/architecture/09-IMPLEMENTATION-PLAN.md`. Architecture is FINAL (`docs/architecture/00-08`) — implement, do not relitigate. Amendments in `STATE.md` (AM-1: **no Tauri — server + web only**; user-directed 2026-07-25).

**Documentation:** [`docs/README.md`](docs/README.md) is the map — ten sections, each with its own index. Paths changed on 2026-08-02; [`docs/MOVED-PATHS.md`](docs/MOVED-PATHS.md) translates the old ones.

**Which install?** Using tm8 by yourself on a Mac: the **desktop app**. A
long-running node on Linux, or one other people reach: the **server install**,
then [`docs/ops/OPERATOR-GUIDE.md`](docs/ops/OPERATOR-GUIDE.md). Hacking on tm8
itself: the server install's default `dev` slot.

## Desktop app — one command (macOS, Apple silicon)

```bash
git clone https://github.com/subhangR/tm8.git && cd tm8
bun run desktop
```

That's it. The first run installs dependencies (including Electron), builds the
server and the UI, downloads a checksum-verified Postgres 18, and opens tm8 in
its own window. Later runs open in a few seconds; `bun run desktop --no-build`
skips the rebuild. If tm8 is already open, the command just focuses that
window. Quitting the app stops its server and its Postgres; nothing else on the
machine is touched.

- **Needs:** macOS on Apple silicon, [bun](https://bun.sh), Node 22 (the major CI builds on), and network
  on the first run. No Postgres, Docker or service install.
- **Its own node:** its own Postgres (socket-only, so it cannot collide with a
  dev cluster on 5442), an ephemeral HTTP port, and its data under
  `~/Library/Application Support/tm8`.
- **Agents** need a logged-in `claude` or `codex` on the machine, or connect an
  Anthropic/OpenAI account from the launch page when you start a session.

`bun run desktop` is the only launcher; the app is `apps/desktop`, a thin
Electron shell that forks the SAME `packages/server/dist` and serves the SAME
`packages/tm8-ui/dist` a server install does. Icons (tab favicon, PWA, dock)
are all cut from the in-app ribbon mark by
`packages/tm8-ui/scripts/gen-pwa-icons.py`.

## Getting started — server install

```bash
./install.sh          # cluster, database, roles, migrations, build — then RUNS it
```

Needs **node 22** exactly (node-pty's prebuilds are proven on that major; the
installer refuses others), on Linux 22.15 or newer, bun, git and curl; it installs Postgres itself where it
can. Then open **http://127.0.0.1:4611**. That is the whole thing: it ends with the
server and the UI running in your terminal, having verified `/health` says
`db:ok`. `--no-start` installs without starting; `--env prod --service` installs
it as an always-on service instead (systemd on Linux, launchd on macOS — it comes
back after a reboot). On Linux that service install builds from `/opt/tm8/prod`,
so clone there first. Idempotent — re-run it any time. `./install.sh --status`
reports what is installed, migrated and running. Full guide: [`docs/ops/INSTALL.md`](docs/ops/INSTALL.md).

**Agents need a login to run on.** Two ways, as in the desktop app: the
machine's own `claude` or `codex` login (the node's credential, the default), or
an account a member or a space connects under **Settings → Credentials**, which tm8
stores encrypted. For the first, the login must belong to the OS user the node runs
as: on a Linux service that is `tm8`, so `sudo -u tm8 -H claude auth login`. The
installer warns when it is missing, `tm8 doctor` reports presence AND login, and a
spawn on the node's login with none is refused with that command. Install:
`npm i -g @anthropic-ai/claude-code` then `claude auth login` (or
`npm i -g @openai/codex` then `codex login`).

**Now what?** [`docs/GETTING-STARTED.md`](docs/GETTING-STARTED.md) — claim the
node, make a Space, put an agent on a task and talk to it while it works. Every
command in it was run against a fresh install.

**Only the desktop app starts its own Postgres.** `packages/server/src/sidecar/`
runs under the desktop profile (`TM8_DESKTOP=1`) and nowhere else, so `bun
install && bun run dev` on its own gives you a server that logs `graph: NOT
CONFIGURED` and answers `501` to every operation. Run the installer once first,
or use `bun run desktop`.

## Workspace layout

| Package | Role | Runtime |
|---|---|---|
| `packages/contract` | THE LAW: types + zod + operation catalog + WorkspaceEvent + errors. The only shared dependency (T-L12). | any |
| `packages/server` | Graph engine, HTTP/WS facade, event mapper, identity block, derived-truth assembly, sidecar lifecycle, scheduler; serves the built web UI | **node** |
| `packages/execution` | PTY host (server-side spawn — the only spawn path), SpawnService, manifest composition | **node** |
| `packages/cli` | Graph CLI + compat adapter + manifest reader (worker init) | node |
| `packages/tm8-ui` | **The web app — the only one.** Entity-component UI + terminal components; served by vite in dev, as a built bundle in prod | bun/vite |
| `apps/desktop` | macOS Electron shell (`bun run desktop`): one window, forks `packages/server/dist` with a bundled Postgres, loads the UI it serves. No preload, no IPC spawn surface. | electron |
| `db/migrations` | ONE clean migration sequence (no legacy history) | — |
| `tools/conformance` | Contract conformance suite — runs against any base URL (M1 gate artifact) | bun |

The UI is a browser app talking to tm8-server over HTTP/WS — in a browser tab,
or in the desktop window, which is the same web client with no desktop-only
branch (AM-1 ruled out Tauri; the Electron shell was approved 2026-08-21). Agent sessions spawn as server-side PTYs; the `session:spawn` payload shape is preserved verbatim on the server path (R29). Terminals render in the browser via xterm (WebGL renderer on Chromium, DOM fallback); exited-session terminals unmount; log memory is bounded.

## Ports, databases & data dirs

The one table is [`deploy/environments.sh`](deploy/environments.sh) — print it with
`bash deploy/environments.sh`. Everything reads it from there.

| env | server | open | vite dev | pg | database | data |
|---|---|---|---|---|---|---|
| `dev` | **4610** | 4611 | 4611 | 5442 | `tm8_dev` | `~/.tm8-dev/` |
| `staging` | **8887** | 8888 | 18888 | 5443 | `tm8_staging` | `/var/lib/tm8/staging/` |
| `prod` | **17777** | 7777 | — | 5442 | `tm8_prod` | `/var/lib/tm8/prod/` |
| `private` | **7779** | — | — | 5444 | `tm8_private` | `/var/lib/tm8/private/` |

`server` is the node process, always bound to loopback. `open` is what a human
opens — nginx in front of prod, vite in front of dev.

This table used to say prod was 4610 with data in `~/.tm8/`, which described no
instance that has ever existed: prod has been 17777 behind nginx on 7777 the whole
time. Two other files disagreed with it in two further ways. The live topology is
canonical (ruled 2026-08-12) and now lives in exactly one place.

## Hard rules

- **Contract-first:** nothing imports Postgres types or server internals across package lines; `packages/contract` is the only cross-package dependency.
- **Runtime split:** `packages/server` and `packages/execution` run under **node**, never bun (node-pty is broken under bun). Everything else may use bun.
- **No legacy references:** zero Firebase/Supabase references, zero UID-bypass machinery, no imported migration history.
- Verification is scoped: per-package `tsc -b` / `vitest`. Never run parallel vite builds.
- **The UI is `packages/tm8-ui`, and it is the only one.** There were three for a
  while — this package, an Astryx redesign fork mounted at `/ui-2.0/`, and a
  legacy collab-v2 oracle — and the launchers spent months pointed at whichever
  was not being served. All three pointers now name one package; see
  `scripts/lib/ui.mjs`.
- **`bun run build` is `tsc -b` ONLY.** The UI needs its own `vite build`. Skipping
  it ships a stale UI against a new server, with no error anywhere.

## License

tm8 is dual-licensed: open source under the GNU Affero General Public License v3.0
only ([`LICENSE`](LICENSE)), with a commercial licence available from the copyright
holders ([`COMMERCIAL-LICENSE.md`](COMMERCIAL-LICENSE.md)).
