#!/usr/bin/env bash
#
# restore.sh — decrypt + restore a Tentacle City R2 backup. DESTRUCTIVE.
#
# Usage:
#   ./restore.sh <TIMESTAMP> <postgres|n8n|d1|env|all> --i-understand-this-destroys-data
#
# Example:
#   R2_ACCOUNT_ID=... R2_ACCESS_KEY_ID=... R2_SECRET_ACCESS_KEY=... \
#   AGE_IDENTITY=/root/.age/identity.txt \
#   ./restore.sh 20251006T030000Z postgres --i-understand-this-destroys-data
#
# Required env: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY
# Decryption (match what backup.sh used):
#   AGE_IDENTITY     path to the age PRIVATE identity file (stays OFFLINE, never in repo)
#   BACKUP_PASSPHRASE fallback for gpg-encrypted archives
#
# What each target does:
#   postgres  stops n8n+authentik, wipes the public schema, replays postgres.sql, restarts
#   n8n       stops n8n, restores the n8n-data volume from tar, restarts n8n
#             (n8n workflows live in postgres when DB_TYPE=postgresdb; the volume
#              holds config + the credentials encryption key)
#   d1        replays the D1 export via `wrangler d1 execute --file`.
#             Caveat: this REPLAYS statements into the live D1 database; for a true
#             point-in-time restore, create a FRESH D1 database and replay there.
#   env       restores compose .env (current .env is first copied to .env.bak-<ts>)
#   all       everything above, in dependency order
#
# COMPARTMENTATION: the decryption identity/passphrase must NEVER be stored
# alongside this script, in the repo, or in the R2 bucket.

set -euo pipefail

log()  { printf '[%s] %s\n' "$(date -u +%FT%TZ)" "$*"; }
warn() { printf '[%s] WARN: %s\n' "$(date -u +%FT%TZ)" "$*" >&2; }
die()  { printf '[%s] FATAL: %s\n' "$(date -u +%FT%TZ)" "$*" >&2; exit 1; }

[ "${3:-}" = "--i-understand-this-destroys-data" ] \
  || die "refusing: pass --i-understand-this-destroys-data as the 3rd argument"
TS="${1:?usage: restore.sh <TIMESTAMP> <target> --i-understand-this-destroys-data}"
TARGET="${2:?usage: restore.sh <TIMESTAMP> <target> --i-understand-this-destroys-data}"

: "${R2_ACCOUNT_ID:?set R2_ACCOUNT_ID}"
: "${R2_ACCESS_KEY_ID:?set R2_ACCESS_KEY_ID}"
: "${R2_SECRET_ACCESS_KEY:?set R2_SECRET_ACCESS_KEY}"
for cmd in docker rclone tar sha256sum; do
  command -v "$cmd" >/dev/null 2>&1 || die "required command missing: $cmd"
done

BUCKET="${R2_BUCKET:-cute-city-production}"
REMOTE="r2:${BUCKET}/backups/${TS}/"
BASE="${BACKUP_STAGING_DIR:-/tmp/freestack-restore}"
STAGING="$BASE/$TS"
COMPOSE_DIR="${FREESTACK_COMPOSE_DIR:-$HOME/workspace/free-stack/server}"
YML="$COMPOSE_DIR/docker-compose.yml"
PGUSER="${POSTGRES_USER:-freestack}"
PGDB="${POSTGRES_DB:-freestack}"
D1NAME="${HEARTBEAT_D1_NAME:-heartbeat-log}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export RCLONE_CONFIG="${RCLONE_CONFIG:-$SCRIPT_DIR/rclone.conf.template}"

cleanup() { unset BACKUP_PASSPHRASE || true; }
trap cleanup EXIT

log "fetching backup $TS"
mkdir -p "$STAGING"
rclone copy "$REMOTE" "$STAGING" \
  || die "download failed — check the timestamp exists: rclone lsd r2:${BUCKET}/backups/"

log "verifying sha256 manifest"
(cd "$STAGING" && sha256sum -c SHA256SUMS) || die "manifest verification FAILED — aborting"

