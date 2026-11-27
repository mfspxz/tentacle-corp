# G3 — Dogfood harness for the router
v1 · 2026-10-06 · workstream CITY-1 · DAG item: G3 · status: in_play

The build engine's own AI calls route through the edge router for
non-sensitive tasks. This district is the harness: config, runner, and the
reliability report template.

## Rules (standing)
- Non-sensitive tasks ONLY (no fragments that assemble the whole picture;
  privacy directive rule 2).
- Auth via `~/workspace/skills/ai-router/bin/router-call.py` (vault surrogate
  `custom.ai-router`) — raw ROUTER_KEY is never handled.
- Sensitive work NEVER goes through any lane, keyed or keyless (fail-closed).

## Harness
`dogfood-run.sh` — sends a fixed canary prompt through the router once,
records: lane that served, latency, HTTP status, failover count, timestamp.
Appends one JSON line to `dogfood-log.jsonl`.

`reliability-report.mjs` — reads the log, prints per-lane success rate,
failover count, avg latency over the last 7 days (the done-definition window).

## Schedule
Cron suggestion (inactive until B2's ROUTER_KEY lands — router 503s without it):
`*/30 * * * * ~/workspace/tentacle-corp/districts/dogfood-harness/dogfood-run.sh`
30-min cadence = 336 observations/week, enough for the 7-day report.

## Done-definition (from DAG)
7 consecutive days of build-engine AI traffic through the router with a
/health-derived reliability report. Not yet: blocked on ROUTER_KEY (B1/B2).
