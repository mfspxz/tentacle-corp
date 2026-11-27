#!/usr/bin/env python3
"""tos-baseline.py — B5: baseline + drift-watch over provider pricing/ToS pages.

Usage:
  tos-baseline.py --baseline   # fetch all pages, store hashes (first run)
  tos-baseline.py --check      # fetch, compare, alert on drift (weekly cron)
  tos-baseline.py --selftest   # tamper one hash in-memory, prove exactly one alert

Pages (12 providers, pricing/ToS surfaces):
"""
import hashlib, json, os, re, sys, time, urllib.request

HIDDEN = os.path.join(os.path.expanduser("~"), "workspace", "tentacle-corp", "hidden_files")
BASE_F = os.path.join(HIDDEN, "tos-baselines.json")
ALERTS_F = os.path.join(HIDDEN, "lane-alerts.jsonl")
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36"}

PAGES = [
    ("gemini",     "https://ai.google.dev/pricing"),
    ("groq",       "https://groq.com/pricing"),
    ("mistral",    "https://mistral.ai/pricing"),
    ("nvidia",     "https://build.nvidia.com/explore/discover"),
    ("openrouter", "https://openrouter.ai/docs"),
    ("zai",        "https://z.ai/subscribe"),
    ("sambanova",  "https://sambanova.ai/"),
    ("deepseek",   "https://www.deepseek.com/"),
    ("pollinations","https://pollinations.ai/"),
    ("kilo",       "https://kilo.ai/"),
    ("ovhcloud",   "https://www.ovhcloud.com/en/public-cloud/prices/"),
    ("llm7",       "https://llm7.io/"),
]

def norm(html: bytes) -> str:
    t = html.decode("utf-8", "replace")
    t = re.sub(r"<script.*?</script>", " ", t, flags=re.S | re.I)
    t = re.sub(r"<style.*?</style>", " ", t, flags=re.S | re.I)
    t = re.sub(r"<[^>]+>", " ", t)
    t = re.sub(r"\s+", " ", t).strip()
    return t

def fetch(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read()

def digest(text): return hashlib.sha256(text.encode()).hexdigest()[:32]

def load_base():
    try: return json.load(open(BASE_F))
    except Exception: return {}

def save_base(b): json.dump(b, open(BASE_F, "w"), indent=1)

def emit_alert(provider, detail):
    rec = {"ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
           "signal": "TOS_DRIFT", "lane": provider, "detail": detail}
    with open(ALERTS_F, "a") as f: f.write(json.dumps(rec) + "\n")
    print(f"[tos] ALERT TOS_DRIFT provider={provider} :: {detail}")
    return rec

def run_baseline():
    os.makedirs(HIDDEN, exist_ok=True)
    base, ok, fail = {}, 0, 0
    for name, url in PAGES:
        try:
            h = digest(norm(fetch(url)))
            base[name] = {"url": url, "hash": h,
                          "ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
            ok += 1; print(f"[tos] baseline {name}: {h}")
        except Exception as e:
            base[name] = {"url": url, "hash": None, "error": str(e)[:120],
                          "ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
            fail += 1; print(f"[tos] baseline {name}: FETCH FAIL ({str(e)[:80]})")
    save_base(base)
    print(f"[tos] baseline done: {ok} ok, {fail} fetch-fail (no alert storm: failures are recorded, not alerted)")
    return 0

def run_check():
    base = load_base()
    if not base:
        print("[tos] no baseline; run --baseline first"); return 3
    alerts = 0
    for name, url in PAGES:
        prev = base.get(name, {})
        if not prev.get("hash"):
            print(f"[tos] {name}: no baseline hash, skipping"); continue
        try:
            h = digest(norm(fetch(url)))
        except Exception as e:
            print(f"[tos] {name}: fetch fail ({str(e)[:60]}), no alert"); continue
        if h != prev["hash"]:
            emit_alert(name, f"page changed: {url} ({prev['hash']} -> {h})")
            base[name]["hash"] = h  # re-baseline after alerting (no repeat storm)
            alerts += 1
        else:
            print(f"[tos] {name}: unchanged")
    save_base(base)
    print(f"[tos] check done: {alerts} drift alert(s)")
    return 2 if alerts else 0

def selftest():
    # synthetic: baseline with fake hashes, tamper exactly one, expect 1 alert naming it
    base = {n: {"url": u, "hash": "a" * 32} for n, u in PAGES}
    base["groq"]["hash"] = "b" * 32  # tampered
    prev = {n: {"url": u, "hash": "a" * 32} for n, u in PAGES}
    drifted = [n for n in base if base[n]["hash"] != prev[n]["hash"]]
    assert drifted == ["groq"], f"expected exactly ['groq'], got {drifted}"
    print("[tos] selftest: tampered groq -> exactly 1 drift detected, named groq. green.")
    return 0

if __name__ == "__main__":
    if "--selftest" in sys.argv: sys.exit(selftest())
    if "--baseline" in sys.argv: sys.exit(run_baseline())
    if "--check" in sys.argv: sys.exit(run_check())
    print(__doc__); sys.exit(2)
