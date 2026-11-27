#!/usr/bin/env bash
# key-intake.sh — B1: vaulted keys -> wrangler secret put batch -> live lane verify.
# Usage:
#   key-intake.sh --from-env            # keys in env vars (GEMINI_KEY=... etc)
#   key-intake.sh --from-file KEYS.env  # KEY=value per line (chmod 600; deleted after? NO - user manages)
#   key-intake.sh --verify-only         # skip wrangler, just live-test lanes
#   key-intake.sh --dry-run             # print what WOULD happen, change nothing
#
# Keys handled (only non-empty ones are uploaded; missing are listed, not failed):
#   GEMINI_KEY GROQ_KEY MISTRAL_KEY NVIDIA_KEY OPENROUTER_KEY ZAI_KEY SAMBANOVA_KEY DEEPSEEK_KEY
#
# Secrets are NEVER echoed. Wrangler reads each value from stdin.
# Live verify uses the ai-router skill surrogate (vault custom.ai-router), so the
# ROUTER_KEY is never needed in this script.
set -euo pipefail

WORKER_DIR="$HOME/workspace/free-stack/workers"
ROUTER_CALL="$HOME/workspace/skills/ai-router/bin/router-call.py"
ROUTER_URL="https://ai-router.cutecity.workers.dev"
KEYS=(GEMINI_KEY GROQ_KEY MISTRAL_KEY NVIDIA_KEY OPENROUTER_KEY ZAI_KEY SAMBANOVA_KEY DEEPSEEK_KEY)
MODE="env"; SRC=""; DRY=0; VERIFY_ONLY=0

while [ $# -gt 0 ]; do case "$1" in
  --from-env) MODE=env; shift;;
  --from-file) MODE=file; SRC="${2:?}"; shift 2;;
  --verify-only) VERIFY_ONLY=1; shift;;
  --dry-run) DRY=1; shift;;
  *) echo "unknown arg: $1" >&2; exit 2;;
esac; done

get_key() { # $1 = name; prints value or empty
  if [ "$MODE" = file ]; then
    grep -E "^${1}=" "$SRC" 2>/dev/null | head -1 | cut -d= -f2- || true
  else
    printf '%s' "${!1:-}"
  fi
}

note() { echo "[key-intake] $*"; }
DRY_RUN_NOTE=""; [ "$DRY" = 1 ] && DRY_RUN_NOTE="(dry-run) "

present=(); missing=()
for k in "${KEYS[@]}"; do
  v="$(get_key "$k")"
  if [ -n "$v" ]; then present+=("$k"); else missing+=("$k"); fi
done

note "keys present: ${present[*]:-(none)}"
note "keys missing (staying dark): ${missing[*]:-(none)}"

if [ "$VERIFY_ONLY" = 0 ] && [ "${#present[@]}" -gt 0 ]; then
  if [ "$DRY" = 1 ]; then
    note "${DRY_RUN_NOTE}would: cd $WORKER_DIR && for each present key: printf %s <val> | wrangler secret put <KEY>"
  else
    command -v wrangler >/dev/null || { note "wrangler not found; install or run from dashboard"; exit 3; }
    cd "$WORKER_DIR"
    for k in "${present[@]}"; do
      note "uploading secret $k ..."
      printf '%s' "$(get_key "$k")" | wrangler secret put "$k" >/dev/null 2>&1 \
        && note "  $k: stored" || { note "  $k: FAILED"; exit 4; }
    done
  fi
fi

# --- live verify: one tiny prompt per lane via the router surrogate ---
note "live lane verification via router surrogate ..."
PASS=0; FAILL=0
for k in "${present[@]}"; do
  lane="$(echo "$k" | tr 'A-Z' 'a-z' | sed 's/_key//')"
  if [ "$DRY" = 1 ]; then
    note "${DRY_RUN_NOTE}would: $ROUTER_CALL POST /v1/chat/completions with {\"model\":\"$lane-pinned\",\"messages\":[{\"role\":\"user\",\"content\":\"ping\"}],\"max_tokens\":5}"
    continue
  fi
  out="$("$ROUTER_CALL" POST /v1/chat/completions \
    --data "{\"model\":\"$lane\",\"messages\":[{\"role\":\"user\",\"content\":\"ping\"}],\"max_tokens\":5}" 2>&1 | head -c 600 || true)"
  if echo "$out" | grep -q '"status": 200\|"object": "chat.completion"'; then
    note "  $lane: 200 OK"; PASS=$((PASS+1))
  else
    note "  $lane: VERIFY ISSUE -> $(echo "$out" | head -c 200)"; FAILL=$((FAILL+1))
  fi
done

note "verify: $PASS ok, $FAILL issues, ${#missing[@]} lanes dark"
if [ "$FAILL" -gt 0 ]; then exit 5; fi
note "done. ${DRY_RUN_NOTE}Re-run after Zackary pastes the next key batch."
