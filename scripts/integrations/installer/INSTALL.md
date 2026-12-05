# tm8 skill bundle installation package (revised 2026-11-28, v3)

## What this package does and does not do

It closes the FILE-LEVEL gap only: 84 skills were imported through the tm8 API, which
writes only SKILL.md per skill. Their supporting files (scripts/, references/, assets/)
cannot be uploaded through any tm8 API. This package drops those files on the host so
the on-disk skill directories match what tm8's scanner natively indexes
(packages/server/src/skills/parse.ts) and what sessions read at spawn.

It does NOT prove the skills work. After install you will know the files are present
and indexed (scanner bundle counts). You will NOT know any skill runs correctly: the
16 skills whose instructions depend on sibling files have never been executed in a
tm8 session, and scanner indexing is not runtime proof. That requires a live session
test, which is out of scope here and needs its own approval (token spend).

## Pinned upstream sources (verify before trusting)

| Repo | Commit SHA | License (also placed inside each skill dir as LICENSE) |
|---|---|---|
| obra/superpowers | 22f0b463e7a5e579904dd6211a520321035526f7 | MIT |
| DietrichGebert/ponytail | ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10 | MIT |
| mattpocock/skills | bbadaa631c37af594e5a05c9cefacd9956136b18 | MIT |
| ONA-AI-Labs/harness-engineering-playbook | 9dfb1a42a4dd01676b0230203fcf8c2005c321f4 | MIT |
| pbakaus/impeccable | 2fc5e1459efbbf06d92c7306517c286bf12490cf | Apache-2.0 |
| cathrynlavery/diagram-design | 795eec47fd376e5dda0b9e056a49520060cd2f13 | MIT |
| flutter/agent-plugins | ff6d472ee66dbed566c4500edee460c94fde0a02 | BSD-3-Clause |

SHA256SUMS.txt covers every file (payload + docs + install tools). Verify after
extracting: `sha256sum -c SHA256SUMS.txt`.

Package layout:
- skills/<deployed-name>/ ... full upstream directory per skill (84 dirs), each now
  including that repo's LICENSE file so the license travels with the files.
- licenses/ ... the 7 upstream LICENSE files, kept as a central copy.
- extras/harness-engineering-playbook/ ... repo-root payload the harness-playbook
  skill needs (templates/, tools/, LICENSE, README.md) - see step 3.
- install-tools/ ... tested install.sh + rollback.sh (see below).

## Dependency closure (what was checked)

- No SKILL.md in the package references a file outside its own skill directory via
  relative paths (no ../ escapes).
- Cross-skill mentions (superpowers skills referencing each other by upstream
  `superpowers:<name>` namespace) all resolve to deployed skill names
  (`superpowers-<name>`). Note: the text uses upstream namespace syntax; tm8 exposes
  flat deployed names, so an agent following those mentions may need the name mapped.
- Remaining path-looking references in instructions are prose, package imports
  (e.g. `flutter/material.dart`), or files the skill creates in the TARGET project
  (e.g. `docs/adr/`) - not package dependencies.
- Two skills reference material that lives at their repo root rather than in the
  skill directory; both are handled:
  - harness-playbook: its SKILL.md resolves a `PLAYBOOK` dir via (1) env var
    HARNESS_PLAYBOOK_DIR, (2) a sibling checkout named `harness-engineering-playbook`,
    (3) cloning the repo at runtime. extras/ carries the pinned copy for option 1/2.
    Without this step the skill falls back to cloning from GitHub at runtime.
  - ponytail-gain: cites `benchmarks/results/2026-10-07-agentic.md` as its source;
    that file is now included inside skills/ponytail-gain/.
- Host tooling the scripts need (python3, node, playwright for diagram previews,
  dart/flutter SDK for the flutter skills, `uv`/python deps for impeccable) is
  environment, not package, content. Presence on the tm8 host is unverified.

## Install (on the tm8 host, as a user that owns /home/tm8)

Requires rsync, sha256sum, tar. Run everything from the extracted package root.

1. Extract to a STAGING area and verify integrity:
     mkdir -p ~/skill-bundle-staging && tar xzf tm8-skill-bundles-2026-11-28.tar.gz -C ~/skill-bundle-staging
     cd ~/skill-bundle-staging && sha256sum -c SHA256SUMS.txt

