# Vault operator procedures: rotation, restore, audit and host separation

When to use: open before planning a vault key rotation, synthetic restore drill,
audit review or the admin's process-separation work.
Summary: design and verification procedures tied to brief MSG 4/5/9/10/13/15,
with explicit implementation gaps, rollback boundaries and evidence to retain.

**Status: proposed operations; not executed on a host.** This document authorizes
no deploy, restart, root change, cloud resource or real secret. The vault and paste
guard stay OFF in shared environments. Only fake data in isolated test processes
is allowed in the current program. Real secrets require the recorded independent
security review and penetration test in MSG 15, plus the outstanding owner and
host decisions in [README §6](README.md#6-open-before-real-secrets-gate-items).
The broker decrypts during use; its process and the destination browser/site are
trusted. Neither an owner nor an administrator gets a reveal/export capability.

This supplements [README](README.md); that file remains authoritative for shipped
knobs and boot refusals. References below describe the A3 base
`3d08e6f57d9450a6d61bfb661cde3958fc4a650e` on PR #1514's head, with the KEK
section reconciled to repair `c76f1da5b474602d858007fa33ddeaa5582cc920`. Reconcile
A1's final integration SHA with these procedures before using them.

| Procedure | Brief | README cross-reference |
| --- | --- | --- |
| KEK/DEK rotation | MSG 4, 9; outage MSG 13.5 | §5 Modes, Database; §6 Database and keys |
| Relay TLS/signing-key retirement | MSG 5, 9, 15 | §5 Topology A, Relay key isolation; §6 F03 |
| Checkpoint signing-key rotation | MSG 4, 10, 13.7/12 | §5 Files the operator creates → Checkpoint sink |
| Restore with non-revival | MSG 9, 13.13; MSG 14 test 17 | §4 Rollback; §5 deletion ledger and checkpoint sink |
| Audit review and alerts | MSG 10, 13.7/10/12, 15 | §5 checkpoint sink; §6 Durability and alerts |
| Admin host separation | MSG 4, 5, 9, 10, 13, 15 | §5 Topology A, Relay key isolation, Plaintext in broker memory; §6 Platform |

## Evidence and roles for every change

Record the approved scope, operator/reviewer, code SHA, environment, UTC window,
public key/version identifiers, pre/post audit heads, result counts, and rollback
decision in the change task. Keep only metadata in tm8. Never paste keys, raw
capture links, passcodes, bearer cookies, DB credentials or plaintext fixtures into
messages. Restricted evidence gets its own access controls; scan before sharing.

The owner authorizes security-property changes with a fresh passkey assertion.
The key custodian handles KMS versions and public certificates. The host admin
alone prepares OS isolation. A separate security reviewer compares the independent
checkpoint witness and signs the result. No individual should both edit the DB
history and certify its witness. The broker identity has only its KMS/DB/API
permissions; an agent identity has none of the keys or administrative credentials.

## Key rotation

### KMS KEK: re-wrap DEKs only (primitive shipped; batch operation still design)

The intended MSG 4 operation changes only each DEK's wrapping and KEK reference.
It must not decrypt/re-encrypt the stored secret payload, change its DEK, revive a
tombstone, or roll a security version backward. KEKs remain inside managed KMS;
a wrapping operation can transiently expose a DEK only inside the trusted broker.

**Implemented in repair `c76f1da5b`:**
`packages/vault/src/crypto/aead.ts:valueAad` now binds only immutable item, owner
and value version. `rewrapSecretVersion(source, destination, record, parts)` is an
exported crypto primitive: unwrap the existing DEK with the source provider,
wrap that same DEK with the destination, return a new envelope with changed
`kekId`/`wrappedDek`, copy the unchanged nonce/ciphertext, and wipe the owned DEK
in `finally`, including destination-wrap failure. The primitive never opens the
secret payload or persists the result. A1 reports crypto **19/19** passing,
including K1→K2 value read, unchanged payload bytes, owner/version binding and
failure-buffer wiping; A3 inspected the change but did not rerun that suite.

The old base bound mutable `kekId` into value AAD and could not support this
rewrap. The repair deliberately changes that pre-launch format: the program has
no real ciphertext, so the owner selected no compatibility migration. Recreate
old synthetic fixtures rather than implying old-format ciphertext is readable.
Any unexpected existing ciphertext requires an explicit compatibility decision
before use; never rewrite its wrapping metadata blindly.

**Operational prerequisite still open:** no bulk admin command, authorized
maintenance API, durable batch journal or compare-and-swap persistence drill ships
with this primitive. `gcp/kms.ts:unwrap` still accepts only its instance's configured
active CryptoKey ID; migrating between distinct keys needs correctly selected
source/destination providers and mixed-key reads until migration completes. Require
reviewed authorization, bounded DEK handling, CAS on the original envelope and
item/value version, deletion exclusion, metadata-only audit and restart-safe
progress before scheduling a real batch. Compute outside the write transaction;
then perform the comparison, replacement and audit together in one transaction:

```text
read current item/version and source envelope
candidate = await rewrapSecretVersion(sourceProvider, destinationProvider, envelope, parts)
compare current active item/version and complete envelope to the original snapshot
if unchanged: atomically replace only kekId/wrappedDek and append metadata audit
otherwise: discard candidate, reread; never overwrite an item update or tombstone
```

This is the persistence design, not an existing CLI or SQL script. KMS automatic
rotation within the same CryptoKey name is separate from migrating stored
wrappers; old KMS versions still protect old wrappers until re-wrapped.

1. Custodian records old/new KEK references, retention/backup dependencies and an
   independently verified checkpoint. Keep old decrypt capability while any live
   row or retained backup requires it. Do not destroy or disable a version yet.
2. In a fake-data fixture, prove source-KEK and destination-KEK reads, updates
   during rotation, deleted-item exclusion, wrong-owner AAD rejection and KMS outage
   refusal. A paused/resumed batch must neither skip nor duplicate committed rows.
3. After the batch integration and an approved change window exist, switch new wraps
   to the approved version, with both required unwrap routes available. Process
   small batches: unwrap DEK with original `dekAad(item, owner, version)`, wrap the
   same DEK under the new KEK, atomically replace wrapping metadata if unchanged,
   and zero owned DEK buffers in `finally`. Skip deleted/superseded rows.
4. Verify old/new wrapper counts, stable item versions, unchanged secret nonce and
   ciphertext bytes/digests, successful local-fixture use, failed transplant,
   successful full chain and retained-anchor verification, and no leaked canary.
   An item updated concurrently must retain the newer value and fresh DEK.
5. Only retire old decrypt access after no live wrapper needs it and all retained
   backups have expired or a separately verified recoverable path exists. Custodian
   and reviewer record the retention decision. Never delete audit verification keys.

Rollback: stop the batch; preserve its journal. Already committed new wrappers
remain readable. Before compromise/retirement, switch new wraps back and use the
same reviewed re-wrap path to reverse committed rows if needed; never restore an
old whole DB over newer revocations. If a key is compromised, do not re-enable it:
keep sensitive operations unavailable and roll forward with fresh key material.
KMS errors fail capture/use closed, with no plaintext queue (MSG 13.5).

### DEK: every item value update

`encryptSecretVersion` already generates a random 32-byte DEK and a fresh 12-byte
AES-GCM nonce for each value version. The repaired AAD binds item, owner and value
version independently of the wrapping KEK identity. Use the owner's write-only capture/update flow;
if the upstream credential was exposed, rotate it at its source first (MSG 9).
A metadata-only edit is not a value update and must not be described as DEK rotation.

1. Record item ID and current version only. Obtain fresh step-up for any security
   property change. Submit a replacement through the secure authenticated channel.
2. Verify a higher value version, new wrapped DEK and nonce, and `item.updated`
   audit event. Test only via a local fixture returning a fixed success outcome;
   no endpoint or assertion should print the value. A wrong owner/version must fail.
3. Force a KMS failure in the fixture: update must fail without a partial version.
   Confirm the previous authorized value remains the current version on failure.

Rollback: a failed transaction leaves the previous version active. After a successful
update, correct a bad credential by another owner update (a new version and DEK).
Do not reactivate an exposed old credential or use a backup to erase later changes.
Old backups may contain old wrapped DEKs until retention expires; deletion is not
instant cryptographic erasure while those backups and the KEK still exist (MSG 9).

### Relay mTLS certificate and Ed25519 request-signing key

The broker pins one exact client certificate DER fingerprint. Signing and TLS
keys are different key pairs. The retired list fingerprints are **public-key SPKI
DER** digests, not certificate fingerprints. Set the same retired list on relay
and broker; it allows at most 256 entries. Before reaching that limit, require a
reviewed retention/compaction design; never silently drop compromised-key entries.

Listed commands for the approved key custodian, **not executed here**:

```sh
# Public outputs only; inputs remain in restricted private directories.
openssl x509 -in relay-new.crt -outform DER | sha256sum
openssl pkey -in relay-old-tls.key -pubout -outform DER | sha256sum
openssl pkey -in relay-old-signing.key -pubout -outform DER | sha256sum
openssl pkey -pubin -in relay-old-signing.pub -outform DER | sha256sum
```

1. After OS isolation is proved, issue fresh TLS and signing pairs through the
   approved PKI/key process. Treat all keys accessible to old agent sessions as
   compromised. Private files are canonical regular files, owned by the holder's
   UID and `0600`; parent directories are non-agent-owned and not group-writable.
   Check TLS key/cert match, validity, non-CA leaf and exactly one trusted CA PEM.
2. Schedule an outage: one pin and one signing public key means no dual-pin grace
   period. Drain new operations and reconcile UNKNOWN operations before any retry.
   Record both old SPKI hashes in `TM8_VAULT_RETIRED_KEY_SHA256` on both sides.
3. In the approved future change, update broker `TM8_VAULT_RELAY_CLIENT_CERT_SHA256`
   to the new certificate DER hash and `TM8_VAULT_RELAY_PUBLIC_KEY_FILE` to the new
   signing public key. Update relay `TM8_VAULT_RELAY_TLS_*` files and
   `TM8_VAULT_RELAY_PRIVATE_KEY_FILE`. Admin restarts broker then relay in the
   approved window. During mismatch, requests must fail closed.
4. Verify the new relay reaches only the intended broker; wrong CA, wrong pin,
   expired certificate, old TLS key in a newly issued certificate, old signing key
   and unsigned/wrong-version attestation all fail before a sensitive handler.
   Old key boot is refused (R7/B2); new key is accepted; retired list agrees.
5. Verify a cross-member forgery attempt from an actual spawned staging agent
   cannot impersonate the owner. Required staging proof is not supplied by unit
   tests. Review `vault_broker_mtls_peer_refused` counters; automatic alerting for
   this event is not implemented at the base. Retain old public metadata, securely
   retire private keys and record their hashes without printing their contents.

Rollback: before retirement and only for a demonstrably unexposed key, an approved
outage could restore matching cert/pin/public-key configuration on both sides.
After retirement or suspected exposure, never remove a hash or re-enable an old
key to regain availability: issue a second fresh pair and roll forward. Keep the
vault unavailable until keys and boundary agree. Shared environments remain OFF
throughout this program; no instruction here opens the production gate. Note the
opposite dependency: once a key is retired and its hash is listed,
`TM8_VAULT_RETIRED_KEY_SHA256` is non-empty, which is what gate check G2 requires
of a production boot (an empty list means the exposed `pre_review` keys were never
rotated).

### Checkpoint signing key version

`TM8_VAULT_GCP_CHECKPOINT_KEY_VERSION` names an asymmetric KMS CryptoKeyVersion.
The verifier accepts older versions of the **same CryptoKey**, fetches their public
keys and verifies signatures. A different CryptoKey is not accepted by that path.
Production requires the GCS sink and existing locked retention; local file witnesses
are for synthetic/dev drills only. No bucket, key or retention policy is created here.

1. Custodian selects an approved new signing version under the same CryptoKey.
   Record full old/new version names, algorithms and public-key digests. Preserve
   access to public keys for every retained checkpoint; do not destroy old versions.
2. On fake fixtures first, switch the signing version and restart only in the
   approved future window. Startup must verify the previously retained old-version
   anchor before serving, and new advanced heads must carry the new key ID.
3. Read the new object back from the independent sink, verify its canonical
   `checkpointSigningInput` bytes and signature using that version's public key,
   then require its exact seq/hash in the DB chain. Test old-version verification,
   foreign-key rejection and bad-signature refusal across a fresh process restart.
4. Confirm no gap beyond the configured anchor budget. Preserve old public-key
   access across backup retention. Disabling/destroying a KMS version may prevent
   retrieval on a cold start even when a running process cached its public key.

Rollback: for an unexposed old signing version, restore its configured version
within the same CryptoKey. Keep all new-version checkpoints and their verification
keys: rollback never deletes or overwrites witness objects. Compromise requires a
fresh version and independent investigation; a chain signed with a compromised key
cannot be made trustworthy merely by signing it again.

## Backup and restore drill (MSG 13.13, MSG 14 test 17)

Run only on an approved fresh isolated environment with synthetic items and local
fixture origins. It needs a new PG16 scratch cluster on an allocated port, a fresh
broker process, and separate ledger/checkpoint witness copies. Never use ports
5442/5443/5444 on this host. A3 has no allocated PG port and runs no DB drill itself.
A2/final cross-check own their assigned clusters; do not borrow them while active.

Back up ciphertext DB state, schema/migration checksums and code version. Hold KMS
key access separately. Keep the current append-only deletion/revocation/consumption
ledger on separate media and back it up independently, never roll it back with the
DB. Keep the independent retained checkpoint history independently too. Record
ledger length/digest, newest anchored seq/hash and backup boundary as metadata.
The ledger is mutable by its owner/root; separate media and access control remain
necessary. In particular, revoke can commit while ledger append fails: repair by
retrying the revoke and verifying its durable ledger line before certifying backups.

1. Build fake records: a live control item L; deletable item D; a different shared
   item G with a use-only grant; and item A with an approved one-use origin approval.
   Record only their IDs, versions, operation IDs and expected outcomes. Take a
   synthetic DB backup **before** deletion/revocation/consumption (`B_before`).
2. Delete D, revoke G's grant, and consume A's approval once under operation O.
   Confirm the ledger has all three durable records and audit has matching events.
   Advance and retain a checkpoint; take `B_after` including that anchored head.
   Preserve the latest ledger and sink; do not overwrite them with either DB backup.
3. **Rollback detection negative control:** restore `B_before` into a fresh scratch
   DB and attempt a fresh broker start with the latest retained sink. Expected:
   `vault_audit_anchor_failed` reason `anchor_rollback` and refused startup/no socket.
   A DB older than its witness must not be made functional by discarding anchors.
4. **Non-revival drill:** in a separate synthetic fixture scenario whose checkpoint
   witness is consistent with its DB backup (hold checkpoint advancement during
   those three fixture mutations), restore the pre-mutation DB and supply the
   surviving latest ledger. Before listening, the fresh broker replays D/G/A.
   It must then verify/anchor the resulting chain before serving. Never manufacture
   this scenario by deleting a newer retained checkpoint. Use the existing store
   conformance and broker-main harness to control the fixture's checkpoint timing.
5. Verify D is tombstoned, current secret absent; G is revoked and its recipient's
   next fill refuses without invoking the worker; A remains consumed, bound to O,
   and cannot authorize a new operation. If its backup was PENDING instead, replay
   expires it, so it cannot be approved afterward. Retry O must not create another
   external effect. A new use must require a new approval. L still works against
   the local fixture, without returning plaintext to the caller.
6. Verify `item.tombstone_replayed`, `grant.revoke_replayed` and
   `approval.consume_replayed` once each for the applicable records. Restart again:
   zero additional replay changes; no duplicate effects. Check full chain and
   sink read-back, zero canary matches, zero unexpected worker calls.
7. **Functional recovery:** restore `B_after` (or later authenticated recovery
   data that contains the exact retained head) into another fresh scratch DB,
   replay the latest ledger and verify the independent sink. L works; D/G/A stay
   dead. A missing/corrupt ledger, mismatched item identity or missing witness
   means STOP, not an empty replacement ledger or a new genesis chain.
8. Destroy only the drill's cluster, scratch files and fake keys under its own
   owner after recording the report. Keep metadata receipts and scanned evidence.

Expected report (these are required outcomes, not a claim the drill has run):

| Check | Expected result |
| --- | --- |
| Backup before retained head | `anchor_rollback`; no listening broker |
| Compatible DB + latest ledger | D tombstoned, G revoked, A consumed/expired before listening |
| Replayed ledger a second time | 0 changes, no extra external effect |
| Live control item | fixed fixture success; metadata only |
| Restore containing retained head | chain `verified`; sink seq/hash is in chain |
| Damaged ledger or changed signature | refused startup / `audit_unavailable` |
| Logs, worker streams and crash artifacts | 0 raw/encoded canary matches |

Existing regression entry points, to run by the stream with its own PG16 process:

```sh
# From packages/vault; URL must name that stream's throwaway cluster.
# Do not run with an inherited production URL or a shared mode setting.
bun run test test/store/postgres.test.ts test/actions/restore.test.ts \
  test/store/deletion-ledger.test.ts test/broker/main.test.ts --maxWorkers=2
```

The PG conformance tests use real PG16 `pg_dump`/restore and share test 17 with the
memory store. `broker/main.test.ts` covers actual startup refusal against a newer
file-sink anchor and ledger replay before binding. These regressions do not prove
an operational restore against a real retained GCS bucket; that remains external.
On this host a multi-file run uses the program's heavy-run flock and own cluster;
no such run was performed in A3.

Rollback of the drill means discard the isolated drill environment. For a real
recovery incident keep ingress unavailable, preserve evidence, repair forward from
a backup containing the retained head and the current ledger, then repeat all
checks. Never restore an old ledger/sink, bypass audit gates, reset terminal states
or blindly retry UNKNOWN irreversible operations to regain availability.

## Audit-log review and alert triage

The authenticated owner's `vault.audit.list` is member-scoped metadata; agents
cannot use it as an export path. `vault.audit.verify` returns `status`,
`checkedThroughSeq`, `headHash`, `firstBrokenSeq` and checkpoint summary. Its
`checkpoint` field is the DB receipt, **not** independent sink evidence. The
verification verdict consults the sink; the reviewer must still compare that
witness directly when certifying a restore or investigating tampering.

At shift start and after rotation, restore, release or an alert, the reviewer:

1. Records last approved head, current UTC time, configured checkpoint period,
   full-verify period and anchor budget. Check `vault_checkpoint_sink` is healthy;
   production requires retention `locked`, not `none`, `unknown` or `unlocked`.
2. Requests `vault.audit.verify` in the owner's authenticated session (do not
   copy bearer/cookie values into shell commands). Require full `status=verified`,
   no broken seq, and a checked head matching the snapshot being examined.
