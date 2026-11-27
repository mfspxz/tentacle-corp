#!/usr/bin/env bash
# local-backup.sh — C3: backup/restore drill for the city's LOCAL operational state.
# Captures: tentacle-corp/hidden_files (monitor state, alerts, baselines, dogfood db,
# status payload) + free-stack/audit-kit/audits + scripts/tools (code, not secrets).
# Usage: local-backup.sh --backup | --restore <archive> --dest <dir> | --drill
# --drill: backup -> restore to scratch -> diff -> report. The honest restore test.
set -euo pipefail
SRC_ROOT="$HOME/workspace"
STATE_DIRS=("tentacle-corp/hidden_files" "free-stack/audit-kit/audits")
BACKUP_DIR="$HOME/workspace/tentacle-corp/hidden_files/backups"
TS="$(date -u +%Y%m%dT%H%M%SZ)"

note() { echo "[local-backup] $*" >&2; }
die() { echo "[local-backup] FATAL: $*" >&2; exit 1; }

do_backup() {
  mkdir -p "$BACKUP_DIR"
  local arc="$BACKUP_DIR/local-$TS.tar.gz"
  local man="$arc.sha256"
  local staging; staging="$(mktemp -d)"
  for d in "${STATE_DIRS[@]}"; do
    [ -d "$SRC_ROOT/$d" ] || continue
    mkdir -p "$staging/$d"
    cp -a "$SRC_ROOT/$d/." "$staging/$d/"
  done
  # never back up other backups (recursion guard)
  rm -rf "$staging/tentacle-corp/hidden_files/backups"
  tar -czf "$arc" -C "$staging" .
  (cd "$BACKUP_DIR" && sha256sum "$(basename "$arc")" > "$man")
  rm -rf "$staging"
  note "backup: $arc"
  note "manifest: $man"
  echo "$arc"
}

do_restore() { # $1=archive $2=dest
  local arc="$1" dest="$2"
  [ -f "$arc" ] || die "archive not found: $arc"
  (cd "$(dirname "$arc")" && sha256sum -c "$(basename "$arc").sha256") || die "manifest mismatch"
  mkdir -p "$dest"
  tar -xzf "$arc" -C "$dest"
  note "restored to $dest (manifest verified)"
}

do_drill() {
  local arc; arc="$(do_backup)"
  local scratch; scratch="$(mktemp -d)"
  do_restore "$arc" "$scratch"
  local fails=0
  for d in "${STATE_DIRS[@]}"; do
    if [ -d "$SRC_ROOT/$d" ] && [ -d "$scratch/$d" ]; then
      if diff -r -q "$SRC_ROOT/$d" "$scratch/$d" >/dev/null 2>&1; then
        note "drill OK: $d identical"
      else
        # exclude the backups dir itself from the diff (it grows)
        if diff -r -q -x backups "$SRC_ROOT/$d" "$scratch/$d" >/dev/null 2>&1; then
          note "drill OK: $d identical (excluding backups/)"
        else note "drill DIFF: $d"; fails=$((fails+1)); fi
      fi
    fi
  done
  rm -rf "$scratch"
  [ "$fails" = 0 ] || die "drill FAILED: $fails dir(s) differ"
  note "drill PASSED: backup -> restore -> diff identical"
}

case "${1:?usage: --backup|--restore <arc> --dest <dir>|--drill}" in
  --backup) do_backup;;
  --restore) do_restore "${2:?need archive}" "${4:?need --dest dir}";;
  --drill) do_drill;;
  *) die "unknown: $1";;
esac
