# A2 independent vault execution review

Owned by task `01a24533-e678-7d90-8fd7-f941767cb85d`. This branch contains
review harness code only. Do not merge it into PR #1514. Product fixes belong to A1.

All credentials, identities, destinations and secret values are synthetic.
The runner allows only its assigned PostgreSQL 16 on `127.0.0.1:55532`.
It changes no shared vault switches, services, account or infrastructure.

Setup from this lane's repository root:

```sh
df -h /data /
export BUN_INSTALL_CACHE_DIR=/home/tm8/prod-data/tools/bun-cache
bun install --frozen-lockfile --ignore-scripts
stat -c %h node_modules/.bun/typescript@*/node_modules/typescript/lib/typescript.js
bash review/a2/cluster.sh start
mkdir -p review/a2/results
ln -s ../../packages/vault/node_modules review/a2/node_modules
/usr/lib/postgresql/16/bin/createdb -h 127.0.0.1 -p 55532 -U tm8 a2_full
TM8_DATABASE_URL=postgres://tm8@127.0.0.1:55532/a2_full \
  flock /tmp/vault-mother-heavy.lock nice -n 10 node db/migrate.mjs up
flock /tmp/vault-mother-heavy.lock nice -n 10 node node_modules/typescript/bin/tsc -b packages/vault packages/server
mkdir -p /dev/shm/a2-pg/browsers
ln -s /home/tm8/.cache/ms-playwright/chromium_headless_shell-1234 /dev/shm/a2-pg/browsers/chromium_headless_shell-1208
ln -s /home/tm8/.cache/ms-playwright/chromium-1234 /dev/shm/a2-pg/browsers/chromium-1208
```

No browser download: the two symlinks reuse this host's existing Chromium 151
(cache revision 1234). The runner uses the existing local shared-library bundle
and pkey shim for this VM. These are explicit host test accommodations, not
proof of production browser sandboxing. The shipped browser E2E harness disables
the sandbox and uses a single process, which must remain a reported limitation.

```sh
bash review/a2/run.sh # full vault suite, existing + independent, heavy lock
bash review/a2/run.sh ../../review/a2/db-permissions.test.ts
bash review/a2/run.sh ../../review/a2/approval-execution.test.ts
bash review/a2/run.sh ../../review/a2/crypto-probes.test.ts
bash review/a2/server.sh # server vault boundary + paste-guard suites, heavy lock
bash review/a2/final.sh <frozen-sha> # rebuild + full vault + server-vault, one heavy lock
bash review/a2/cluster.sh stop # remove only this review's scratch cluster
```

The Vite adapter changes the test harness's *port check only* in memory:
the original `554xx` guard becomes exactly `55532`. Reviewed product source
and migrations are unchanged. On A1's port-guard update the adapter must be
adjusted to that exact guard and remain restricted to 55532.

`db-permissions.test.ts` checks the actual fully migrated database, populated
foreign rows in every member-data vault table, the three vault roles, all
450/451 definer paths, app privileges, hidden session hashes, append-only audit,
and quantifies the admitted global audit-head information leak.

`approval-execution.test.ts` uses the real PostgreSQL store with test-only owner
authentication and driver seams. Valid approvals for the later adversarial probes
are seeded through the real approval builder *before* audit append, so the
new-origin request failure A2-02 does not mask binding checks. Expectations retain
the intended behavior; multiple failures may be manifestations of that one issue.

`crypto-probes.test.ts` runs 128 envelope encryptions, transplant attempts,
wrong-KMS attempts and three salted Argon2id generation/verification cycles.
Only benchmark timings and parameter metadata are retained, never codes or DEKs.
It also checks K1-to-K2 rewrap without changing value ciphertext/nonce and verifies
the exported helper wipes the unwrapped DEK on destination success and failure.

`audit-api-disclosure.test.ts` characterizes A2-01 through both real PG-backed
member handlers: an unrelated owner's own session sees global sequence/hash and
checkpoint metadata with an empty event list. A passing characterization means
the disclosure remains present, not that the security finding is fixed.

`final.sh` verifies that the source tree outside `review/a2` exactly matches the
named target before and after execution. It rebuilds a missing `node-pty` addon
only inside this lane with the installed npm node-gyp, compiler and matching
Node 22 headers (`--nodedir=/usr`, no downloads). The normal install script had
failed because node-gyp was not on PATH; ignoring install scripts left the addon
missing and prevented server PG tests loading. No server check is counted as
executed until the dependency loads and its assertions actually run.

See `findings.md` and the linked tm8 findings doc for the SHA, per-area verdict,
brief MSG 14 tests 1–18 / MSG 2 threats 1–8, open findings and exact receipts.
