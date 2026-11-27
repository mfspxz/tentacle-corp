#!/usr/bin/env bash
# voice-pass-gate.sh — D2: the mandatory voice pass. NOTHING auto-publishes.
# Lifecycle: DRAFT -> (Zackary approves) -> QUEUED -> (Buffer/Brevo send) -> SENT
# Usage:
#   voice-pass-gate.sh --list                    # show queue with statuses
#   voice-pass-gate.sh --approve post-01        # Zackary's voice pass on one item
#   voice-pass-gate.sh --approve-all             # approve the whole staging queue
#   voice-pass-gate.sh --queue                   # list QUEUED items ready for Buffer/Brevo
# Approval = Zackary's action. This script never publishes.
set -euo pipefail
STAGE="$HOME/workspace/tentacle-corp/content/staging"
Q="$STAGE/queue"

set_status() { # $1=file $2=newstatus
  python3 - "$1" "$2" <<'EOF'
import sys, re
p, ns = sys.argv[1], sys.argv[2]
s = open(p).read()
s = re.sub(r"status: [^\n]+", f"status: {ns}", s, count=1)
open(p, "w").write(s)
EOF
}
get_status() { grep -m1 "^status:" "$1" | cut -d: -f2- | xargs; }

case "${1:?usage}" in
  --list)
    for f in "$Q"/post-*.md "$STAGE"/email-*.md; do
      [ -f "$f" ] || continue
      printf "%-14s %s\n" "$(get_status "$f")" "$(basename "$f")"
    done;;
  --approve)
    f="$Q/${2}.md"; [ -f "$f" ] || f="$STAGE/${2}.md"
    [ -f "$f" ] || { echo "not found: $2" >&2; exit 2; }
    set_status "$f" "VOICE-PASSED (approved by Zackary $(date -u +%F))"
    echo "approved: $(basename "$f")";;
  --approve-all)
    for f in "$Q"/post-*.md "$STAGE"/email-*.md; do
      [ -f "$f" ] || continue
      set_status "$f" "VOICE-PASSED (approved by Zackary $(date -u +%F))"
    done
    echo "all staging items voice-passed";;
  --queue)
    echo "QUEUED for Buffer/Brevo (voice-passed, send is a separate explicit step):"
    for f in "$Q"/post-*.md "$STAGE"/email-*.md; do
      [ -f "$f" ] || continue
      st="$(get_status "$f")"
      case "$st" in VOICE-PASSED*) echo "  $(basename "$f")";; esac
    done;;
  *) echo "unknown: $1" >&2; exit 2;;
esac
