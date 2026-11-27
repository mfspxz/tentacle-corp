#!/usr/bin/env bash
#
# backup.sh — encrypted off-site backup of the Tentacle City self-host stack → Cloudflare R2
#
# Captures:
#   1. Postgres dump (n8n, authentik, and every other FreeStack database)
#   2. n8n data volume (/home/node/.n8n — config + credentials-key material)
#   3. Heartbeat D1 export via wrangler (optional; skipped cleanly if not configured)
#   4. The compose .env file — INSIDE the encrypted archive only (it holds secrets)
#
# Pipeline: stage → tar → sha256 manifest → ENCRYPT → rclone to
#   r2:cute-city-production/backups/<UTC-timestamp>/ → retention prune → verify
#
# Required env (values via Secure Vault on the host; NEVER in this repo):
#   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY
#
# Encryption — pick one (age public-key mode is strongly preferred):
#   AGE_RECIPIENTS    age public key(s), comma- or space-separated.
#                     No secret lives on this host. Private identity stays OFFLINE.
#   BACKUP_PASSPHRASE fallback: gpg symmetric AES-256. The passphrase is unset
#                     from the environment before this script exits.
#
# Optional env:
#   R2_BUCKET=cute-city-production   BACKUP_RETENTION=8 (weekly dirs kept)
#   BACKUP_STAGING_DIR=/tmp/freestack-backup
#   FREESTACK_COMPOSE_DIR=$HOME/workspace/free-stack/server
#   POSTGRES_USER=freestack  POSTGRES_DB=freestack
#   HEARTBEAT_D1_NAME=heartbeat-log   SKIP_D1=1 to skip the D1 export
#   KEEP_STAGING=1 to keep /tmp files for inspection
#   CLOUDFLARE_API_TOKEN — only needed for the D1 export step (Workers/D1 perms;
#                     a SEPARATE token from the R2 S3 token, still parked as of 2026-10-05)
#
# COMPARTMENTATION: R2 only ever sees CIPHERTEXT. Decryption keys/identities are
# never uploaded, never stored in this repo, never placed in the same bucket.
# Never run this script with `bash -x` while BACKUP_PASSPHRASE is set.

set -euo pipefail

log()  { printf '[%s] %s\n' "$(date -u +%FT%TZ)" "$*"; }
warn() { printf '[%s] WARN: %s\n' "$(date -u +%FT%TZ)" "$*" >&2; }
die()  { printf '[%s] FATAL: %s\n' "$(date -u +%FT%TZ)" "$*" >&2; exit 1; }

# --- required env -------------------------------------------------------------
: "${R2_ACCOUNT_ID:?set R2_ACCOUNT_ID (via Secure Vault)}"
: "${R2_SECRET_ACCESS_KEY:?set R2_SECRET_ACCESS_KEY (via Secure Vault)}"
# (R2_ACCESS_KEY_ID checked below so the error message names it too)
: "${R2_ACCESS_KEY_ID:?set R2_ACCESS_KEY_ID (via Secure Vault)}"

for cmd in docker rclone tar sha256sum; do
  command -v "$cmd" >/dev/null 2>&1 || die "required command missing: $cmd"
done

BUCKET="${R2_BUCKET:-cute-city-production}"
REMOTE="r2:${BUCKET}/backups/"
TS="$(date -u +%Y%m%dT%H%M%SZ)"
BASE="${BACKUP_STAGING_DIR:-/tmp/freestack-backup}"
STAGING="$BASE/$TS"
RETENTION="${BACKUP_RETENTION:-8}"
COMPOSE_DIR="${FREESTACK_COMPOSE_DIR:-$HOME/workspace/free-stack/server}"
YML="$COMPOSE_DIR/docker-compose.yml"
PGUSER="${POSTGRES_USER:-freestack}"
PGDB="${POSTGRES_DB:-freestack}"
D1NAME="${HEARTBEAT_D1_NAME:-heartbeat-log}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export RCLONE_CONFIG="${RCLONE_CONFIG:-$SCRIPT_DIR/rclone.conf.template}"

[ -f "$YML" ] || die "compose file not found: $YML (set FREESTACK_COMPOSE_DIR)"

# --- encryption mode ----------------------------------------------------------
ENC_MODE=""
if [ -n "${AGE_RECIPIENTS:-}" ] && command -v age >/dev/null 2>&1; then
  ENC_MODE="age"; EXT="age"
elif [ -n "${BACKUP_PASSPHRASE:-}" ] && command -v gpg >/dev/null 2>&1; then
  ENC_MODE="gpg"; EXT="gpg"
else
  die "no encryption available: set AGE_RECIPIENTS (age installed) or BACKUP_PASSPHRASE (gpg installed)"
fi
log "encryption mode: $ENC_MODE"

