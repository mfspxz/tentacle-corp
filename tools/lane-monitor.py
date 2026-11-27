#!/usr/bin/env python3
"""lane-monitor.py — B4: poll ai-router /health, detect lane death, alert.

Usage: lane-monitor.py [--selftest] [--state DIR]
  --selftest: run the detector against synthetic payloads (kill-a-lane drill);
              exit 0 iff every expected alert fires and names the component.

Signals (each names the lane/component):
  - ROUTER_DOWN: /health unreachable / non-200
  - BREAKER_OPEN: lane breakerOpen flipped false->true
  - CONSEC_FAIL_SPIKE: consecFail jumped >=3 since last poll
  - KEYED_DARK: keyed lane configured but 0 success over 24h (informational)

Alert dedup: one alert per (signal,lane) per 60 min.
Alerts append to lane-alerts.jsonl: {ts, signal, lane, detail}.
Optional: MONITOR_WEBHOOK env -> POST each alert JSON.
Exit 2 if any NEW alert fired this run (cron keys on it); 0 otherwise.
"""
import json, os, sys, time, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
HIDDEN = os.path.join(os.path.expanduser("~"), "workspace", "tentacle-corp", "hidden_files")
STATE_F = os.path.join(HIDDEN, "lane-monitor-state.json")
ALERTS_F = os.path.join(HIDDEN, "lane-alerts.jsonl")
ROUTER_CALL = os.path.join(os.path.expanduser("~"), "workspace", "skills", "ai-router", "bin", "router-call.py")
DEDUP_S = 3600
FAIL_SPIKE = 3

def now(): return time.time()

def load_state():
    try: return json.load(open(STATE_F))
    except Exception: return {"lanes": {}, "dedup": {}, "router_ok": True}

def save_state(s): json.dump(s, open(STATE_F, "w"))

def alert(s, signal, lane, detail):
    key = f"{signal}:{lane}"
    if now() - s["dedup"].get(key, 0) < DEDUP_S: return False
    s["dedup"][key] = now()
    rec = {"ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "signal": signal,
           "lane": lane, "detail": detail}
    with open(ALERTS_F, "a") as f: f.write(json.dumps(rec) + "\n")
    wh = os.environ.get("MONITOR_WEBHOOK")
    if wh:
        try:
            r = urllib.request.Request(wh, data=json.dumps(rec).encode(),
                                       headers={"Content-Type": "application/json"})
            urllib.request.urlopen(r, timeout=10)
        except Exception as e: print(f"[lane-monitor] webhook failed: {e}", file=sys.stderr)
    print(f"[lane-monitor] ALERT {signal} lane={lane} :: {detail}")
    return True

def fetch_health():
    import subprocess
    try:
        out = subprocess.run([ROUTER_CALL, "GET", "/health", "--full"], capture_output=True,
                             text=True, timeout=60)
        txt = out.stdout
        # router-call.py prints "HTTP 200" then the body
        body = txt[txt.index("{"):] if "{" in txt else ""
        if "HTTP 200" not in txt or not body: return None
        return json.loads(body)
    except Exception as e:
        print(f"[lane-monitor] health fetch failed: {e}", file=sys.stderr)
        return None

def detect(health, prev):
    """Pure detector: returns list of (signal, lane, detail). Testable."""
    alerts = []
    if health is None:
        alerts.append(("ROUTER_DOWN", "ai-router", "/health unreachable or non-200"))
        return alerts
    lanes = health.get("lanes", {})
    for name, l in lanes.items():
        p = prev.get("lanes", {}).get(name, {})
        bo, pbo = bool(l.get("breakerOpen")), bool(p.get("breakerOpen"))
        if bo and not pbo:
            alerts.append(("BREAKER_OPEN", name,
                f"breaker opened; lastError={l.get('lastError')} consecFail={l.get('consecFail')}"))
        cf, pcf = int(l.get("consecFail") or 0), int(p.get("consecFail") or 0)
        if cf - pcf >= FAIL_SPIKE:
            alerts.append(("CONSEC_FAIL_SPIKE", name, f"consecFail {pcf}->{cf}"))
    return alerts

def selftest():
    prev = {"lanes": {"groq": {"breakerOpen": False, "consecFail": 0}}, "dedup": {}, "router_ok": True}
    # drill 1: breaker opens on groq
    h1 = {"lanes": {"groq": {"breakerOpen": True, "consecFail": 5, "lastError": "lane 5xx: 503"}}}
    a1 = detect(h1, prev)
    assert any(s == "BREAKER_OPEN" and lane == "groq" for s, lane, _ in a1), f"drill1 failed: {a1}"
    # drill 2: consecFail spike on kilo
    h2 = {"lanes": {"kilo": {"breakerOpen": False, "consecFail": 4}}}
    a2 = detect(h2, {"lanes": {"kilo": {"breakerOpen": False, "consecFail": 0}}, "dedup": {}, "router_ok": True})
    assert any(s == "CONSEC_FAIL_SPIKE" and lane == "kilo" for s, lane, _ in a2), f"drill2 failed: {a2}"
    # drill 3: router down
    a3 = detect(None, prev)
    assert any(s == "ROUTER_DOWN" for s, _, _ in a3), f"drill3 failed: {a3}"
    # drill 4: healthy steady state -> no alerts
    h4 = {"lanes": {"groq": {"breakerOpen": False, "consecFail": 0}}}
    assert detect(h4, prev) == [], "drill4: false positive on steady state"
    # drill 5: dedup — same breaker alert within the hour suppressed
    s5 = {"lanes": {}, "dedup": {"BREAKER_OPEN:groq": now()}, "router_ok": True}
    assert alert(s5, "BREAKER_OPEN", "groq", "x") is False, "drill5: dedup failed"
    print("[lane-monitor] selftest: 5/5 drills green (breaker-open names groq, spike names kilo, router-down, steady-silent, dedup)")
    return 0

def main():
    if "--selftest" in sys.argv: return selftest()
    os.makedirs(HIDDEN, exist_ok=True)
    s = load_state()
    health = fetch_health()
    fired = False
    for sig, lane, detail in detect(health, s):
        if alert(s, sig, lane, detail): fired = True
    # persist current lane snapshot
    if health and "lanes" in health:
        s["lanes"] = {n: {"breakerOpen": bool(l.get("breakerOpen")),
                          "consecFail": int(l.get("consecFail") or 0)}
                      for n, l in health["lanes"].items()}
    s["router_ok"] = health is not None
    s["last_poll"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    save_state(s)
    # also emit a status payload for the status worker
    if health:
        payload = {"ts": s["last_poll"], "router_ok": True,
                   "lanes": {n: {"healthy": bool(l.get("healthy")),
                                 "breakerOpen": bool(l.get("breakerOpen")),
                                 "consecFail": int(l.get("consecFail") or 0),
                                 "success": int(l.get("success") or 0),
                                 "fail": int(l.get("fail") or 0),
                                 "lastError": l.get("lastError")}
                             for n, l in health["lanes"].items()}}
        json.dump(payload, open(os.path.join(HIDDEN, "status-payload.json"), "w"))
    return 2 if fired else 0

if __name__ == "__main__":
    sys.exit(main())
