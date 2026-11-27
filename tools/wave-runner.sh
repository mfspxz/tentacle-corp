#!/usr/bin/env bash
# wave-runner.sh — E1 skeleton: one deterministic build wave.
# Steps 1,2,4,5,6 are live. Step 3 (AI dispatch) stages the prompt and logs
# "dispatch: manual" until Tier 3 is green and boring.
set -euo pipefail
DAG="$HOME/workspace/graph-recalibration/tentacle-build-order.dag.json"
JOURNAL="$HOME/workspace/free-stack/hour-log-$(date -u +%F).md"
TS="$(date -u +%FT%TZ)"

note() { echo "[wave-runner] $*"; }

# 1. next todo (deps met)
NEXT="$(python3 - "$DAG" <<'EOF'
import json, sys
d = json.load(open(sys.argv[1]))
nodes = {n["id"]: n for n in d["nodes"]}
done = {i for i, n in nodes.items() if n.get("status") == "done"}
for n in d["nodes"]:
    if n.get("status") == "todo" and all(x in done for x in n.get("dependencies", [])):
        print(n["id"]); break
EOF
)"
[ -n "$NEXT" ] || { note "no actionable todo (deps unmet or all done)"; exit 0; }

# 2. journal wave-start
{
  echo ""; echo "## wave $TS — $NEXT"
  echo "- start: $TS"
} >> "$JOURNAL"

# 3. dispatch (staged until Tier 4 green)
NAME="$(python3 -c "import json;print([n for n in json.load(open('$DAG'))['nodes'] if n['id']=='$NEXT'][0].get('name',''))")"
PROMPT_FILE="$HOME/workspace/tentacle-corp/city-os/waves/wave-$TS-$NEXT.prompt.md"
mkdir -p "$HOME/workspace/tentacle-corp/city-os/waves"
cat > "$PROMPT_FILE" <<EOF
# Wave dispatch — $NEXT: $NAME ($TS)
Build this DAG item per its done-definition in tentacle-build-order.dag.json.
Audit with ~/workspace/free-stack/audit-kit/CHECKLIST.md when done.
Log the wave to the journal. $0/no-card. Voice pass on public content.
EOF
note "dispatch staged: $PROMPT_FILE (manual until Tier 3 boring)"

# 4. mechanical audit-kit pre-check on the waves dir (proves the harness runs)
"$HOME/workspace/free-stack/audit-kit/run-kit.sh" "$HOME/workspace/tentacle-corp/city-os" >/dev/null 2>&1 \
  && note "run-kit.sh: clean" || note "run-kit.sh: issues (see output)"

# 5. journal wave-end
{
  echo "- end: $(date -u +%FT%TZ)"
  echo "- dispatch: manual (staged prompt)"
  echo "- audit: run-kit.sh mechanical only"
} >> "$JOURNAL"

# 6. DAG untouched (waves never mark done by themselves)
note "wave complete for $NEXT — DAG status unchanged (a wave never self-marks done)"
