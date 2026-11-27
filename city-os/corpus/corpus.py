#!/usr/bin/env python3
"""corpus.py — E5: the city's private intelligence DB (SQLite).

Topics are persistent (free-tier landscape, his markets, CuteCity intel).
Observations are trinary-labeled: PROVEN / DISPROVEN / UNKNOWN (never binary).

Usage:
  corpus.py init
  corpus.py observe --topic free-tier --claim "..." --status PROVEN --source url --note "..."
  corpus.py timeline --topic free-tier [--days 30]
  corpus.py diff --topic free-tier   # what changed since yesterday
  corpus.py --selftest
"""
import sqlite3, sys, os, time, argparse

DB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "corpus.db")

SCHEMA = """
CREATE TABLE IF NOT EXISTS topics (name TEXT PRIMARY KEY, created TEXT, notes TEXT);
CREATE TABLE IF NOT EXISTS observations (
  id INTEGER PRIMARY KEY, ts TEXT, topic TEXT, claim TEXT,
  status TEXT CHECK(status IN ('PROVEN','DISPROVEN','UNKNOWN')),
  source TEXT, note TEXT);
CREATE INDEX IF NOT EXISTS idx_obs_topic_ts ON observations(topic, ts);
"""

def db():
    c = sqlite3.connect(DB); c.executescript(SCHEMA); return c

def selftest():
    global DB
    import tempfile; DB = tempfile.mktemp(suffix=".db")
    c = db()
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    c.execute("INSERT INTO topics VALUES (?,?,?)", ("t", now, ""))
    c.execute("INSERT INTO observations (ts,topic,claim,status,source,note) VALUES (?,?,?,?,?,?)",
              (now, "t", "free tier died", "PROVEN", "https://example.com", "n1"))
    c.execute("INSERT INTO observations (ts,topic,claim,status,source,note) VALUES (?,?,?,?,?,?)",
              (now, "t", "maybe back", "UNKNOWN", "", "n2"))
    c.commit()
    rows = c.execute("SELECT claim,status FROM observations WHERE topic='t' ORDER BY id").fetchall()
    assert rows == [("free tier died", "PROVEN"), ("maybe back", "UNKNOWN")], rows
    tl = timeline("t", 30)
    assert "PROVEN" in tl and "UNKNOWN" in tl, tl
    print("[corpus] selftest green: trinary observations stored + timeline renders")
    os.unlink(DB); return 0

def timeline(topic, days):
    c = db()
    rows = c.execute(
        "SELECT ts,claim,status,source FROM observations WHERE topic=? AND ts >= strftime('%Y-%m-%dT%H:%M:%SZ','now', ?) ORDER BY ts",
        (topic, f"-{days} days")).fetchall()
    if not rows: return f"no observations on '{topic}' in trailing {days}d"
    return "\n".join(f"[{st:8}] {ts} {claim} ({src or 'no source'})" for ts, claim, st, src in rows)

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--selftest", action="store_true")
    ap.add_argument("cmd", nargs="?", choices=["init", "observe", "timeline", "diff"])
    ap.add_argument("--topic"); ap.add_argument("--claim"); ap.add_argument("--status",
        choices=["PROVEN", "DISPROVEN", "UNKNOWN"]); ap.add_argument("--source", default="")
    ap.add_argument("--note", default=""); ap.add_argument("--days", type=int, default=30)
    a = ap.parse_args()
    if a.selftest: return selftest()
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    c = db()
    if a.cmd == "init":
        for t, notes in [("free-tier", "free AI/hosting/automation tier landscape"),
                         ("pedicab-market", "Vancouver pedicab + local ad market"),
                         ("cutecity-intel", "CuteCity districts, launches, press")]:
            c.execute("INSERT OR IGNORE INTO topics VALUES (?,?,?)", (t, now, notes))
        c.commit(); print("[corpus] 3 topics seeded"); return 0
    if a.cmd == "observe":
        assert a.topic and a.claim and a.status, "need --topic --claim --status"
        c.execute("INSERT INTO observations (ts,topic,claim,status,source,note) VALUES (?,?,?,?,?,?)",
                  (now, a.topic, a.claim, a.status, a.source, a.note))
        c.commit(); print(f"[corpus] observed [{a.status}] {a.claim[:60]}"); return 0
    if a.cmd == "timeline":
        print(timeline(a.topic, a.days)); return 0
    if a.cmd == "diff":
        c2 = db()
        rows = c2.execute(
            "SELECT ts,claim,status FROM observations WHERE topic=? AND ts >= strftime('%Y-%m-%dT%H:%M:%SZ','now','-1 day') ORDER BY ts",
            (a.topic,)).fetchall()
        print("\n".join(f"[{st:8}] {ts} {cl}" for ts, cl, st in rows) or "no change in 24h")
        return 0
    ap.print_help(); return 2

if __name__ == "__main__":
    sys.exit(main())
