#!/usr/bin/env bash
# health-check.sh — external heartbeat probe for the tentacle-status worker.
# Usage: STATUS_KEY=<key> health-check.sh
# Exit 0 = healthy. Non-zero = alert-worthy (wire stdout into the alert path).
set -u
BASE="${STATUS_BASE:-https://tentacle-status.cutecity.workers.dev}"
KEY="${STATUS_KEY:-}"
[ -z "$KEY" ] && { echo "ALERT health-check: STATUS_KEY unset"; exit 2; }

code=$(curl -s -o /tmp/status-body.json -w "%{http_code}" --max-time 20 \
  "$BASE/api/status?key=$KEY")
if [ "$code" != "200" ]; then
  echo "ALERT health-check: http=$code (expected 200)"
  exit 1
fi
ok=$(python3 -c "import json;print(json.load(open('/tmp/status-body.json')).get('ok'))" 2>/dev/null)
[ "$ok" = "True" ] || { echo "ALERT health-check: body not ok"; exit 1; }
echo "OK status worker healthy $(date -u +%FT%TZ)"