3. Reads the latest signed object from the sink with a distinct read-only reviewer
   identity. Verify its signature over the implementation's exact canonical bytes
   with the public key at its recorded `keyId`. Require the DB chain to include
   that exact seq/hash, no missing newer object, and acceptable freshness. Do not
   hash ad hoc JSON or trust only the DB's `anchored=true` receipt.
4. Samples capture, fill/API use, approval/denial, grant/revoke, step-up, sign-in and
   admin metadata for expected actor/session, exact origin/host/path prefix,
   purpose, bound parameters and timestamp. Exclude values and sensitive query
   strings. Compare KMS unwrap counts with intended uses; investigate divergence.
5. Records checked seq range, sink object/version and key ID, elapsed anchor lag,
   mismatches, alert disposition and reviewer. A second reviewer signs any
   integrity incident or recovery clearance. Never rewrite events to fix a mismatch.

At base, startup verifies → anchors remaining events → verifies → checks freshness
before binding. Incremental checks run each checkpoint interval; full verification
is `TM8_VAULT_AUDIT_VERIFY_INTERVAL_MS` (default one hour). The default
`TM8_VAULT_AUDIT_ANCHOR_BUDGET_MS` is 15 minutes and must be at least twice the
checkpoint interval. `anchor_unavailable` has a bounded runtime budget; startup
refuses an unreadable sink. Do not describe that transient budget as unconditional
instant shutdown, nor extend it to cover an incident.

