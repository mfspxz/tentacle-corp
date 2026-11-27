#!/usr/bin/env bash
# dogfood-call.sh — G3: route a build-engine AI call through the ai-router and log it.
# Usage: dogfood-call.sh --model MODEL --note "what this was for" --prompt "text..."
#        dogfood-call.sh --model MODEL --note "..." --prompt-file f.txt
# Logs to hidden_files/dogfood.sqlite: ts, model, lane (x-lane response header),
# latency_ms, status, tokens, note. Prints the completion content to stdout.
# Auth: vault custom.ai-router surrogate (raw ROUTER_KEY never handled).
set -euo pipefail
MODEL=""; NOTE=""; PROMPT=""; PFILE=""
while [ $# -gt 0 ]; do case "$1" in
  --model) MODEL="$2"; shift 2;;
  --note) NOTE="$2"; shift 2;;
  --prompt) PROMPT="$2"; shift 2;;
  --prompt-file) PFILE="$2"; shift 2;;
  *) echo "unknown: $1" >&2; exit 2;;
esac; done
[ -n "$MODEL" ] || { echo "need --model" >&2; exit 2; }
[ -n "$PFILE" ] && PROMPT="$(cat "$PFILE")"
[ -n "$PROMPT" ] || { echo "need --prompt or --prompt-file" >&2; exit 2; }

DB="$HOME/workspace/tentacle-corp/hidden_files/dogfood.sqlite"
export DG_MODEL="$MODEL" DG_PROMPT="$PROMPT" DG_NOTE="$NOTE" DG_DB="$DB"

python3 - <<'PYEOF'
import json, os, sqlite3, sys, time, urllib.request
sys.path.insert(0, "/opt/hatch/skills/skill-creator/bin")
from dynamic_credentials import add_surrogate_to_request

HOSTS = ["ai-router.cutecity.workers.dev"]
body = json.dumps({"model": os.environ["DG_MODEL"],
                   "messages": [{"role": "user", "content": os.environ["DG_PROMPT"]}],
                   "max_tokens": 400}).encode()
req = urllib.request.Request("https://ai-router.cutecity.workers.dev/v1/chat/completions",
                             data=body, method="POST",
                             headers={"Content-Type": "application/json",
                                      "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) Chrome/126.0"})
add_surrogate_to_request(req, "custom.ai-router", allowed_hosts=HOSTS)
t0 = time.time()
try:
    with urllib.request.urlopen(req, timeout=120) as r:
        status, lane, raw = r.status, r.headers.get("x-lane", "unknown"), r.read()
except Exception as e:
    status, lane, raw = 0, "error", b""
    print(f"[dogfood] request failed: {e}", file=sys.stderr)
lat = int((time.time() - t0) * 1000)
content, tokens = "", 0
if raw:
    try:
        d = json.loads(raw)
        content = d["choices"][0]["message"].get("content") or ""
        tokens = (d.get("usage") or {}).get("total_tokens") or 0
    except Exception:
        pass
db = sqlite3.connect(os.environ["DG_DB"])
db.execute("""CREATE TABLE IF NOT EXISTS calls
  (id INTEGER PRIMARY KEY, ts TEXT, model TEXT, lane TEXT, latency_ms INTEGER,
   status TEXT, tokens INTEGER, note TEXT)""")
db.execute("INSERT INTO calls (ts,model,lane,latency_ms,status,tokens,note) VALUES (?,?,?,?,?,?,?)",
    (time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), os.environ["DG_MODEL"],
     lane, lat, f"HTTP {status}", tokens, os.environ["DG_NOTE"]))
db.commit(); db.close()
print(f"[dogfood] logged: lane={lane} latency={lat}ms status=HTTP {status} tokens={tokens}", file=sys.stderr)
print(content)
PYEOF
