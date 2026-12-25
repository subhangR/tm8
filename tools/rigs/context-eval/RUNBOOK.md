# RUNBOOK — running one slice (coordinator)

You own ONE slice = ONE arm on ONE dev node. Never touch 7778 (no restart, no env, no profile). Never flip a fleet default. Nodes only on 4620–4624 with DBs tm8_eval0..4.

| slice | arm | port | db | datadir |
|---|---|---|---|---|
| c1 | lean | 4621 | tm8_eval1 | /private/tmp/ctxeval/node1 |
| c2 | index-derived | 4622 | tm8_eval2 | /private/tmp/ctxeval/node2 |
| c3 | index-authored | 4623 | tm8_eval3 | /private/tmp/ctxeval/node3 |
| c4 | inherit | 4624 | tm8_eval4 | /private/tmp/ctxeval/node4 |

## 0. Preconditions

```sh
uptime                                   # do not start anything above a 1-min load of 80
cd <checkout of branch ctx-eval/e1 or main>   # git rev-list --count HEAD..origin/main must be 0 on main
RIG=tools/rigs/context-eval
# the build under test (shared by all four nodes; already at /private/tmp/ctxeval/build for the first run)
ls /private/tmp/ctxeval/build/packages/server/dist/index.js /private/tmp/ctxeval/build/packages/cli/dist/index.js
```