Proposed human cadence: page immediately for integrity/canary events; acknowledge
within 15 minutes; inspect refusal/error counts each shift; daily check full-chain
results, checkpoint lag, KMS use and durable revocations; weekly sample cross-member
access and approvals; monthly synthetic restore and key-age review. These are
proposed operator targets, not a claim a paging service exists.

| Signal | Triage and containment |
| --- | --- |
| `anchor_rollback`, `anchor_conflict`, `anchor_missing`, `anchor_invalid`; `vault_audit_verification_failed` | Page admin/security; block sensitive work, preserve DB and witness independently, identify first broken seq; restart only on authenticated repaired state. Never delete sink objects. |
| `anchor_unavailable`, `anchor_stale`, `vault_checkpoint_failed` | Check KMS/sink reachability and lag; enforce existing budget; stop requests if stale; no unlogged bypass. |
| Canary/filter hit or value request | Withhold response, page security, revoke affected authority, preserve metadata only; rotate source credential if exposure is possible. |
| `vault_broker_mtls_peer_refused` spike | Compare public fingerprint to planned rotation; investigate peer/network identity; no broadening CA/pin. Count/log exists; paging must be wired and proved separately. |
| Ledger append error / lost owner notification | Reconcile committed revocations, retry durable append, block restore certification until covered; owner alerts in broker memory can be lost on restart. |
| Repeated fill failures / new device / grant / spend request | Notify owner, correlate approvals and exact origin, throttle suspicious retry loops; spend remains `disabled_v1`. |

