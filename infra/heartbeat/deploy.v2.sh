#!/usr/bin/env bash
# deploy.v2.sh — HARDENED deploy for the ctcc-router worker. STAGED FIX.
#
# Status: NOT yet canonical. The original deploy.sh is interactive-only and is
# currently bypassed (the 2026-10-06 live deploy was done by hand — see ledger
# seq 76-77). This v2 is the proposed replacement. Do NOT run against production
# until Zackary reviews. $0/no-card: everything here is free tier.
#
# Non-interactive by default. Secrets come from the ENVIRONMENT, never from
# prompts, never from disk, never from argv. Values are unset after use.
#
#   export CTCC_WEBHOOK_SECRET='<from Secure Vault, transient>'
#   export HEARTBEAT_SECRET='<from Secure Vault, transient>'
#   # optional: export N8N_DIGEST_WEBHOOK='<url>'
#   ./deploy.v2.sh --yes
#
# Flags:
#   --yes              required when stdin is not a TTY (refuses to prompt)
#   --interactive      allow prompting, but ONLY if stdin is a TTY
#   --skip-verify      do not run the post-deploy health check
#   --auto-rollback    on verify failure, attempt `wrangler rollback` to the
#                      pre-deploy deployment id (best effort; see step 8)
#   --dry-run-only     stop after preflight (no auth, no mutations)
#
# Exit codes: 0 ok · 2 missing tool · 3 auth · 4 config · 5 preflight ·
#             6 migration · 7 secret · 8 deploy · 9 verify · 10 rollback-needed
set -euo pipefail
cd "$(dirname "$0")/../worker"

YES=0; INTERACTIVE=0; SKIP_VERIFY=0; AUTO_ROLLBACK=0; DRY_RUN_ONLY=0
for a in "$@"; do
  case "$a" in
    --yes) YES=1 ;;
    --interactive) INTERACTIVE=1 ;;
    --skip-verify) SKIP_VERIFY=1 ;;
    --auto-rollback) AUTO_ROLLBACK=1 ;;
    --dry-run-only) DRY_RUN_ONLY=1 ;;
    *) echo "unknown flag: $a" >&2; exit 2 ;;
  esac
done

LOGDIR="../heartbeat/deploys"
mkdir -p "$LOGDIR"
RUN_TS="$(date -u +%Y%m%dT%H%M%SZ)"
RUNLOG="$LOGDIR/deploy-$RUN_TS.log"
log() { echo "[$(date -u +%H:%M:%S)] $*" | tee -a "$RUNLOG"; }
fail() { log "FATAL: $*"; exit "${2:-1}"; }

# ---- 0. deploy lock: no two deploys at once (last-write-wins is not a plan)
LOCK="$LOGDIR/.deploy.lock"
exec 9>"$LOCK"
if ! flock -n 9; then
  fail "another deploy is running (lock: $LOCK)" 2
fi
log "lock acquired"

need() { command -v "$1" >/dev/null 2>&1 || fail "missing tool: $1" 2; }
need wrangler
need curl
need flock

# ---- 1. preflight: wrangler version pin + credential-free config validation
WV="$(wrangler --version 2>/dev/null | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -1)"
log "wrangler version: ${WV:-unknown}"
# shellcheck disable=SC2206
case "${WV:-0.0.0}" in
  4.*) log "wrangler major version OK (>=4)" ;;
  *)   fail "wrangler $WV not in supported range (>=4,<5). Pin or upgrade deliberately." 5 ;;
esac

for ph in PASTE_KV_NAMESPACE_ID_HERE PASTE_D1_DATABASE_ID_HERE; do
  if grep -q "$ph" wrangler.toml; then
    fail "wrangler.toml still contains placeholder $ph — create the resource first" 4
  fi
done
[ -n "$(ls ../heartbeat/migrations/*.sql 2>/dev/null)" ] || fail "no migration files found" 4

log "credential-free bundle check (wrangler deploy --dry-run)…"
if ! wrangler deploy --dry-run >>"$RUNLOG" 2>&1; then
  fail "dry-run failed: config or worker.js does not bundle. See $RUNLOG" 5
fi
log "preflight OK"
[ "$DRY_RUN_ONLY" = 1 ] && { log "dry-run-only: stopping before any mutation"; exit 0; }

# ---- 2. auth.
# GOTCHA (proven 2026-10-06): `wrangler whoami` exits 0 EVEN WHEN NOT
# AUTHENTICATED ("You are not authenticated. Please run `wrangler login`.").
# The original deploy.sh's `if ! wrangler whoami` gate NEVER FIRES.
# So: require a token in env AND reject output containing "not authenticated".
auth_ok=0
if [ -n "${CLOUDFLARE_API_TOKEN:-}" ]; then
  who_out="$(timeout 30 wrangler whoami 2>&1 || true)"
  printf '%s\n' "$who_out" >>"$RUNLOG"
  if printf '%s' "$who_out" | grep -qi "not authenticated"; then
    log "CLOUDFLARE_API_TOKEN is set but Cloudflare rejected it"
  else
    auth_ok=1
  fi
else
  log "CLOUDFLARE_API_TOKEN not set — wrangler has no non-interactive credential"
fi
if [ "$auth_ok" = 0 ]; then
  fail "no valid Cloudflare credential. Get a working API token from Zackary via Secure Vault, then: export CLOUDFLARE_API_TOKEN='<token>' (never paste into chat, never write to disk)" 3
fi
log "auth OK"

