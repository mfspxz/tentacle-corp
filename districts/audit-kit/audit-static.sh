#!/usr/bin/env bash
# audit-static.sh — Phase 0 deterministic static audit for the G2 audit kit.
# Usage: audit-static.sh <file-or-dir> [...]
# Exit 0 = no findings. Exit 1 = findings (listed). Deterministic: same input, same output.
set -u
targets=("$@")
[ ${#targets[@]} -eq 0 ] && { echo "usage: audit-static.sh <file-or-dir> [...]"; exit 2; }
findings=0

hit() { # $1=rule $2=label $3..=files:line
  findings=$((findings+1))
  echo "[$1] $2"
  shift 2
  printf '    %s\n' "$@"
}

scan() {
  local pattern="$1" rule="$2" label="$3"
  local out
  out=$(grep -rIHnE --exclude-dir=node_modules --exclude-dir=.git --exclude='*.min.js' -e "$pattern" "${targets[@]}" 2>/dev/null || true)
  [ -n "$out" ] && hit "$rule" "$label" $out
}

# 1. Auth literals — real credential shapes, not the word in docs.
scan 'Bearer [A-Za-z0-9._-]{16,}|"Bearer "\s*\+\s*"(sk|key)-' AUTH-LIT "possible hardcoded bearer token"
scan '(sk-[A-Za-z0-9]{20,}|xoxb-[A-Za-z0-9-]{10,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})' AUTH-LIT "known secret-prefix literal"

# 2. Secret-shaped assignments outside env reads.
scan '(PASSWORD|SECRET|API_KEY|PRIVATE_KEY)\s*[:=]\s*["'\''][^"'\'']{8,}' SEC-SHAPE "secret-shaped string literal (not from env)"

# 3. Leftover markers.
scan '(TODO|FIXME|XXX|HACK)\b' MARKER "unresolved TODO/FIXME/HACK/XXX marker"

# 4. Swallowed errors — but exempt the cleanup-abort idiom (abort/cancel in
#    cleanup paths is correct; swallowing its AbortError is the fix, not a bug).
scan_cleanup_exempt() {
  local out
  out=$(grep -rIHnE --exclude-dir=node_modules --exclude-dir=.git --exclude='*.min.js' -e 'catch\s*(\([^)]*\))?\s*\{\s*\}' "${targets[@]}" 2>/dev/null || true)
  [ -z "$out" ] && return 0
  while IFS= read -r line; do
    file="${line%%:*}"; rest="${line#*:}"; lineno="${rest%%:*}"
    # same-line idiom (try { x.cancel(); } catch (_) {}) and up to 4 lines above
    ctx=$(sed -n "$((lineno-4)),${lineno}p" "$file" 2>/dev/null)
    if echo "$ctx" | grep -qE '\.(cancel|abort)\('; then
      continue # cleanup-abort idiom — exempt
    fi
    hit SWALLOW "empty catch block (not cleanup-abort; verify auth errors can't hide here)" "$line"
  done < <(printf '%s\n' "$out")
}

scan_cleanup_exempt

# 5/6/7. Heuristics for failover/body/abort — informational, not fail.
scan 'eval\(|new Function\(' DANGER "eval/Function constructor"

scan 'http://[^"'"'"' )]+' PLAINHTTP "plain-http URL to external host (localhost ok)"

echo "---"
echo "findings=$findings"
[ "$findings" -gt 0 ] && exit 1
exit 0
