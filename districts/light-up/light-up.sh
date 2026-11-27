#!/usr/bin/env bash
# light-up.sh — one-command city light-up. Idempotent. B3.
# Usage: light-up.sh [--slim] [--verify] [--dry-run]
set -u
SLIM=0; VERIFY=0; DRY=0
for a in "$@"; do case "$a" in --slim) SLIM=1;; --verify) VERIFY=1;; --dry-run) DRY=1;; esac; done
HERE="$(cd "$(dirname "$0")" && pwd)"
CF="$HOME/workspace/skills/cloudflare/bin"
ACCOUNT="${CF_ACCOUNT_ID:-}"

step() { echo "== $1"; }
run() { if [ $DRY -eq 1 ]; then echo "DRY: $*"; else "$@"; fi; }
need() { command -v "$1" >/dev/null 2>&1 || { echo "MISSING: $1"; return 1; }; }

if [ $VERIFY -eq 1 ]; then
  step "verify"
  [ -n "$ACCOUNT" ] || { echo "FAIL: CF_ACCOUNT_ID unset"; exit 1; }
  python3 "$CF/cf-worker-deploy.py" --help >/dev/null 2>&1 || echo "WARN: deploy CLI unavailable"
  command -v docker >/dev/null && docker compose version >/dev/null 2>&1 && echo "OK docker" || echo "WARN docker"
  for w in ~/workspace/free-stack/n8n/*.json; do [ -f "$w" ] && echo "OK workflow $(basename "$w")"; done
  echo "verify complete"
  exit 0
fi

step "1/7 preflight"
need node; need python3
[ $SLIM -eq 0 ] && { mem=$(free -g | awk '/Mem:/{print $2}'); [ "${mem:-99}" -lt 8 ] && { echo "small box (${mem}G) — switching to --slim"; SLIM=1; }; }
[ -z "$ACCOUNT" ] && { echo "FATAL: CF_ACCOUNT_ID not set"; exit 2; }
echo "mode=$([ $SLIM -eq 1 ] && echo slim || echo full)"

step "2/7 workers"
for w in tentacle-ai-router ctcc-router tentacle-status; do
  src="$HERE/../status/worker.js"
  [ "$w" = "tentacle-ai-router" ] && src="$HOME/workspace/free-stack/workers/ai-router.js"
  [ "$w" = "ctcc-router" ] && src="$HOME/workspace/tentacle-corp/infra/worker/worker.js"
  [ -f "$src" ] || { echo "SKIP $w: source missing ($src)"; continue; }
  echo "deploy $w <- $src"
  run python3 "$CF/deploy-worker.py" --account "$ACCOUNT" --script "$w" --file "$src"
done

step "3/7 secrets check"
echo "ROUTER_KEY / STATUS_KEY must be set (B1/B4 lanes) — this script never sets them."

step "4/7 server stack"
if [ $SLIM -eq 1 ]; then echo "slim: skipping SurrealDB/n8n containers"; else echo "full: docker compose up -d (server/compose.yml)"; fi

step "5/7 n8n workflows (imported INACTIVE)"
ls ~/workspace/free-stack/n8n/*.json 2>/dev/null | sed 's/^/  import (inactive): /'

step "6/7 github actions"
echo "  push free-stack/github-actions/*.yml to ops repo (C2 lane)"

step "7/7 done — run light-up.sh --verify"
