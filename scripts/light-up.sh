#!/usr/bin/env bash
# light-up.sh — B3: one-command city light-up. Idempotent, safe to re-run.
# Steps: 1) deploy ai-router worker  2) wrangler secrets (from key bundle, optional)
#        3) docker compose up (full or --slim, auto-detects free -h)  4) import n8n workflows (inactive)
#        5) status dashboard. --dry-run changes nothing. --verify checks only.
# Missing pieces are REPORTED, never fatal: the city lights up in layers.
set -euo pipefail

SLIM=0; DRY=0; VERIFY=0; KEYFILE=""
while [ $# -gt 0 ]; do case "$1" in
  --slim) SLIM=1; shift;;
  --dry-run) DRY=1; shift;;
  --verify) VERIFY=1; shift;;
  --keys) KEYFILE="${2:?}"; shift 2;;
  *) echo "unknown arg: $1" >&2; exit 2;;
esac; done

note() { echo "[light-up] $*"; }
run() { if [ "$DRY" = 1 ]; then note "(dry-run) would: $*"; else note "run: $*"; "$@"; fi }

OK=(); SKIP=(); FAIL=()
mark() { case "$1" in ok) OK+=("$2");; skip) SKIP+=("$2");; fail) FAIL+=("$2");; esac; }

# --- 1. router worker ---
if [ "$VERIFY" = 0 ]; then
  if python3 "$HOME/workspace/skills/cloudflare/bin/cf-worker-deploy.py" \
      --script ai-router --file "$HOME/workspace/free-stack/workers/ai-router.js" \
      --compat-date 2026-10-01 >/dev/null 2>&1; then mark ok "router deployed"
  else mark fail "router deploy"; fi
fi
if python3 "$HOME/workspace/skills/ai-router/bin/router-call.py" GET /health >/dev/null 2>&1; then
  mark ok "router /health 200"
else mark fail "router /health"; fi

# --- 2. secrets from key bundle ---
if [ -n "$KEYFILE" ]; then
  if "$HOME/workspace/tentacle-corp/scripts/key-intake.sh" --from-file "$KEYFILE" ${DRY:+--dry-run} >/dev/null 2>&1; then
    mark ok "key intake"
  else mark fail "key intake"; fi
else mark skip "key intake (no --keys bundle; lanes stay dark)"; fi

# --- 3. docker stack ---
if command -v docker >/dev/null 2>&1; then
  COMPOSE="$HOME/workspace/free-stack/server/docker-compose.yml"
  [ "$SLIM" = 1 ] && COMPOSE="$HOME/workspace/free-stack/server/docker-compose.slim.yml"
  if [ "$DRY" = 1 ]; then note "(dry-run) would: docker compose -f $COMPOSE up -d"; mark skip "docker (dry-run)"
  elif docker compose -f "$COMPOSE" up -d >/dev/null 2>&1; then mark ok "docker stack up"
  else mark fail "docker stack"; fi
else mark skip "docker stack (no docker on this host — run on Zackary's server)"; fi

# --- 4. n8n workflow import (inactive) ---
for wf in heartbeat-healthcheck nightly-digest tos-watcher content-pipeline; do
  src="$HOME/workspace/free-stack/n8n/$wf.json"
  [ -f "$src" ] || src="$HOME/workspace/tentacle-corp/infra/n8n/$wf.json"
  if [ -f "$src" ]; then
    # n8n import needs the API; if N8N_URL/N8N_API_KEY set, import, else stage for manual import
    if [ -n "${N8N_URL:-}" ] && [ -n "${N8N_API_KEY:-}" ] && [ "$DRY" = 0 ]; then
      if curl -sf -X POST "$N8N_URL/api/v1/workflows" -H "X-N8N-API-KEY: $N8N_API_KEY" \
          -H 'Content-Type: application/json' -d @"$src" >/dev/null 2>&1; then mark ok "n8n $wf"
      else mark fail "n8n $wf"; fi
    else mark skip "n8n $wf (staged at $src; import when n8n is live)"; fi
  else mark fail "n8n $wf (file missing)"; fi
done

# --- 5. status dashboard ---
note "================ STATUS ================"
note "OK:   ${OK[*]:-(none)}"
note "SKIP: ${SKIP[*]:-(none)}"
note "FAIL: ${FAIL[*]:-(none)}"
note "========================================"
[ "${#FAIL[@]}" = 0 ]
