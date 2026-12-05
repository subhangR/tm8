#!/bin/sh
# tm8 skill bundle installer: preview-first, no-clobber, manifest-recorded, reversible.
#
# Usage:
#   sh install-tools/install.sh              verify + preview only (changes nothing)
#   sh install-tools/install.sh --yes        copy missing files, record rollback manifest
#   sh install-tools/install.sh --verify-only  re-check a previous install's files against
#                                            its manifest (detects later modification)
# Env overrides: TARGET_SKILLS, EXTRAS_TARGET, MANIFEST_BASE
set -eu

BUNDLE_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
TARGET_SKILLS=${TARGET_SKILLS:-/home/tm8/.claude/skills}
EXTRAS_TARGET=${EXTRAS_TARGET:-/home/tm8/share/harness-engineering-playbook}
MANIFEST_BASE=${MANIFEST_BASE:-"$HOME/skill-bundle-manifest-2026-11-28"}
EXTRAS_PREFIX='extras/harness-engineering-playbook/'

command -v rsync >/dev/null || { echo "ERROR: rsync is required on this host." >&2; exit 1; }
command -v sha256sum >/dev/null || { echo "ERROR: sha256sum is required on this host." >&2; exit 1; }

# Safe relative path check: no absolute paths, no .. components, no control chars.
assert_safe_relpath() {
  case "$1" in
    /*|*..*|*' '*|'' ) return 1 ;;
  esac
  case "$1" in
    *[!A-Za-z0-9._/+@=-]* ) return 1 ;;
  esac
  return 0
}

# ---- --verify-only mode ----------------------------------------------------
if [ "${1:-}" = "--verify-only" ]; then
  MDIR="${2:-}"
  [ -n "$MDIR" ] || MDIR=$(cat "$MANIFEST_BASE/LATEST")
  [ -f "$MDIR/roots" ] || { echo "ERROR: no manifest at $MDIR" >&2; exit 1; }
  REC_SKILLS=$(sed -n '1p' "$MDIR/roots"); REC_EXTRAS=$(sed -n '2p' "$MDIR/roots")
  rc=0
  if [ -s "$MDIR/checksums-skills.txt" ]; then
    (cd "$REC_SKILLS" && sha256sum -c --quiet "$MDIR/checksums-skills.txt") || rc=1
  fi
  if [ -s "$MDIR/checksums-extras.txt" ]; then
    (cd "$REC_EXTRAS" && sha256sum -c --quiet "$MDIR/checksums-extras.txt") || rc=1
  fi
  if [ "$rc" -eq 0 ]; then echo "verify-only: all installed files match their manifest checksums."; else
    echo "verify-only: MISMATCHES above - files changed since install. Rollback will keep them." >&2; fi
  exit "$rc"
fi

# ---- integrity gate (fatal on any failure) ----------------------------------
cd "$BUNDLE_DIR"
echo "== Verifying package integrity"
if ! sha256sum -c --quiet SHA256SUMS.txt; then
  echo "ERROR: package integrity check FAILED (corrupted or missing files). Aborting; nothing copied." >&2
  exit 1
fi
echo "   all $(wc -l < SHA256SUMS.txt) files OK"

# Package must contain no symlinks and only safe relative paths.
if find skills extras -type l | grep -q .; then
  echo "ERROR: package contains symlinks; refusing to install." >&2; exit 1
fi
bad=0
while IFS= read -r f; do assert_safe_relpath "$f" || { echo "ERROR: unsafe path in package: $f" >&2; bad=1; }; done <<EOF
$(find skills extras -mindepth 1 | sed 's|^\./||')
EOF
[ "$bad" -eq 0 ] || exit 1

# Completeness gate: EVERY file the package carries must be covered by
# SHA256SUMS.txt. An unlisted file would copy fine but fail the post-copy
# checksum lookup only AFTER landing on the host - close that gap up front.
missing=0
while IFS= read -r f; do
  grep -qF "  $f" SHA256SUMS.txt || { echo "ERROR: file not covered by SHA256SUMS.txt: $f" >&2; missing=1; }
done <<EOF
$(find skills extras -type f)
EOF
[ "$missing" -eq 0 ] || { echo "ERROR: package incomplete vs manifest. Aborting; nothing copied." >&2; exit 1; }
echo "   manifest covers all $(find skills extras -type f | wc -l) package files"

[ -d "$TARGET_SKILLS" ] || { echo "ERROR: $TARGET_SKILLS does not exist." >&2; exit 1; }

# Destination symlink defense: refuse if any directory the package would write into
# (or any parent of it) is a symlink - rsync would write through it outside the tree.
while IFS= read -r d; do
  if [ -L "$TARGET_SKILLS/$d" ]; then
    echo "ERROR: $TARGET_SKILLS/$d is a symlink; refusing to write through it." >&2; exit 1
  fi
  if [ -d "$TARGET_SKILLS/$d" ] && find "$TARGET_SKILLS/$d" -type l | grep -q .; then
    echo "ERROR: symlinks found under existing $TARGET_SKILLS/$d; refusing." >&2; exit 1
  fi
done <<EOF
$(cd skills && find . -mindepth 1 -maxdepth 1 -type d | sed 's|^\./||')
EOF

# ---- preview ---------------------------------------------------------------
echo
echo "== PREVIEW: skills/ -> $TARGET_SKILLS"
echo "   >f+++... = new file (would be copied);  >fcs... = EXISTS on host with different"
echo "   content (would be PRESERVED; review it). Identical files are not listed."
echo "   Expected >fcs lines: the SKILL.md bodies modified through the tm8 API"
echo "   (license sections appended to all 84 imported skills as of 2026-11-28),"
echo "   plus any pre-existing host-only ponytail files."
rsync -rin --checksum --out-format='%i %n' skills/ "$TARGET_SKILLS/"
echo
echo "== PREVIEW: extras -> $EXTRAS_TARGET"
if [ -d "$EXTRAS_TARGET" ]; then
  rsync -rin --checksum --out-format='%i %n' "$EXTRAS_PREFIX" "$EXTRAS_TARGET/"
else
  echo "   (target does not exist yet; all $(find extras -type f | wc -l) files would be new)"
fi

[ "${1:-}" = "--yes" ] || { echo; echo "Preview only. Re-run as: sh install-tools/install.sh --yes"; exit 0; }

# ---- transaction manifest (unique, immutable per install) -------------------
STAMP=$(date +%Y%m%d-%H%M%S)
MANIFEST_DIR="$MANIFEST_BASE/tx-$STAMP"
[ -e "$MANIFEST_DIR" ] && MANIFEST_DIR="$MANIFEST_DIR-$$"
mkdir -p "$MANIFEST_DIR"
[ -e "$MANIFEST_BASE/LATEST" ] && cp "$MANIFEST_BASE/LATEST" "$MANIFEST_DIR/PREVIOUS" || true
printf '%s\n' "$MANIFEST_DIR" > "$MANIFEST_BASE/LATEST"
printf '%s\n%s\n' "$TARGET_SKILLS" "$EXTRAS_TARGET" > "$MANIFEST_DIR/roots"
cp SHA256SUMS.txt "$MANIFEST_DIR/SHA256SUMS.txt"

# Record extras-root ownership BEFORE creating anything (rollback must not remove
# a root that predates us).
if [ -d "$EXTRAS_TARGET" ]; then echo no > "$MANIFEST_DIR/extras-root-created"; else echo yes > "$MANIFEST_DIR/extras-root-created"; fi

# Pre-install backup of the CURRENT skills tree, for manual inspection only.
# Rollback never restores it wholesale; it exists so a human can diff/eyeball.
tar czf "$MANIFEST_DIR/skills-tree-backup.tar.gz" -C "$(dirname "$TARGET_SKILLS")" "$(basename "$TARGET_SKILLS")"

copy_tree() {
  # $1 = package-relative source dir (with trailing /), $2 = target root,
  # $3 = files list out, $4 = dirs list out, $5 = prefix to strip for dest-relative paths
  SRC="$1"; DST="$2"; FL="$3"; DL="$4"; STRIP_LEN="$5"
  if [ -d "$DST" ]; then find "$DST" -type d | sort > "$MANIFEST_DIR/.before"; else : > "$MANIFEST_DIR/.before"; fi
  mkdir -p "$DST"
  rsync -ri --checksum --ignore-existing --out-format='%i|%n' "$SRC" "$DST/" > "$MANIFEST_DIR/.out"
  grep '^>f' "$MANIFEST_DIR/.out" | cut -d'|' -f2- > "$FL" || true
  while IFS= read -r f; do
    assert_safe_relpath "$f" || { echo "ERROR: unsafe path recorded: $f" >&2; exit 1; }
  done < "$FL"
  find "$DST" -type d | sort > "$MANIFEST_DIR/.after"
  comm -13 "$MANIFEST_DIR/.before" "$MANIFEST_DIR/.after" | sed "s|^$DST/*||" | sed '/^$/d' > "$DL"
  # Build dest-relative checksum file, deriving prefix length (no hardcoded offsets).
  : > "$FL.ck"
  while IFS= read -r f; do
    awk -v p="$SRC$f" -v pl="$STRIP_LEN" 'BEGIN{found=0} $2 == p {print $1 "  " substr($2, pl+1); found=1} END{if(!found) exit 1}' "$MANIFEST_DIR/SHA256SUMS.txt" >> "$FL.ck" || {
      echo "ERROR: no checksum found for copied file $f" >&2; exit 1; }
  done < "$FL"
  if [ "$(wc -l < "$FL.ck")" != "$(wc -l < "$FL")" ]; then
    echo "ERROR: manifest checksum count != copied file count for $DST" >&2; exit 1
  fi
  mv "$FL.ck" "$6"
}

echo
echo "== Installing skills (no-clobber) -> $TARGET_SKILLS"
copy_tree 'skills/' "$TARGET_SKILLS" "$MANIFEST_DIR/files-skills.list" "$MANIFEST_DIR/dirs-skills.list" 7 "$MANIFEST_DIR/checksums-skills.txt"
echo "== Installing extras -> $EXTRAS_TARGET"
copy_tree "$EXTRAS_PREFIX" "$EXTRAS_TARGET" "$MANIFEST_DIR/files-extras.list" "$MANIFEST_DIR/dirs-extras.list" 36 "$MANIFEST_DIR/checksums-extras.txt"

# Post-copy verification: catches copy corruption and concurrent writes interleaved
# with the install. Any mismatch aborts; rollback.sh removes only what landed intact.
echo "== Post-copy verification"
vrc=0
[ -s "$MANIFEST_DIR/checksums-skills.txt" ] && { (cd "$TARGET_SKILLS" && sha256sum -c --quiet "$MANIFEST_DIR/checksums-skills.txt") || vrc=1; } || :
[ -s "$MANIFEST_DIR/checksums-extras.txt" ] && { (cd "$EXTRAS_TARGET" && sha256sum -c --quiet "$MANIFEST_DIR/checksums-extras.txt") || vrc=1; } || :
if [ "$vrc" -ne 0 ]; then
  echo "ERROR: post-copy verification failed (see above). Possible concurrent write or copy corruption." >&2
  echo "Manifest preserved at $MANIFEST_DIR; run sh install-tools/rollback.sh to remove what landed." >&2
  exit 1
fi

rm -f "$MANIFEST_DIR"/.before "$MANIFEST_DIR"/.after "$MANIFEST_DIR"/.out

echo
echo "== Done. Copied $(wc -l < "$MANIFEST_DIR/files-skills.list") skill files, $(wc -l < "$MANIFEST_DIR/files-extras.list") extras files."
echo "   Transaction manifest: $MANIFEST_DIR"
echo "   Next: tm8 skill scan --all   (tm8 CLI authenticates itself; no tokens here)"
echo "   Rollback: sh install-tools/rollback.sh   (removes ONLY manifest files still"
echo "   matching their installed checksum; never touches anything else.)"
echo "   Extras note: if you set HARNESS_PLAYBOOK_DIR=$EXTRAS_TARGET, reverting that"
echo "   env change is part of rollback - the script reminds you."
