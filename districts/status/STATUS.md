# B4 — Monitoring + alerting live
v1 · 2026-10-06 · workstream CITY-1 · DAG item: B4 · status: in_play

## Components
- **`tentacle-status` worker** (`worker.js`, `wrangler.toml`) — PRIVATE status
  surface, secret-gated on every route (fail-closed 401). Interim gate per the
  privacy directive: `?key=` query or `Authorization: Bearer <STATUS_KEY>`.
- **`page/index.html`** — the status page template. Asphalt + mono per the
  brief. ALL COPY MARKED DRAFT — needs Zackary's voice pass before any public
  rendering (D3). Until then this page is private-only.
- **`health-check.sh`** — external heartbeat probe: hits the worker's
  `/api/status`, asserts 200 + fresh timestamps, exits non-zero on failure.
  Wire it into cron-job.org (no-card) as the external heartbeat; alert path =
  n8n `heartbeat-healthcheck` workflow (C1) → alert channel that reaches Zackary.

## Done-definition (from DAG)
Kill a lane → alert fires within 5 minutes and names the dead component.
Status page renders (private until D3's voice pass + public launch decision).
One full week with zero silent failures (deliberately break something mid-week).

## v1 scope (honest)
The worker serves DECLARED inventory (config in worker.js) + self-health, not
live probes of other workers — live probes need their secrets and that's v2
(after B1). The page never learns backend URLs pre-unlock (ODIN rule).

## Alert drill (when B4 goes live)
1. Kill a keyless lane (stop the dogfood harness lane, or break a test route).
2. External heartbeat fires within 5 min.
3. Alert names the dead component.
4. Record the drill in `drills/` with timestamps.