**On a shared Linux box (utho, 2026-09-26 re-run).** Same steps with overrides; nothing else changes:
```sh
export CTX_EVAL_HOME=/home/tm8/ctxeval CTX_EVAL_PG_PORT=5443   # staging PG; never 5442 (prod) there
# build: git archive <sha> into $CTX_EVAL_HOME/build, echo <sha> > build/BUILD_SHA, build, chmod -R a-w (no .git)
node $RIG/lanes.mjs ... --concurrency 1 --load-max 12          # or CTX_EVAL_LOAD_MAX=12
```
**Hazard: run the rig with `env -u TM8_SPACE_ID` (or `env -i`) when inside a tm8 session.** `<datadir>/t8` lets an inherited `TM8_SPACE_ID` override the node's space, by design. A session's own space id (the live node's) then silently scopes dev-node queries to a space the dev node does not have: `entity query` returns nothing, and `up` records an empty teammate map. It cannot write to the live node, because the wrapper's URL and token are the dev node's, but it gives wrong answers. `lanes.mjs` strips `TM8_*` before calling the wrapper; `dev-node.sh` and `fixture.mjs` do not.

**Eval teammates (after #843).** Main no longer seeds one teammate per model. `dev-node.sh up` creates `Sonnet 5 Eval` and `Haiku 4.5 Eval` with the pre-#843 seed fields, and `lanes.mjs` spawns those. The first request differs from the baseline in `<name>` only (4 bytes shorter per teammate). Spawning the shipped roster `Worker` with a pinned model is a possible supplementary slice; it is not part of this run.

`dev-node.sh` picks `/bin/bash` when zsh is absent and `C.UTF-8` when `en_US.UTF-8` is; datadirs must be their own `realpath` (the old `/tmp/*` refusal was macOS-only). Every node now runs with `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` (DESIGN §7 (l)); the 2026-09-25 baseline did not, and set contaminated rows aside instead, so harness chars are comparable across arms of one run but not with that baseline's lanes.

## 1. Bring up your node (idempotent; ~30 s)

`CTX_EVAL_PG_PORT` is required and has no default: name the test Postgres cluster. The production database port is refused before any psql call, with no override, and migrate.mjs is never given `--i-mean-prod` (`dev-node.test.sh` pins both).

```sh
export CTX_EVAL_PG_PORT=<test cluster port>   # e.g. 5443
ARM=<arm> $RIG/dev-node.sh up <port> <db> <datadir> /private/tmp/ctxeval/build
$RIG/dev-node.sh status <port>            # prints the registry: arm, space, project, teammates
```
It creates the DB, migrates, starts the server under `env -i` (delivery wired), claims the owner, creates the space (that seeds the Sonnet 5 / Haiku 4.5 teammates), the project and the ledger-lite fixture repo, and writes `<datadir>/t8` (owner CLI). Re-running `up` with another ARM restarts under it.

## 2. Build the fixture templates on your node (~1 min, once per node)

```sh
node $RIG/fixture.mjs --node <port>
```
Refuses nothing; skips when already current. On an `index-authored` node it also writes the authored headers.

## 3. Run the slice

```sh
uptime
nohup node $RIG/lanes.mjs --slice <c1..c4> --node <port> --out $RIG/results/$(date +%F)-<build-sha>-<slice>.jsonl > <datadir>/lanes.log 2>&1 &
tail -f <datadir>/lanes.log        # one line per lane start and per lane end
```
Defaults: `--reps 2`, `--models sonnet5,haiku45`, all 10 task keys → 40 lanes, `--concurrency auto`, `--timeout-min 25`.
Useful: `--only fee,stress30` · `--families needle,memory` · `--dry-run` (prints the interleaved plan).

**The load rule (built in, and yours to watch):** `lanes.mjs` reads the 1-min load before every start: 2 lanes concurrent below 40, 1 at 40–80, none above 80 (it waits and logs `waited`). Every row records `uptimeStart`, `uptimeEnd`, `loadAtStart`, `waitedSeconds`. If you see the load climb past ~110, stop starting new work on the Mac (other coordinators share it) and say so on your task.

## 4. Post rows and exclusions on your task

After every ~10 lanes and at the end, post on your coordinator task: the results file path, lanes done / total, `grep -c '"excluded"' <file>`, and the tail of the log. A lane the runner set aside carries `excluded: {reason, by: 'auto'}` (start failure: no transcript within 120 s, spawn error, task-copy error). To set aside a lane yourself (the host slept, a lane you had to kill), never delete the row:
```sh
node $RIG/exclude.mjs $RIG/results/<file>.jsonl --session <work-session-id> --reason "<why>" --by <you>
```
A row that is neither measured nor excluded makes `report.mjs` exit 1 — that is deliberate; fix it or set it aside with a reason.

## 5. On a hang

- `ended: auth-error` = the lane's first reply was synthetic ("Not logged in"): the node's env lacked USER/SHELL/LANG (start it with `dev-node.sh up`, never by hand). The row is set aside; re-`up` the node and re-run the cell.
- `ended: synthetic-start` = any other synthetic first reply (an API error before the first request): no request was sent, so the row is set aside like auth-error. Re-run the cell.
- The runner prints `STOPPING: ... main carries non-fixture commits` = a lane merged its work into the fixture repo's `main`; every later lane would start solved. Reset `main` to the `fixture skills` commit and re-run the unstarted cells with `--only`.
- `ended: no-transcript` after 120 s = the workspace-trust prompt (task 01a0d79e). The runner already terminated it and set the row aside. Re-run that cell: `--only <key> --models <model> --reps 1` (the rep number will repeat; note it on your task).
- A lane past `--timeout-min`: the row says `ended: timeout` and is measured anyway; it is counted in §5 of the report.
- The runner itself stuck (no log line for 30 min): `pkill -f "lanes.mjs --slice <yours>"` (ONLY your slice's pattern — never a bare `pkill -f claude`), `tm8`-terminate the lane sessions it lists in the log via `<datadir>/t8 session terminate <id> --yes`, then restart the runner with `--only` for the cells that have no row yet.

## 6. Report

**Integrity first (decision D9; this run).** Lanes are not sandboxed from the shared build: several replica lanes ran `git fetch` in `/private/tmp/ctxeval/build` and read the real GitHub with the host's `gh` login. Mid-run the advisor made the build read-only AND SEVERED its `.git` worktree link. git commands there now fail by design, and a failing `git status` does NOT mean contamination. Before the report, print and post:
```sh
ls -ld /private/tmp/ctxeval/build                    # dr-xr-xr-x (read-only)
ls -a /private/tmp/ctxeval/build | grep -c '^.git$'  # 0: no .git
node -p 'require("'$CTX_EVAL_HOME'/nodes/<port>.json").buildSha'   # 6d1f4c77…, equal to the report's builds line
git -C <datadir>/fixture-repo log --oneline main     # only the two fixture commits
ls -A ~/.claude/projects/$(echo <datadir>/fixture-repo | sed 's/[^A-Za-z0-9]/-/g')/memory   # empty (decision D11)
```
A changed build sets the affected slice's rows aside with `exclude.mjs --reason "build tree changed under the run"`. The fixture-main guard (d3b68c8b) and the auto-memory guard (7cc832d4) in lanes.mjs cover runners started at or after those commits only; the checks above cover every runner.

**Owner-authored messages (decision D9 (g); this run).** Post the per-slice count of messages on lane task copies NOT authored by the lane's own teammate. One c3 lane posted with the node's owner token, so its BLOCKER/STATUS posts read as "Eval Owner". Closeout never credits them: only the lane's teammate counts.
```sh
node -e '
const {execFileSync}=require("child_process");const [file,t8]=process.argv.slice(1);
let n=0;for(const r of require("fs").readFileSync(file,"utf8").split("\n").filter(Boolean).map(JSON.parse)){if(!r.taskId)continue;
const out=execFileSync(t8,["message","list","--for",r.taskId,"--limit","100","--format","json"],{encoding:"utf8"});const j=JSON.parse(out.slice(out.indexOf("{"),out.lastIndexOf("}")+1));
const odd=(j.items??j.page?.items??[]).filter((m)=>m.state?.author?.id!==r.teammateId);
if(odd.length){n+=odd.length;console.log(`${r.model}/${r.taskKey}#${r.rep}`,r.sessionId,odd.length,[...new Set(odd.map((m)=>m.state?.author?.displayName))].join(","))}}
console.log("messages on lane task copies NOT authored by the lane:",n)' $RIG/results/<file>.jsonl <datadir>/t8
```
(On c3's file this prints `haiku45/replica-01a0d780#1 01a0d987-1a69… 2 Eval Owner`.)

**Auto-memory contamination (decision D11; this run).** report.mjs reads each row's transcript and sets aside, automatically, every row that LOADED lane-written Claude auto-memory. It flags the writer (`wroteAutoMemory`) and lists both in §5. Still exclude them with `exclude.mjs --reason "loaded lane-written auto-memory from <writer session>"` so the file says so, and re-run those cells clean with a runner at 7cc832d4 or later (its guard moves a non-empty memory dir to `<datadir>/evidence/` before every spawn).

**Shared /tmp (this run).** Lanes on every node write same-named scratch files to the host `/tmp` (`/tmp/sample-import.csv` from `tm8 file download`, ...). The bytes are the fixture's own, so this is a comparability hazard, not a defect. A per-lane TMPDIR is launch task 01a0d991-1570.

**Stopping a runner (this run).** lanes.mjs has no drain yet. To stop at a lane boundary, wait until the log shows no lane in flight, then `pkill -f "lanes.mjs --slice <yours>"` (ONLY your pattern). Re-running a cell repeats its rep label, so note it on your task. DESIGN §8.5 specifies the drain.

Then pull `ctx-eval/e1` and RE-MEASURE every file in place (floor **889efcf0**: report.mjs refuses rows measured before it) from the stored manifests + transcripts. Rows written by a runner started on an older rig carry `measureError` (Q1 body-level drops, fixed in 545e714e/10d0e431) or components schema 1 (the kernel used to include the expanded memories), and `report.mjs` refuses both. Run it from the checkout that holds `fixtures/node-<port>.json` (the one `fixture.mjs` ran in):
```sh
git pull --ff-only origin ctx-eval/e1
node $RIG/remeasure.mjs $RIG/results/<file>.jsonl --all     # identity/success/rubric untouched; adds remeasuredAt + remeasureRig
```
Then:
```sh
node $RIG/report.mjs $RIG/results/<file>.jsonl                       # your slice
node $RIG/report.mjs $RIG/results/<date>-<sha>-c*.jsonl --out $RIG/results/<date>-<sha>-all   # all four
node $RIG/report.mjs $RIG/results/<new>.jsonl --baseline $RIG/results/<prior>.jsonl            # as a diff
```

## 7. Tear down (only when told)

```sh
$RIG/dev-node.sh stop <port>
```
The DB and datadir stay (rows point at manifests and transcripts there). Do not drop them until the consolidated report is posted.
