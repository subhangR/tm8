# Agent sessions as a separate uid — the root setup

Review **F03**, design doc `01a1fe13` §4, owner decision **D2**. This is the spawner half of the
production refusal: until agent sessions run as a uid that is not the server's, an agent can read
the relay's key files, and `TM8_VAULT_MODE=production` stays refused in code.

The code side is `packages/execution/src/spawn/agent-isolation.ts`. Nothing in it changes behaviour
until `TM8_VAULT_AGENT_RUN_AS` is set: **unset is today's spawn, byte for byte**.

## What the spawner does once the knob is set

Instead of `pty.spawn(shell, ['-c', command])` as the server's own uid, every PTY —
agent sessions, resumes, shell sessions, tool runs and credential logins, because they all go
through the one `PtyHostService.spawn` — execs:

```
sudo -n -u '#<agent uid>' --preserve-env=<names> -- /usr/local/lib/tm8/tm8-agent-exec \
     --set PATH=... --set HOME=... --unset-sudo -- <shell> -c <agent command>
```

- **The target uid is pinned by sudoers**, not by an argument. The only thing the server can do
  through this door is run a command as the agent uid — the capability being granted on purpose.
- **Supplementary groups are cleared** because sudo runs `initgroups()` for the target. node-pty's
  own `uid`/`gid` options are not a substitute: `src/unix/pty.cc` calls setgid+setuid with no
  setgroups, so a child would keep the server's `docker` group and walk back to root.
- **The controlling terminal works** because `use_pty` makes sudo allocate a pty owned by the agent
  uid. Without it, every TUI agent that re-opens `/dev/tty` dies instantly with no output.
- **The environment survives** through `--preserve-env=<names>` (names on argv, never values) with
  the `SETENV` tag; the helper restores the handful of names sudo re-sets itself.
- **A wrong sudoers rule is loud, not silent.** sudo writes its refusal (`a password is required`,
  `not allowed to execute`) to the pty, so it lands in the session's first bytes and in the
  transcript, and sudo's exit status reaches node-pty as the session's exit code.
- **A workdir the agent cannot use refuses the spawn by name**, before any process exists, by asking
  the launcher as the agent uid. That failure is otherwise invisible: the PTY would start, the shell
  would die in tens of milliseconds, and the row would say `running` with a NULL exit code.

`gvisor:<first>-<last>` has no mechanism here. It reports a plan with `enforced: false` and says so
rather than running agents as the server.

## Root setup

Run on the host, as root, in this order. `60000` and `tm8` are examples: use the uid
`TM8_VAULT_AGENT_RUN_AS` will name and the server's own account.

### 1. The agent account

Its private group must be its own, and it must share **no group** with the server — the relay's R4
refuses otherwise, and so does R3 for `docker`.

```sh
useradd --system --uid 60000 --user-group \
        --home-dir /nonexistent --no-create-home --shell /usr/sbin/nologin tm8-agent
id tm8-agent          # uid=60000(tm8-agent) gid=60000(tm8-agent) groups=60000(tm8-agent)
id tm8 | tr ',' '\n'  # must share nothing with the line above — docker in particular
```

For `uids:<first>-<last>`, one account per uid:

```sh
for uid in $(seq 60000 60007); do
  useradd --system --uid "$uid" --user-group \
          --home-dir /nonexistent --no-create-home --shell /usr/sbin/nologin "tm8-agent-$uid"
done
```

### 2. The launcher

```sh
install -d -o root -g root -m 0755 /usr/local/lib/tm8
install -o root -g root -m 0755 \
        /opt/tm8/prod/deploy/vault/agent-launcher/tm8-agent-exec \
        /usr/local/lib/tm8/tm8-agent-exec
# The exec bit is the thing to check, not the size.
stat -c '%U %G %a %F %s %n' /usr/local/lib/tm8/tm8-agent-exec   # root root 755 regular file ...
namei -l /usr/local/lib/tm8/tm8-agent-exec                      # no non-root owner, no group write
```

The spawner refuses to enforce isolation unless this path is canonical, a regular file, root-owned,
`o+x`, not group- or other-writable, and has no non-root or group-writable directory above it. A
launcher the server could replace would be the server granting itself the uid change.

### 3. The sudoers rule

```sh
install -o root -g root -m 0440 \
        /opt/tm8/prod/deploy/vault/agent-launcher/10-tm8-agent-exec.sudoers \
        /etc/sudoers.d/10-tm8-agent-exec
# Edit the account and the uid in it, then CHECK IT BEFORE TRUSTING IT:
visudo -cf /etc/sudoers.d/10-tm8-agent-exec
```

For a `uids:` range, sudoers has no uid ranges — generate the Runas_Spec:

```sh
printf 'tm8 ALL=(%s) NOPASSWD:SETENV: TM8_AGENT_EXEC\n' \
       "$(seq -s ',#' 60000 60007 | sed 's/^/#/')"
```

