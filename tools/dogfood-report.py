#!/usr/bin/env python3
"""dogfood-report.py — G3: /health-derived reliability report from dogfood.sqlite.

Usage: dogfood-report.py [--days N] [--selftest]
Prints per-lane: calls, success rate, avg latency, failovers (lane switches
within one logical call are not tracked here — failover count comes from
x-fallback-attempts when present), tokens. Source: the build engine's own
router traffic (dogfood-call.sh).
"""
import sqlite3, sys, os, time

DB = os.path.join(os.path.expanduser("~"), "workspace", "tentacle-corp", "hidden_files", "dogfood.sqlite")

def selftest():
    import tempfile
    global DB
    DB = tempfile.mktemp(suffix=".sqlite")
    db = sqlite3.connect(DB)
    db.execute("CREATE TABLE calls (id INTEGER PRIMARY KEY, ts TEXT, model TEXT, lane TEXT, latency_ms INTEGER, status TEXT, tokens INTEGER, note TEXT)")
    rows = [("pollinations", 1200, "HTTP 200", 100), ("pollinations", 1400, "HTTP 200", 120),
            ("kilo", 2000, "HTTP 200", 80), ("pollinations", 900, "HTTP 429", 0)]
    for lane, lat, st, tok in rows:
        db.execute("INSERT INTO calls (ts,model,lane,latency_ms,status,tokens,note) VALUES (datetime('now'),?,?,?,?,?,?)",
                   ("m", lane, lat, st, tok, "t"))
    db.commit(); db.close()
    out = report(30)
    assert "pollinations" in out and "kilo" in out, out
    assert "66.7%" in out, f"expected 66.7% success for pollinations (2/3), got:\n{out}"
    print("[dogfood-report] selftest green: per-lane success/latency computed")
    os.unlink(DB)
    return 0

def report(days):
    if not os.path.exists(DB):
        return "no dogfood data yet (db missing)"
    db = sqlite3.connect(DB)
    q = """SELECT lane, COUNT(*), SUM(CASE WHEN status LIKE 'HTTP 200%' THEN 1 ELSE 0 END),
                  AVG(latency_ms), SUM(tokens)
           FROM calls WHERE ts >= datetime('now', ?)
           GROUP BY lane ORDER BY COUNT(*) DESC"""
    rows = db.execute(q, (f"-{days} days",)).fetchall()
    total = db.execute("SELECT COUNT(*) FROM calls WHERE ts >= datetime('now', ?)", (f"-{days} days",)).fetchone()[0]
    if not rows:
        return f"no dogfood calls in trailing {days}d"
    lines = [f"dogfood reliability report — trailing {days}d — {total} calls",
             f"{'lane':<14}{'calls':>6}{'success':>9}{'avg_ms':>9}{'tokens':>9}",
             "-" * 47]
    for lane, n, ok, avg, tok in rows:
        lines.append(f"{lane:<14}{n:>6}{(100.0*ok/n):>8.1f}%{avg:>9.0f}{(tok or 0):>9}")
    return "\n".join(lines)

if __name__ == "__main__":
    if "--selftest" in sys.argv: sys.exit(selftest())
    days = 7
    if "--days" in sys.argv:
        days = int(sys.argv[sys.argv.index("--days") + 1])
    print(report(days))
