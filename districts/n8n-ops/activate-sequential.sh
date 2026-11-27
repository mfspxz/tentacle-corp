#!/usr/bin/env bash
# activate-sequential.sh — C1 sequencer. One workflow at a time, 48h solo each.
# Usage: activate-sequential.sh [--status]
# The 48h rule is enforced in code. Skipping ahead is refused.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
LOG="$HERE/activation-log.jsonl"
N8N_DIR="$HOME/workspace/free-stack/n8n"
ORDER=(heartbeat-healthcheck nightly-digest tos-watcher content-pipeline)
SOLO_HOURS=48

now=$(date +%s)
last_active=""; last_ts=0
if [ -f "$LOG" ]; then
  last_line=$(tail -1 "$LOG")
  last_active=$(echo "$last_line" | python3 -c "import sys,json;print(json.load(sys.stdin).get('workflow',''))" 2>/dev/null)
  last_ts=$(echo "$last_line" | python3 -c "import sys,json,datetime;print(int(datetime.datetime.fromisoformat(json.load(sys.stdin)['activated_at']).timestamp()))" 2>/dev/null || echo 0)
fi

if [ "${1:-}" = "--status" ]; then
  echo "last_activated=$last_active"
  [ -n "$last_active" ] && echo "solo_until=$(date -u -d "@$((last_ts + SOLO_HOURS*3600))" +%FT%TZ 2>/dev/null || echo unknown)"
  echo "order: ${ORDER[*]}"
  exit 0
fi

# find next in order
next=""
for i in "${!ORDER[@]}"; do
  if [ "${ORDER[$i]}" = "$last_active" ]; then
    next="${ORDER[$((i+1))]:-}"
    break
  fi
done
[ -z "$last_active" ] && next="${ORDER[0]}"
[ -z "$next" ] && { echo "C1 COMPLETE: all 4 workflows activated"; exit 0; }

# 48h solo gate
if [ -n "$last_active" ] && [ "$last_ts" -gt 0 ]; then
  elapsed=$(( (now - last_ts) / 3600 ))
  if [ "$elapsed" -lt "$SOLO_HOURS" ]; then
    echo "REFUSED: $last_active has run solo ${elapsed}h < ${SOLO_HOURS}h. Next: $next."
    exit 1
  fi
fi

src="$N8N_DIR/$next.json"
[ -f "$src" ] || { echo "FATAL: workflow source missing: $src"; exit 2; }
echo "NEXT: $next"
echo "  1. import $src into n8n (stays INACTIVE until auth attached)"
echo "  2. attach Header Auth (security review requirement)"
echo "  3. activate; verify first execution clean"
echo "  4. record: echo '{\"workflow\":\"$next\",\"activated_at\":\"$(date -u +%FT%TZ)\",\"solo_hours\":$SOLO_HOURS}' >> $LOG"
echo "Manual steps 1-4 required (n8n API credentials are Zackary's lane)."