cleanup() {
  # Always scrub the passphrase from this process environment.
  unset BACKUP_PASSPHRASE || true
  if [ "${KEEP_STAGING:-0}" != "1" ]; then
    rm -rf "$STAGING" "$BASE/$TS.tar.gz" "$BASE/$TS.tar.gz.$EXT" 2>/dev/null || true
  fi
}
trap cleanup EXIT

# --- stage --------------------------------------------------------------------
log "staging to $STAGING"
mkdir -p "$STAGING"

log "dumping postgres ($PGDB as $PGUSER)"
docker compose -f "$YML" exec -T postgres \
  pg_dump -U "$PGUSER" -d "$PGDB" --no-owner > "$STAGING/postgres.sql"
[ -s "$STAGING/postgres.sql" ] || die "postgres dump is empty"

log "archiving n8n data volume"
N8N_VOL="$(docker volume ls --format '{{.Name}}' | grep -E 'n8n-data$' | head -n1 || true)"
[ -n "$N8N_VOL" ] || die "n8n-data docker volume not found"
docker run --rm -v "${N8N_VOL}:/data:ro" -v "$STAGING:/out" alpine:3.20 \
  tar -czf /out/n8n-data.tar.gz -C /data . \
  || die "n8n volume archive failed"

if [ -f "$COMPOSE_DIR/.env" ]; then
  log "including compose .env INSIDE the encrypted archive"
  cp "$COMPOSE_DIR/.env" "$STAGING/compose.env"
  chmod 600 "$STAGING/compose.env"
else
  warn "no .env at $COMPOSE_DIR/.env — skipping (restore will need secrets re-provisioned)"
fi

if [ "${SKIP_D1:-0}" = "1" ]; then
  log "SKIP_D1=1 — skipping heartbeat D1 export"
elif command -v wrangler >/dev/null 2>&1; then
  log "exporting D1 database: $D1NAME"
  if wrangler d1 export "$D1NAME" --remote --output="$STAGING/d1-$D1NAME.sql" \
      >"$STAGING/d1-export.log" 2>&1; then
    log "D1 export ok"
  else
    warn "D1 export failed (see d1-export.log) — continuing without it. Needs CLOUDFLARE_API_TOKEN with D1 perms."
    rm -f "$STAGING/d1-$D1NAME.sql"
  fi
else
  warn "wrangler not installed — skipping D1 export"
fi

log "writing sha256 manifest"
(cd "$STAGING" && sha256sum -- * > SHA256SUMS)

# --- archive + encrypt ----------------------------------------------------------
ARCHIVE="$BASE/$TS.tar.gz"
ENC_FILE="$ARCHIVE.$EXT"
log "creating $ARCHIVE"
tar -czf "$ARCHIVE" -C "$BASE" "$TS"

if [ "$ENC_MODE" = "age" ]; then
  # shellcheck disable=SC2206
  IFS=', ' read -ra RECS <<< "$AGE_RECIPIENTS"
  AGE_ARGS=()
  for r in "${RECS[@]}"; do
    [ -n "$r" ] && AGE_ARGS+=(-r "$r")
  done
  [ "${#AGE_ARGS[@]}" -gt 0 ] || die "AGE_RECIPIENTS parsed to zero recipients"
  age "${AGE_ARGS[@]}" -o "$ENC_FILE" "$ARCHIVE"
  log "encrypted with age for ${#AGE_ARGS[@]} recipient(s)"
else
  gpg --batch --yes --pinentry-mode loopback \
      --passphrase "$BACKUP_PASSPHRASE" \
      --symmetric --cipher-algo AES256 \
      --output "$ENC_FILE" "$ARCHIVE"
  log "encrypted with gpg symmetric AES-256"
fi
[ -s "$ENC_FILE" ] || die "encrypted archive is empty"
rm -f "$ARCHIVE"  # plaintext tar must not survive on disk

# --- upload -------------------------------------------------------------------
DEST="${REMOTE}${TS}/"
log "uploading to $DEST"
rclone copy "$ENC_FILE" "$DEST" --progress=false
log "verifying upload"
rclone check "$(dirname "$ENC_FILE")" "$DEST" \
  || die "rclone check FAILED — remote copy does not match local"

# --- retention ------------------------------------------------------------------
log "pruning to last $RETENTION backups"
mapfile -t DIRS < <(rclone lsf "$REMOTE" --dirs-only 2>/dev/null | sort || true)
if [ "${#DIRS[@]}" -gt "$RETENTION" ]; then
  PRUNE_N=$((${#DIRS[@]} - RETENTION))
  for ((i = 0; i < PRUNE_N; i++)); do
    log "purging old backup: ${DIRS[$i]}"
    rclone purge "${REMOTE}${DIRS[$i]}"
  done
else
  log "nothing to prune (${#DIRS[@]} present)"
fi

SIZE="$(du -h "$ENC_FILE" | cut -f1)"
log "DONE — backup $TS ($SIZE encrypted) at ${DEST}$(basename "$ENC_FILE")"
