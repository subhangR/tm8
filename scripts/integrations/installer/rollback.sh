#!/bin/sh
# Conditional rollback for the tm8 skill bundle install.
# Removes ONLY files recorded in the install manifest whose current content still
# matches what the package installed. Anything modified since, and anything the
# package did not add, is left exactly as it is. Restores nothing.
#
# Target roots come from the manifest written at install time - never from the
# environment - so a mistyped env var cannot redirect deletions.
#
# Usage: sh install-tools/rollback.sh [manifest-dir]
#   Default manifest: the one recorded in $MANIFEST_BASE/LATEST (env MANIFEST_BASE
#   may override the base location only, not the targets).
#   ROLLBACK_FORCE=1 allows re-running a completed rollback.
set -eu

MANIFEST_BASE=${MANIFEST_BASE:-"$HOME/skill-bundle-manifest-2026-11-28"}
MDIR="${1:-}"
[ -n "$MDIR" ] || MDIR=$(cat "$MANIFEST_BASE/LATEST" 2>/dev/null || true)
[ -n "$MDIR" ] && [ -f "$MDIR/roots" ] || { echo "ERROR: no install manifest found (looked at ${MDIR:-$MANIFEST_BASE/LATEST})." >&2; exit 1; }

if [ -f "$MDIR/.rollback-done" ] && [ "${ROLLBACK_FORCE:-0}" != "1" ]; then
  echo "ERROR: $MDIR was already rolled back (.rollback-done present). Refusing re-run." >&2
  echo "       Set ROLLBACK_FORCE=1 only if you are sure." >&2; exit 1
fi

# A repeat install produces an EMPTY no-op transaction (0 files copied). Roll back
# through empty transactions, newest first, until a transaction that copied files.
while [ ! -s "$MDIR/files-skills.list" ] && [ ! -s "$MDIR/files-extras.list" ] && [ -f "$MDIR/PREVIOUS" ]; do
  echo "(transaction $MDIR copied nothing; continuing to $(cat "$MDIR/PREVIOUS"))"
  date +%Y-%m-%dT%H:%M:%S > "$MDIR/.rollback-done"
  MDIR=$(cat "$MDIR/PREVIOUS")
  [ -f "$MDIR/roots" ] || { echo "ERROR: chained manifest $MDIR incomplete." >&2; exit 1; }
done
if [ ! -s "$MDIR/files-skills.list" ] && [ ! -s "$MDIR/files-extras.list" ]; then
  echo "Nothing to roll back: $MDIR copied no files." >&2; exit 0
fi

# Deletion targets come ONLY from the manifest; any TARGET_SKILLS/EXTRAS_TARGET
# already in the environment is deliberately ignored from here on.
TARGET_SKILLS=$(sed -n '1p' "$MDIR/roots")
EXTRAS_TARGET=$(sed -n '2p' "$MDIR/roots")
case "$TARGET_SKILLS" in /*/* ) : ;; * ) echo "ERROR: recorded skills root looks wrong: $TARGET_SKILLS" >&2; exit 1 ;; esac

assert_safe_relpath() {
  case "$1" in
    /*|*..*|*' '*|'' ) return 1 ;;
  esac
  case "$1" in
    *[!A-Za-z0-9._/+@=-]* ) return 1 ;;
  esac
  return 0
}

remove_matching() {
  # $1 = target root, $2 = checksum file, $3 = dirs list
  [ -d "$1" ] || { echo "   target $1 absent; skipping."; return 0; }
  removed=0; kept_changed=0; already_gone=0
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    exp=${line%% *}
    f=${line#*  }
    if ! assert_safe_relpath "$f"; then echo "ERROR: unsafe path in manifest: $f - aborting." >&2; exit 1; fi
    p="$1/$f"
    if [ -L "$p" ]; then echo "KEPT (symlink, not ours): $p"; kept_changed=$((kept_changed+1));
    elif [ ! -f "$p" ]; then already_gone=$((already_gone+1));
    else
      cur=$(sha256sum -- "$p" | awk '{print $1}')
      if [ "$cur" = "$exp" ]; then rm -- "$p"; removed=$((removed+1));
      else echo "KEPT (content changed since install): $p"; kept_changed=$((kept_changed+1)); fi
    fi
  done < "$2"
  for pass in 1 2; do
    sort -r "$3" | while IFS= read -r d; do
      [ -n "$d" ] && assert_safe_relpath "$d" && rmdir -- "$1/$d" 2>/dev/null || true
    done
  done
  echo "   removed=$removed kept-changed=$kept_changed already-gone=$already_gone"
}

echo "== Rolling back skills files under $TARGET_SKILLS"
remove_matching "$TARGET_SKILLS" "$MDIR/checksums-skills.txt" "$MDIR/dirs-skills.list"

if [ -s "$MDIR/checksums-extras.txt" ] || [ -s "$MDIR/files-extras.list" ]; then
  echo "== Rolling back extras under $EXTRAS_TARGET"
  remove_matching "$EXTRAS_TARGET" "$MDIR/checksums-extras.txt" "$MDIR/dirs-extras.list"
  # Remove the extras ROOT only if this install created it.
  if [ "$(cat "$MDIR/extras-root-created" 2>/dev/null || echo no)" = "yes" ]; then
    rmdir -- "$EXTRAS_TARGET" 2>/dev/null && echo "   removed extras root (created by this install)" || \
      echo "   extras root kept (not empty after rollback)"
  else
    echo "   extras root pre-existed this install; left in place"
  fi
  echo "   Reminder: if you set HARNESS_PLAYBOOK_DIR=$EXTRAS_TARGET in tm8's session"
  echo "   environment, revert that env change yourself (it is operator config)."
fi

date +%Y-%m-%dT%H:%M:%S > "$MDIR/.rollback-done"
echo "== Rollback complete. Run: tm8 skill scan --all"
echo "   Kept files listed above were modified after install and left in place."
echo "   The tree backup in $MDIR is for manual inspection only and was not used."
