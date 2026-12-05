# A2 review harness

This directory is review-only and must not be merged into #1514. Product
sources outside this directory match the reviewed target. See `findings.md`
and the sanitized JSON files in `results` for the verdict and provenance.

The scripts are for the assigned host and private PG16 port **55532** only.
They do not configure shared services. All values in probes are synthetic.
The full suite and delta runner acquire `/tmp/vault-mother-heavy.lock` and
run with `nice -n 10`; single non-browser probe files need no heavy lock.

The review used installed dependencies and existing Chromium revision 1234,
with a private Playwright 1208-name adapter, local libraries and the host pkey
shim. No browsers, container images, Node headers or packages were downloaded.
The test-only Chromium flags do not establish production sandbox hardening.

Reproduction prerequisites, from the repository root:

```bash
# Requires the existing dependencies, PG16 binaries and browser cache.
# cluster.sh refuses to start over an existing /dev/shm/a2-pg.
bash review/a2/cluster.sh start
/usr/lib/postgresql/16/bin/createdb -h 127.0.0.1 -p 55532 -U tm8 a2_full
TM8_DATABASE_URL=postgres://tm8@127.0.0.1:55532/a2_full node db/migrate.mjs up
ln -s ../../packages/vault/node_modules review/a2/node_modules
mkdir /dev/shm/a2-pg/browsers
ln -s /home/tm8/.cache/ms-playwright/chromium_headless_shell-1234 /dev/shm/a2-pg/browsers/chromium_headless_shell-1208
ln -s /home/tm8/.cache/ms-playwright/chromium-1234 /dev/shm/a2-pg/browsers/chromium-1208
```

The lane's optional `node-pty` native dependency was built offline with
installed Node22 headers. `final.sh` records that build if it is missing.
`vitest.config.ts` adapts only the upstream test harness's port allowlist,
restricting it to 55532, without changing product source files.

Commands actually used:

```bash
bash review/a2/final.sh 3d821f536356332b52a4ce09f27c07b93a8fa586
bash review/a2/delta.sh 28ceb0d798bb1157264c373c082db776c4ae3ab6
```

The first was run before the main prerequisite merges (review commit
`4d0e0c4c7` preserves that source state); the second runs at review merge
`38dda05a3` or a later report-only commit. They are historical commands at
different source states, not a sequence to run against one product tree.

The first requires product source equal to its target. The second requires
product source equal to the frozen target and an unchanged `packages/vault`
tree versus the first run. It preserves the full-suite receipt and writes
separate delta receipts. A2-01 tests are disclosure characterizations: a PASS
means the documented audit metadata leak is still present, not repaired.

After all probes and receipts are finished:

```bash
bash review/a2/cluster.sh stop
```

That stops only A2's cluster and removes only A2's scratch, including the
private browser adapter. Raw logs/reports are ignored by git; committed
summaries retain test names/statuses rather than fixture values or traces.
