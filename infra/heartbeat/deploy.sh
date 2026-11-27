#!/usr/bin/env bash
# deploy.sh — deploy the ctcc-router worker (edge router + heartbeat ingest).
#
# Standing deploy order (Zackary, 2026-10-05): geppetto-built software deploys
# without a review gate. $0/no-card: everything here is free tier.
# Audit 2026-10-06: fixed stale header (was: blocked-on-credential), added
# non-interactive secret support, authed smoke test, poll-until-200
# (control-plane propagation races are real — proven 2026-10-05).
#
# Usage:
#   CLOUDFLARE_API_TOKEN='<token>' ./deploy.sh            # token via env (never stored)
#   HEARTBEAT_SECRET='<v>' ./deploy.sh                    # set/rotate secret non-interactively
#   CTCC_WEBHOOK_SECRET='<v>' ./deploy.sh                 # same for webhook secret
# Without env vars, secrets are left untouched (never prompted in automation).
set -euo pipefail
cd "$(dirname "$0")/../worker"

need() { command -v "$1" >/dev/null 2>&1 || { echo "missing: $1" >&2; exit 2; }; }
need wrangler

echo "== 1. Cloudflare auth check =="
if ! wrangler whoami >/dev/null 2>&1; then
  echo "BLOCKED: no valid Cloudflare credential." >&2
  echo "  export CLOUDFLARE_API_TOKEN='<token>'   # or: wrangler login" >&2
  exit 3
fi
echo "auth OK"

echo "== 2. wrangler.toml bindings check =="
if grep -q "PASTE_KV_NAMESPACE_ID_HERE" wrangler.toml; then
  echo "KV namespace id not set. Run: wrangler kv:namespace create CTCC_KV" >&2
  exit 4
fi
if grep -q "PASTE_D1_DATABASE_ID_HERE" wrangler.toml; then
  echo "D1 database id not set. Run: wrangler d1 create heartbeat-log" >&2
  exit 4
fi
echo "bindings OK"

echo "== 3. D1 migration =="
wrangler d1 migrations apply heartbeat-log --remote --migrations-path ../heartbeat/migrations
echo "migration OK"

echo "== 4. secrets (env only; values never touch disk) =="
for s in CTCC_WEBHOOK_SECRET HEARTBEAT_SECRET; do
  val="${!s:-}"
  if [ -n "$val" ]; then
    printf '%s' "$val" | wrangler secret put "$s" && echo "set $s"
  else
    echo "keep existing $s"
  fi
done

echo "== 5. deploy =="
wrangler deploy

echo "== 6. smoke test (poll-until-200, authed) =="
URL="$(grep '^name' wrangler.toml | cut -d'"' -f2)"
BASE="https://${URL}.workers.dev"
HDR=()
if [ -n "${HEARTBEAT_SECRET:-}" ]; then HDR=(-H "x-heartbeat-secret: $HEARTBEAT_SECRET"); fi
ok=0
for i in $(seq 1 12); do
  code="$(curl -s -m 20 -o /dev/null -w '%{http_code}' "${HDR[@]}" "$BASE/health" || true)"
  if [ "$code" = "200" ]; then ok=1; break; fi
  echo "attempt $i: /health -> $code (waiting 10s)"
  sleep 10
done
if [ "$ok" != "1" ]; then echo "SMOKE TEST FAILED: /health never returned 200" >&2; exit 5; fi
echo "smoke OK: /health 200"
if [ "${#HDR[@]}" -gt 0 ]; then
  echo "ingest/root/handshake live at:"
  echo "  POST $BASE/ingest     (x-heartbeat-secret)"
  echo "  GET  $BASE/root       (x-heartbeat-secret)"
  echo "  GET  $BASE/handshake  (x-heartbeat-secret)"
  echo "  GET  $BASE/positions  (x-heartbeat-secret)"
  echo "  GET  $BASE/devices    (x-heartbeat-secret)"
else
  echo "(no HEARTBEAT_SECRET in env: authed endpoints not smoke-tested)"
fi
echo "Full contract: ../heartbeat/PROTOCOL.md"
