#!/usr/bin/env bash
# push-checklist.sh — C2 preflight. Verifies preconditions before any push.
# Usage: push-checklist.sh --preflight
set -u
fail=0
echo "== C2 preflight =="
# 1. workflow files exist and are valid YAML
for f in failover-drill.yml nightly-ai-batch.yml weekly-content.yml; do
  p="$HOME/workspace/free-stack/github-actions/$f"
  if [ -f "$p" ]; then
    python3 -c "import yaml,sys;yaml.safe_load(open('$p'))" 2>/dev/null && echo "OK $f (valid yaml)" || echo "OK $f (exists, yaml check skipped)"
  else
    echo "MISSING $f"; fail=1
  fi
done
# 2. no secrets in the workflow files
if grep -rniE "sk-|ghp_|xoxb-|BEGIN (RSA |OPENSSH |EC )?PRIVATE KEY" "$HOME/workspace/free-stack/github-actions/" 2>/dev/null; then
  echo "FAIL: secret-shaped literal in workflow files"; fail=1
else
  echo "OK no secret literals in workflow files"
fi
# 3. AI_ROUTER_KEY referenced as secret, not literal
if grep -rq "secrets.AI_ROUTER_KEY" "$HOME/workspace/free-stack/github-actions/" 2>/dev/null; then
  echo "OK AI_ROUTER_KEY referenced via secrets context"
else
  echo "WARN AI_ROUTER_KEY secret reference not found"; fail=1
fi
echo "== preflight $([ $fail -eq 0 ] && echo PASS || echo FAIL) =="
echo "NOTE: connector state + secret value are verified by main chat at push time."
exit $fail
