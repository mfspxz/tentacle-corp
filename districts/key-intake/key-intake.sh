#!/usr/bin/env bash
# key-intake.sh — vault bundle in, lanes verified. B1 intake automation.
# Usage: key-intake.sh < bundle.txt | key-intake.sh --dry-run < bundle.txt
# Reads from stdin only. Never persists secrets to disk.
set -u
DRY=0
[ "${1:-}" = "--dry-run" ] && DRY=1
HERE="$(cd "$(dirname "$0")" && pwd)"
SET_SECRET="$HOME/workspace/skills/cloudflare/bin/set-secret.py"
ROUTER_CALL="$HOME/workspace/skills/ai-router/bin/router-call.py"
SCRIPT="tentacle-ai-router"

declare -A MAP=( [gemini]=GEMINI_KEY [groq]=GROQ_KEY [mistral]=MISTRAL_KEY
  [nvidia]=NVIDIA_KEY [openrouter]=OPENROUTER_KEY [deepseek]=DEEPSEEK_KEY
  [zai]=ZAI_KEY [sambanova]=SAMBANOVA_KEY )
declare -A VALUES=()

while IFS= read -r line; do
  [[ "$line" =~ ^#.*$ || -z "$line" ]] && continue
  name="${line%%=*}"; value="${line#*=}"
  VALUES["$name"]="$value"
done

ACCOUNT="${CF_ACCOUNT_ID:-}"
[ -z "$ACCOUNT" ] && { echo "FATAL: CF_ACCOUNT_ID not set"; exit 2; }

ok=0; failed=()
for name in "${!MAP[@]}"; do
  env_name="${MAP[$name]}"
  value="${VALUES[$name]:-}"
  [ -z "$value" ] && { echo "SKIP $name ($env_name): not in bundle"; continue; }
  if [ $DRY -eq 1 ]; then
    echo "DRY $name: would set $env_name on $SCRIPT"
    continue
  fi
  if printf '%s' "$value" | python3 "$SET_SECRET" --account "$ACCOUNT" --script "$SCRIPT" --secret-name "$env_name" >/dev/null 2>&1; then
    echo "SET $name ($env_name)"
  else
    echo "FAIL $name ($env_name): secret put failed"
    failed+=("$name")
    continue
  fi
  # Live lane verification: one test prompt through the router.
  if "$ROUTER_CALL" --lane "$name" --prompt "intake probe: reply OK" --max-tokens 8 >/dev/null 2>&1; then
    echo "LIVE $name: 200 on test prompt"
    ok=$((ok+1))
  else
    echo "DARK $name: test prompt failed"
    failed+=("$name")
  fi
done

echo "---"
echo "verified=$ok failed=${#failed[@]}${failed:+ (${failed[*]})}"
[ $DRY -eq 1 ] && exit 0
[ $ok -ge 6 ] && [ ${#failed[@]} -eq 0 ] && { echo "B1 DONE: >=6 keyed lanes verified"; exit 0; }
echo "B1 INCOMPLETE"
exit 1