Confirm the door, as the server's account, and read the bytes back:

```sh
sudo -u tm8 -- sudo -n -u '#60000' -- /usr/local/lib/tm8/tm8-agent-exec -- /bin/sh -c 'id -u; id -G'
# 60000
# 60000      <- one gid, the agent's own. Any further gid, and groups were not cleared.
```

### 4. The directories a lane needs

ACLs, not a shared group: R4 refuses any group the server is in. The default ACL (`-d`) is what
makes every later worktree inherit the grant, so there is no per-spawn host work.

```sh
apt-get install -y acl
# As root: the directories above the data dir are root-owned.
sh /opt/tm8/prod/deploy/vault/agent-launcher/grant-agent-access.sh \
   60000 /home/tm8/prod-data /home/tm8/tm8
```

That grants, and only that: traverse (`x`) down to the data dir — skipping any directory whose mode
already allows it — then read/write plus a default ACL on `worktrees`, `worktrees-pool`, `manifests`,
`clipboard`, `scratch`, `credentials`, `tool-runs`, `tool-workspaces`, and on each launch project (a
worktree's `.git` links into the project's object store, so a lane that cannot write there cannot
commit). It never touches the relay keys, the Postgres cluster or `<data>/binaries`.

`credentials` is granted whole, which means one shared agent uid reaches every member's credential
home. That is today's reach exactly (agents run as the server, which owns the tree), so it is not a
widening — but it is not least privilege either, and it is what the per-session uid allocator below
would fix.

Repeat per uid for a `uids:` range.

### 5. The host facts the relay's own checks need

R1 to R6 are checked by the relay at boot and are documented in `../README.md`; the ones that
usually need a change on a host shaped like today's are `docker` group membership (R3),
`hidepid=invisible` on `/proc` (R5), `LimitCORE=0` on the unit and a `kernel.core_pattern` that does
not pipe (R6). Those belong to the host-hardening task, not this one.

**DO NOT SET THE KNOB ON A HOST THAT HAS NOT HAD THEM FIXED YET.** Part 2 measured R3, R5 and R6
FAILING on today's prod shape — `tm8` is in the `docker` group, which R3 refuses outright — and the
relay's boot checks run **whenever the knob names where agents run**, not only in production mode.
So setting `TM8_VAULT_AGENT_RUN_AS` there stops the relay booting in every mode. Steps 1-4 of this
file are safe to run first and change nothing on their own; the knob goes last, after the host
facts pass and after the owner's decision D1.

## Verification — observed, not assumed

Run all of it. Each step prints what it actually saw.

```sh
# 1. The structural fact the vault gate reads. enforced must be true and reasons empty.
cd /opt/tm8/prod && TM8_VAULT_AGENT_RUN_AS=uid:60000 node -e '
  import("@tm8/execution").then((m) => {
    const fact = m.agentIsolationFact();
    console.log(JSON.stringify(fact, null, 2));
    if (!fact.enforced) process.exit(1);
    console.log(JSON.stringify(m.verifyAgentIsolation(m.resolveAgentIsolation()), null, 2));
  });'
```

`verifyAgentIsolation` runs one command through the real door and reports the uid it actually ran
as, the groups it actually held, whether the curated environment survived sudo and whether PATH did.
`reasons: []` is the pass.

```sh
# 2. NEGATIVE REACH. Every one of these must fail with EACCES / Permission denied.
for path in /etc/tm8-vault-relay/signing.key /etc/tm8-vault-relay/tls.key \
            /home/tm8/prod-data/.tm8 /home/tm8/prod.env; do
  sudo -n -u '#60000' -- /usr/local/lib/tm8/tm8-agent-exec -- /bin/sh -c "cat '$path'" \
    && echo "REACHED $path — STOP, the boundary is not there"
done

# 3. POSITIVE REACH. A lane directory must be readable AND writable by the agent uid.
sudo -n -u '#60000' -- /usr/local/lib/tm8/tm8-agent-exec -- \
     /bin/sh -c 'cd /home/tm8/prod-data/worktrees && touch .agent-write-probe && rm .agent-write-probe && echo WRITABLE'

# 4. A REAL SESSION. Launch one lane with the knob set and read its PTY bytes — not the API's 200.
#    In the session's own terminal: `id -u` must print 60000.
```

A `status=running` row is not a started agent. Read the bytes.

## What this does not do

- **Per-session file isolation under `uids:`.** The uid is a deterministic function of the session
  id (it has to be: a resumed session must come back as the uid that owns the files its first run
  wrote), so two live sessions can share a uid, and the ACL grant is per range rather than per
  session. The F03 boundary is agent-versus-relay, which one shared uid already satisfies; a free-uid
  allocator and per-session ACLs are a follow-up.
- **gVisor.** No mechanism, reported as such.
- **Lifting the production refusal.** That is the vault gate's job, on the strength of the fact this
  module exports.
- **Anything about the host after boot.** The launcher checks are stats taken when the fact is read.
