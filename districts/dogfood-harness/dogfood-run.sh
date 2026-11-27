#!/usr/bin/env bash
# dogfood-run.sh — one canary request through the edge AI router; log the result.
# Non-sensitive canary ONLY. Auth via vault surrogate; raw key never handled.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
LOG="$HERE/dogfood-log.jsonl"
ROUTER_CALL="$HOME/workspace/skills/ai-router/bin/router-call.py"
CANARY="Canary probe from Cute Tentacle Cloud City dogfood harness. Reply with the single word: ALIVE"
TS=$(date -u +%FT%TZ)
T0=$(date +%s%3N)

if [ ! -x "$ROUTER_CALL" ]; then
  echo "{\"ts\":\"$TS\",\"ok\":false,\"error\":\"router-call.py missing\"}" >> "$LOG"
  exit 1
fi

OUT=$("$ROUTER_CALL" --prompt "$CANARY" --max-tokens 16 2>&1)
RC=$?
T1=$(date +%s%3N)
LAT=$((T1 - T0))
LANE=$(echo "$OUT" | grep -oE '"lane":"[^"]+"' | head -1 | cut -d'"' -f4)
STATUS=$(echo "$OUT" | grep -oE '"status":[0-9]+' | head -1 | cut -d: -f2)

if [ $RC -eq 0 ]; then
  echo "{\"ts\":\"$TS\",\"ok\":true,\"lane\":\"${LANE:-unknown}\",\"status\":${STATUS:-0},\"latency_ms\":$LAT}" >> "$LOG"
else
  ERR=$(echo "$OUT" | head -c 200 | tr '"' "'")
  echo "{\"ts\":\"$TS\",\"ok\":false,\"error\":\"$ERR\",\"latency_ms\":$LAT}" >> "$LOG"
fi
exit 0