Access: owners read their item activity and scoped audit; teammates receive only
use-only outcomes and their authorized metadata; agents receive no key/secret/log
export. Security reviewers read metadata chain and public-key/sink evidence through
separate read-only credentials. Admins may manage services but get no reveal API.
Restricted broker logs stay outside general app logs; general chat/task records
contain incident IDs/counts only. DB owner/root/KMS privileges remain trusted and
must themselves be audited; a hash chain alone cannot defeat colluding admins.

## Admin process separation — LISTED, NOT EXECUTED

**Needs host root, owner decisions D1–D9 and a staging allocation; out of scope.**
This is a reviewable future procedure, not a paste-and-run production script. Do
not run any command in this section on this production box. Topology A requires
a dedicated broker host; no host or spend is approved here. A second UID on the
current box is not the supported production topology. The relay's blanket refusal
of production is now a gate (`packages/server/src/vault/agent-isolation.ts`): a
boot passes only with the spawner reporting enforced agent isolation on exactly
the `TM8_VAULT_AGENT_RUN_AS` range (G1), at least one retired key hash (G2) and
`TM8_VAULT_PRODUCTION_ATTESTATION` recording the staging forgery test (G3).
Passing the host checks R1-R8 does not open it. No environment override does
either: G1 comes from the spawner's own report, so it stays closed until actual
spawned-agent isolation ships and is wired into the relay's boot. The reach tests
and the staging cross-member forgery test are still the owner's prerequisites —
G3 records that they ran and verifies nothing.