2. PREVIEW (changes nothing):
     sh install-tools/install.sh
   Prints what a copy would do. `>f+++...` = new file that would be copied.
   `>fcs...` = a file that EXISTS on the host with different content and would be
   PRESERVED (no-clobber). Expected >fcs lines:
   - All API-modified SKILL.md bodies: 76 of 84 as of 2026-11-28 (license sections
     appended through the tm8 API: 14 superpowers, 32 mp-*, 2 ponytail, harness-
     playbook, impeccable, diagram-design incl. its setup note, and the 25 flutter/
     dart skills whose license text was included at creation). The 8 outstanding
     license appends make it 84 of 84 once they land. These differences are
     INTENTIONAL and no-clobber exists to preserve them.
   - Any host-only files under the pre-existing ponytail family dirs (present since
     Oct 27). Review each before reconciling; check which tm8 entity owns the path
     (`tm8 skill show <id>` -> source_path). Do NOT delete host ponytail-* dirs.
   Files that exist only on the host are never listed and never touched.

3. INSTALL (records a rollback manifest, copies only missing files):
     sh install-tools/install.sh --yes
   - Copies skills/ into /home/tm8/.claude/skills and extras/ into
     /home/tm8/share/harness-engineering-playbook (override via TARGET_SKILLS /
     EXTRAS_TARGET env), with --ignore-existing (no-clobber).
   - Refuses to run if the destination contains symlinks under any skill directory
     the package writes into (rsync would write through them outside the tree).
   - Records a UNIQUE per-transaction manifest at
     ~/skill-bundle-manifest-2026-11-28/tx-<timestamp>/ (outside the skills tree,
     so the scanner never sees it; repeat installs create new transactions and
     never overwrite history): every file copied, every directory created, their
     installed checksums, the exact target roots, and whether the extras root
     pre-existed. A PRE-INSTALL backup tarball of the current skills tree is taken
     before anything is copied, for manual inspection only - rollback never
     restores it wholesale.
   - Post-copy verification re-checksums every copied file at its destination;
     any mismatch (copy corruption or a concurrent write during install) aborts
     with the manifest preserved for rollback. Run installs in a quiet window on
     the shared host. You can re-check any time later:
     sh install-tools/install.sh --verify-only [manifest-dir]
   - harness-playbook: to use the pinned extras copy instead of the runtime clone
     fallback, set HARNESS_PLAYBOOK_DIR=/home/tm8/share/harness-engineering-playbook
     in the environment tm8 sessions run with. Where tm8 reads per-session env is
     operator config; remember this change - it is part of rollback.

4. Rescan through a supported authenticated path (no tokens or cookies in shell):
     tm8 skill scan --all        # tm8 CLI uses its own stored session
   Alternatives: the skills view in the web UI, or any session spawn (tm8 scans
   before loading context, per its entity help). Confirm indexing by opening one
   skill (e.g. diagram-design) and checking its bundle counts show references/assets.

5. ROLLBACK (surgical, manifest-driven):
     sh install-tools/rollback.sh [manifest-dir]    # default: latest transaction
   Removes ONLY files recorded in the install manifest whose current content still
   matches what the package installed; removes now-empty directories the install
   created; handles extras the same way and removes the extras ROOT only if this
   install created it. Anything modified since install, anything the package did
   not add, and anyone else's concurrent work is left exactly as it is. It never
   removes or restores the whole tree. Deletion targets come from the manifest
   recorded at install time, never from environment variables. Empty no-op
   transactions (repeat installs) are rolled through automatically, newest first,
   until the transaction that actually copied files. A completed rollback refuses
   to re-run (ROLLBACK_FORCE=1 overrides if you are sure). It prints a reminder to
   revert the HARNESS_PLAYBOOK_DIR env change (operator config). Finish with
   `tm8 skill scan --all`.
   These scripts were dry-run tested end-to-end before shipping, including negative
   tests: corrupted payload aborts with nothing copied; missing payload aborts;
   symlinked destination directories are refused with nothing written through them;
   host-modified SKILL.md preserved; tampered installed file kept; foreign files
   and pre-existing directories untouched; untouched installed files removed;
   repeat installs create unique manifests and copy nothing; rollback re-runs are
   refused; verify-only detects post-install modification.

## License retention

Each skill directory now contains its upstream LICENSE file (exact destination:
/home/tm8/.claude/skills/<deployed-name>/LICENSE after install). The package's
licenses/ directory is a central reference copy. MIT/BSD/Apache notices must stay
with the files; do not strip them if you later move or subset the directories.

## Cautions

- impeccable is installed but deliberately left unequipped in tm8 (its launcher
  script scripts/impeccable is only useful once these files exist). Equip it only
  after install, and note it may need host python deps installed separately.
- These are upstream files verbatim at the pinned commits. Instinct ran a
  red-flag scan on 2026-11-28 (no credential exfiltration or network beacons found),
  but that is not a substitute for your own review of executable scripts.
- The 4 duplicate ponytail entities created during import were deleted via API, but
  their SKILL.md files remain on disk. The pre-existing ponytail family may share
  those paths; check entity ownership before removing anything.