ENC="$(ls "$STAGING"/*.age "$STAGING"/*.gpg 2>/dev/null | head -n1 || true)"
[ -n "$ENC" ] || die "no encrypted archive found in backup"

ARCHIVE="$BASE/$TS.tar.gz"
case "$ENC" in
  *.age)
    [ -n "${AGE_IDENTITY:-}" ] || die "age archive needs AGE_IDENTITY=/path/to/private-identity"
    command -v age >/dev/null 2>&1 || die "age not installed"
    age --decrypt --identity "$AGE_IDENTITY" -o "$ARCHIVE" "$ENC"
    ;;
  *.gpg)
    [ -n "${BACKUP_PASSPHRASE:-}" ] || die "gpg archive needs BACKUP_PASSPHRASE"
    command -v gpg >/dev/null 2>&1 || die "gpg not installed"
    gpg --batch --yes --pinentry-mode loopback --passphrase "$BACKUP_PASSPHRASE" \
        --output "$ARCHIVE" --decrypt "$ENC"
    ;;
esac
tar -xzf "$ARCHIVE" -C "$BASE"
DATA="$STAGING"  # extracted tree lands here (tar contained $TS/)

dc() { docker compose -f "$YML" "$@"; }

do_postgres() {
  [ -f "$DATA/postgres.sql" ] || die "postgres.sql missing from backup"
  log "STOPPING dependents (n8n, authentik) — postgres restore is destructive"
  dc stop n8n authentik-server authentik-worker 2>/dev/null || true
  log "wiping public schema and replaying dump"
  dc exec -T postgres psql -U "$PGUSER" -d "$PGDB" \
    -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"
  dc exec -T postgres psql -U "$PGUSER" -d "$PGDB" -v ON_ERROR_STOP=1 \
    < "$DATA/postgres.sql"
  log "restarting dependents"
  dc start n8n authentik-server authentik-worker 2>/dev/null || dc up -d n8n authentik-server authentik-worker
  log "postgres restore complete"
}

do_n8n() {
  [ -f "$DATA/n8n-data.tar.gz" ] || die "n8n-data.tar.gz missing from backup"
  N8N_VOL="$(docker volume ls --format '{{.Name}}' | grep -E 'n8n-data$' | head -n1 || true)"
  [ -n "$N8N_VOL" ] || die "n8n-data docker volume not found"
  log "stopping n8n"
  dc stop n8n
  log "restoring volume $N8N_VOL"
  docker run --rm -v "${N8N_VOL}:/data" -v "$DATA:/in:ro" alpine:3.20 \
    sh -c 'rm -rf /data/* /data/.[!.]* 2>/dev/null; tar -xzf /in/n8n-data.tar.gz -C /data'
  dc start n8n
  log "n8n volume restore complete — verify workflows load before trusting it"
}

do_d1() {
  [ -f "$DATA/d1-$D1NAME.sql" ] || die "d1-$D1NAME.sql missing from backup (D1 export was skipped?)"
  command -v wrangler >/dev/null 2>&1 || die "wrangler not installed"
  warn "replaying D1 export into LIVE database $D1NAME (see header caveat for point-in-time)"
  wrangler d1 execute "$D1NAME" --remote --file="$DATA/d1-$D1NAME.sql"
  log "d1 replay complete"
}

do_env() {
  [ -f "$DATA/compose.env" ] || die "compose.env missing from backup"
  if [ -f "$COMPOSE_DIR/.env" ]; then
    cp "$COMPOSE_DIR/.env" "$COMPOSE_DIR/.env.bak-$TS"
    log "current .env backed up to .env.bak-$TS"
  fi
  cp "$DATA/compose.env" "$COMPOSE_DIR/.env"
  chmod 600 "$COMPOSE_DIR/.env"
  log ".env restored — restart the stack: docker compose -f $YML up -d"
}

case "$TARGET" in
  postgres) do_postgres ;;
  n8n)      do_n8n ;;
  d1)       do_d1 ;;
  env)      do_env ;;
  all)      do_postgres; do_n8n; do_d1; do_env ;;
  *)        die "unknown target: $TARGET (postgres|n8n|d1|env|all)" ;;
esac

log "RESTORE DONE — run the health checks before trusting this host"