1. Inventory admin-selected host/unit paths, exact UIDs/GIDs, existing group/ACL/
   sudo/NSS access, container sockets and namespaces. Agree agent isolation and
   signer design with the owner. Create non-login service identities and disjoint
   agent identities; the following names are proposals, not existing accounts:

   ```sh
   # FUTURE root on approved hosts only; broker/fill accounts on broker host.
   useradd --system --user-group --home-dir /nonexistent --no-create-home --shell /usr/sbin/nologin tm8-relay
   useradd --system --user-group --home-dir /nonexistent --no-create-home --shell /usr/sbin/nologin tm8-vault-broker
   groupadd --system tm8-vault
   useradd --system --gid tm8-vault --home-dir /nonexistent --no-create-home --shell /usr/sbin/nologin tm8-vault-fill
   usermod -aG tm8-vault tm8-vault-broker
   ```

   Provision per-session agent identities through the approved spawner, outside
   those UID/group sets. Do not change agent spawning by merely setting
   `TM8_VAULT_AGENT_RUN_AS`: the base spawner does not enforce that knob. Remove
   agent/server/broker docker/root/sudo/journal access on the new topology. No agent
   has a vault, relay, signer, DB-admin or cloud-credential group. Inventory ACLs
   with `getfacl`, memberships with `id`/`getent`, and sudo policy administratively.
