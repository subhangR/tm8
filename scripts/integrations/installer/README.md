# Skill-bundle installer (v5.1)

Tooling used to provision the 9-repo skill bundle onto a host (handoff v3, task 01a22201).
The bundle itself (skills/, extras/, licenses/ and SHA256SUMS.txt; about 12 MB) is not committed.
It is delivered out of band and verified against its archive sha256 before use.

- `install.sh`: rsync no-clobber install. Every file written goes into a manifest; `--verify-only` re-checks the files.
- `rollback.sh`: removes only the files in the manifest whose checksum still matches what was installed.
- `INSTALL.md`: the operator procedure (preview, `--yes`, `--verify-only`, rescan).
- `../fix-dup-frontmatter.py`: removes a second frontmatter block only when it is byte-identical to the first, and backs up the original.

Upstream content keeps its LICENSE/NOTICE files; they ship in the bundle's licenses/.