# ---- 3. capture current deployment id for rollback targeting (best effort)
PREV_DEPLOY=""
dep_out="$(timeout 45 wrangler deployments list 2>/dev/null || true)"
# strip ANSI, grab first UUID-shaped token (banner lines contain none)
PREV_DEPLOY="$(printf '%s' "$dep_out" | sed 's/\x1b\[[0-9;]*m//g' | grep -oE '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' | head -1)"
log "pre-deploy deployment id: ${PREV_DEPLOY:-unknown}"

# ---- 4. D1 migrations (forward-only; wrangler journals applied ones)
log "pending migrations:"
wrangler d1 migrations list heartbeat-log --remote 2>&1 | tee -a "$RUNLOG" || true
if ! wrangler d1 migrations apply heartbeat-log --remote \
      --migrations-path ../heartbeat/migrations >>"$RUNLOG" 2>&1; then
  fail "D1 migration failed. Schema may be partially applied; migrations are forward-only — fix FORWARD, do not hand-edit D1." 6
fi
log "migrations OK"

# ---- 5. secrets: env-var driven, never prompted in non-interactive runs
set_secret() { # $1 = name, $2 = env var name, $3 = required(1/0)
  local name="$1" envname="$2" required="$3" val=""
  val="${!envname:-}"
  if [ -z "$val" ] && [ "$INTERACTIVE" = 1 ] && [ -t 0 ]; then
    printf "paste %s (empty = keep existing): " "$name"
    IFS= read -rs val; echo
  fi
  if [ -z "$val" ]; then
    if [ "$required" = 1 ]; then
      # required-but-missing: keep-existing is only safe if a value was set before.
      # Distinguish "list worked, name absent" from "list command failed" —
      # a failed list must NEVER be read as "no existing value" (fail closed).
      existing="$(timeout 45 wrangler secret list 2>/dev/null || true)"
      if [ -z "$existing" ]; then
        fail "secret $name: $envname empty AND could not list existing secrets (command failed) — refusing to guess. Set $envname and re-run." 7
      elif printf '%s' "$existing" | grep -q "$name"; then
        log "secret $name: not provided, keeping existing value"
      else
        fail "secret $name is required but $envname is empty and no existing value found" 7
      fi
    else
      log "secret $name: optional, skipped"
    fi
    return 0
  fi
  [ "${#val}" -ge 16 ] || fail "secret $name shorter than 16 chars — refusing (likely paste error)" 7
  if ! printf '%s' "$val" | wrangler secret put "$name" >>"$RUNLOG" 2>&1; then
    fail "wrangler secret put $name failed — worker NOT yet redeployed, live worker still on old secrets. Fix and re-run; re-run is idempotent." 7
  fi
  unset "$envname" 2>/dev/null || true   # shrink env exposure window
  log "secret $name: rotated"
}
set_secret CTCC_WEBHOOK_SECRET CTCC_WEBHOOK_SECRET 1
set_secret HEARTBEAT_SECRET     HEARTBEAT_SECRET     1
set_secret N8N_DIGEST_WEBHOOK   N8N_DIGEST_WEBHOOK   0

# ---- 6. deploy
if ! wrangler deploy >>"$RUNLOG" 2>&1; then
  # D1 migrations from step 4 are already applied; deploy failed.
  # Recovery: fix the worker/bundle issue and RE-RUN (migrations are idempotent
  # via the wrangler journal + IF NOT EXISTS). Do NOT attempt to un-apply.
  fail "wrangler deploy failed AFTER migrations were applied. State: schema=new, code=old. Recovery: fix forward and re-run this script." 8
fi
log "deploy OK"

# ---- 7. verify: poll /health until healthy (propagation took ~90s historically)
if [ "$SKIP_VERIFY" = 0 ]; then
  WNAME="$(grep '^name' wrangler.toml | cut -d'"' -f2)"
  URL="https://${WNAME}.workers.dev"
  log "verifying $URL/health …"
  ok=0
  for i in $(seq 1 18); do   # ~3 minutes
    body="$(curl -s -m 10 "$URL/health" || true)"
    if printf '%s' "$body" | grep -q '"ok"[[:space:]]*:[[:space:]]*true'; then
      ok=1; log "health OK (attempt $i): $body"; break
    fi
    log "attempt $i: not healthy yet — waiting 10s"
    sleep 10
  done
  if [ "$ok" = 0 ]; then
    log "VERIFY FAILED: $URL/health never returned ok:true within 3 min"
    if [ "$AUTO_ROLLBACK" = 1 ] && [ -n "$PREV_DEPLOY" ]; then
      log "attempting rollback to $PREV_DEPLOY …"
      if wrangler rollback "$PREV_DEPLOY" >>"$RUNLOG" 2>&1; then
        log "rollback issued — re-run verify manually"
      else
        log "automatic rollback FAILED — roll back by hand: wrangler rollback $PREV_DEPLOY"
      fi
    elif [ -n "$PREV_DEPLOY" ]; then
      log "manual rollback available: wrangler rollback $PREV_DEPLOY"
    else
      log "no previous deployment id captured — roll back via the Cloudflare dashboard (Workers > ctcc-router > Deployments)"
    fi
    fail "deploy verify failed" 10
  fi
else
  log "verify skipped (--skip-verify)"
fi

log "DONE. Endpoints:"
WNAME="$(grep '^name' wrangler.toml | cut -d'"' -f2)"
log "  POST https://${WNAME}.workers.dev/ingest     (x-heartbeat-secret)"
log "  GET  https://${WNAME}.workers.dev/root       (x-heartbeat-secret)"
log "  GET  https://${WNAME}.workers.dev/handshake  (x-heartbeat-secret)"
log "run log: $RUNLOG (no secret values recorded)"