2. Stage reviewed, root-owned releases under `/opt/tm8/releases/<sha>` and a
   root-controlled `current` link; units must use files agents cannot modify.
   Supply root-approved Node/Chromium paths. On the relay host prepare its private
   directory; on the broker host prepare broker keys and ledger on separate media:

   ```sh
   install -d -o tm8-relay -g tm8-relay -m 0700 /etc/tm8-vault-relay
   install -o tm8-relay -g tm8-relay -m 0600 /approved/relay-new.key /etc/tm8-vault-relay/tls.key
   install -o tm8-relay -g tm8-relay -m 0600 /approved/relay-new-signing.key /etc/tm8-vault-relay/signing.key
   # Certificate and CA files must also meet relay ownership/mode checks.
   install -o tm8-relay -g tm8-relay -m 0600 /approved/relay-new.crt /etc/tm8-vault-relay/tls.crt
   install -o tm8-relay -g tm8-relay -m 0600 /approved/relay-ca.crt /etc/tm8-vault-relay/ca.crt
   install -d -o tm8-vault-broker -g tm8-vault-broker -m 0700 /etc/tm8-vault-broker
   # /srv/vault-ledger must already be a separately approved mounted volume.
   install -d -o tm8-vault-broker -g tm8-vault-broker -m 0700 /srv/vault-ledger
   # Install the existing authoritative ledger; NEVER truncate/create over it.
   install -o tm8-vault-broker -g tm8-vault-broker -m 0600 /approved/current-ledger.jsonl /srv/vault-ledger/ledger.jsonl
   ```

   `namei -l` and `stat` must show canonical paths, holder ownership, regular key
   files `0600`, no agent/group writable parents; inspect ACLs too. Use equivalent
   protected paths for broker TLS key/cert/CA, relay public key and `PGPASSFILE`.
   Production KEK and signing keys stay in KMS. No private key in environment text.
3. Stage separate systemd units for relay, broker and fill worker. Adapt the existing
   [fill unit](fill-worker/tm8-vault-fill.service) to reviewed read-only paths and
   [fill-worker README](fill-worker/README.md); fill alone receives its tmpfs
   profile scratch. Relay service fragment (a replacement topology, not a drop-in
   on today's shared-UID server):

   ```ini
   [Service]
   User=tm8-relay
   Group=tm8-relay
   WorkingDirectory=/opt/tm8/current
   EnvironmentFile=/etc/tm8-vault-relay/runtime.env
   ExecStart=/usr/bin/node --enable-source-maps /opt/tm8/current/packages/server/dist/index.js
   UMask=0077
   LimitCORE=0
   NoNewPrivileges=yes
   CapabilityBoundingSet=
   ProtectSystem=strict
   ProtectHome=yes
   ```

   The reviewed spawner must delegate agent processes to the isolated agent
   service/container; it cannot inherit this relay UID or obtain a privileged
   shell/daemon. Specify the relay's application write paths separately from keys.
   Do not install this fragment until the complete server/spawner architecture is
   proved; setting `User` alone does not isolate child agents. Broker directives:

   ```ini
   [Service]
   User=tm8-vault-broker
   Group=tm8-vault-broker
   SupplementaryGroups=tm8-vault
   WorkingDirectory=/opt/tm8/current
   ExecStart=/usr/bin/node /opt/tm8/current/packages/vault/dist/broker/main.js
   EnvironmentFile=/etc/tm8-vault-broker/runtime.env
   RuntimeDirectory=tm8-vault-broker
   RuntimeDirectoryMode=0700
   UMask=0077
   NoNewPrivileges=yes
   CapabilityBoundingSet=
   AmbientCapabilities=
   ProtectSystem=strict
   ProtectHome=yes
   ProtectKernelTunables=yes
   ProtectKernelModules=yes
   ProtectControlGroups=yes
   RestrictSUIDSGID=yes
   LockPersonality=yes
   LimitCORE=0
   MemorySwapMax=0
   KillMode=control-group
   ReadWritePaths=/run/tm8-vault-broker /srv/vault-ledger
   InaccessiblePaths=/tmp /var/tmp /home /root /run/docker.sock /run/containerd
   NoExecPaths=/
   ExecPaths=/usr/bin/node /usr/lib /lib /lib64
   StandardOutput=journal
   StandardError=journal
   ```

   This is a fragment, not an installable/enabled unit. Review LSM/egress policy
   permitting only DB, KMS, sink, local fill socket and inbound mTLS from relay.
   No shell/exec API or agent-writable executable/config paths; `nologin` alone
   does not prevent `execve`. The `NoExecPaths` allowlist must be validated against
   the target system (including its trusted shared-library loader paths) and an
   attempted child-shell execution in staging. Limit
   broker sockets to its API; network firewall denies every other inbound source.
   Give KMS decrypt/sign only to broker identity, sink object creation plus required
   read/list/retention inspection without delete/update/admin, and a dedicated
   non-superuser DB login whose sole membership is `tm8_vault_broker`.

   **Disk-write limitation:** current broker must append/fsync the deletion ledger,
   and bind/unlink its runtime socket. A literal MSG 5E "writes nothing to disk"
   is not met by the current composition. Above restricts disk writes to the
   metadata ledger; `ReadWritePaths` does not make it append-only. Strict compliance
   needs a separately reviewed ledger service with authenticated append-only IPC
   and an otherwise read-only broker mount namespace. No such service ships here.
   Do not hide this discrepancy with a `ReadWritePaths` exception or `chattr` claim.
   General logs also write through a privileged pipeline; restrict their audience.
4. Prepare runtime sockets via systemd/tmpfiles: broker directory is **exactly
   `0700`**, broker-owned, socket **`0600`** at
   `/run/tm8-vault-broker/broker.sock`. Never put it in `/run/tm8-vault`, which is
   the fill group's `2770` directory. Fill socket is `0660`, fill-owned, group
   `tm8-vault`; broker is an allowed group member and agents/relay are not.
   The relay uses mTLS across hosts, not that owner-only broker socket.
5. Stage matching relay mTLS and Ed25519 public/private configuration and retired
   lists as above. Set allowed tm8 browser origins identically on both sides.
   Firewall the broker listener to the relay host and require CA plus certificate
   pin plus signed v2 attestations. Observe refused peers; never accept arbitrary
   CA-issued clients. Leave shared mode/guard unset; activation is a later grant.
6. On the dedicated hosts, review a root-owned `/etc/sysctl.d/90-tm8-vault.conf`
   containing `kernel.yama.ptrace_scope=1` (or stronger compatible policy) and a
   non-pipe `kernel.core_pattern=core`. Review `/proc` remount with `hidepid=2` for
   UID boundaries; no agent group bypass. These are host-wide changes, requiring
   admin impact review before `sysctl --system` or `mount -o remount,hidepid=2 /proc`.
   Disable hibernation through approved target masks, check kdump is off or its
   dumps protected, and disallow VM memory snapshots/suspend images. Require
   effective cgroup-v2 `memory.swap.max=0`, plus soft/hard core limits 0. Node cannot
   wipe V8 strings or guarantee locked memory; see README F05, not an erasure claim.
7. Before activation, admin validates staged units using
   `systemd-analyze verify /approved/tm8-relay.service /approved/tm8-vault-broker.service /approved/tm8-vault-fill.service`.
   After a separately authorized staging start, use `systemctl show ... -p User -p Group -p LimitCORE -p MemorySwapMax -p ReadWritePaths`,
   inspect each PID's groups, coredump filter, limits, swap and cgroup setting, socket
   ownership and `ss -lntp` for unexpected/CDP listeners. Run read permission probes
   as a spawned agent without printing contents: relay signing/TLS keys, server
   `/proc/<pid>/environ`/memory, broker/fill/signer sockets and daemon/root paths
   must be unreachable. Root's inability to reproduce the agent environment is
   not a pass. Run shell/disk-write denial controls under the actual service
   namespace; record the permitted metadata-ledger exception as still open.
8. Perform [boundary-probe.py](boundary-probe.py)'s entire staging procedure only
   after approval: first old-topology positive control (K1, P1, D1 each FAIL and
   CONTROL PASS), then isolated topology after key rotation (all required checks
   PASS, exit 0), with the same validated paths and refreshed live PIDs. Example
   command inside a genuine spawned non-root staging agent:

   ```sh
   python3 -I deploy/vault/boundary-probe.py --staging-run --config /approved/boundary.json --positive-control
   # After boundary installation and rotation, a new agent, without --positive-control:
   python3 -I deploy/vault/boundary-probe.py --staging-run --config /approved/boundary.json
   ```

   `NOT_RUN`, an invalid path, a check that could not fail its positive control, or
   an accepted shared-agent-UID risk is not evidence of isolation. Complete the
   staging cross-member forgery and synthetic crash/canary test, then independent
   human review + broker/approval/egress pen test before considering real secrets.
   Boot R1–R8/B2/B3 are point-in-time checks; R9 signer-peer and periodic boundary
   rechecks remain unbuilt at base. Assign drift monitoring before launch.

Rollback: keep the vault unavailable and preserve the isolated topology, key
retirements, latest ledger and retained sink. In an approved change revert code or
unit configuration only to a version that passes the same boundary/memory gates.
Do not move agents back into the key holder's UID, restore docker access, open a
broker/CDP port, lower file permissions, use a file sink in production or remove
retired hashes as an availability workaround. Failed staging checks leave the
production gate closed; no service/root action has been performed by A3.

## CI proposal and integration receipt

The inert [CI proposal](ci/vault-security.yml.proposal) belongs under `deploy/vault`
until a workflow-authorized operator adopts it. On 2026-12-05 08:25 UTC, read-only
`gh auth status` reported account `tharakeshua`, active `GH_TOKEN`, scopes exactly
`'gist', 'read:org', 'repo'`. `gh api -i user --jq '{login: .login}'` returned
HTTP 200 and `X-OAuth-Scopes: gist, read:org, repo`. **`workflow` is absent.** No
file under `.github/workflows` was edited or pushed; no token-scope change attempted.

The proposed hosted CI job uses PG16 on `127.0.0.1:55432`, enables browser E2E,
runs the vault suite once with two workers, and requires named DB/browser suites
to execute with zero skipped/todo tests. At base the browser directory has 78
cases: the brief's 29 real-Chromium cases are browser 22 + worker 6 + broker-kill 1;
the other 49 cover policy, protocol, flags, export and entry checks. Counts must be
reported from the final SHA, not frozen as assertions. A1's initial full run was
2056 pass / 1 worker timing failure, 75 files; A3 does not certify a green suite.

Before activation pin reviewed action SHAs, verify runner PG16 client path and
Playwright version against the lockfile, approve hosted-runner downloads, validate
the YAML in an actual draft PR, and wire its result into the stable merge gate.
The exact 450/451 additions check is a #1514/release-increment gate: after the PR
lands, redesign around a recorded release predecessor. An empty migration delta
must not silently satisfy this specific requirement. `check:generated` is run in
`tools/conformance`, where that script actually exists.

All captured test logs/JSON eligible for upload are scanned, including on failure,
by [scan-output.py](ci/scan-output.py). It checks synthetic UUID canaries and obvious
key/token patterns in raw/base64/base64url/hex/percent/JSON-escaped forms; a failed
scan withholds all artifacts and prints no values. Test-local worker/broker crash
checks inspect streams and runtime/profile bytes before cleanup. No screenshot,
trace, SQL dump, profile or core is uploaded; image pixels, arbitrary obfuscation
and CI infrastructure/service/setup logs are not covered by this scanner. This is
defense in depth with fake fixtures, not proof of zero leakage or a production leak
sweep. New artifacts/encodings need their own review and scanner regression case.
