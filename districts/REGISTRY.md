# TENTACLE-CORP DISTRICT REGISTRY
v1 · 2026-10-06 · workstream CITY-1

Every district maps to a BUILD-ORDER DAG item. Status here mirrors the DAG;
the DAG JSON is canonical (`~/workspace/graph-recalibration/tentacle-build-order.dag.json`).

| district | DAG item | status | what lives here | live? |
|---|---|---|---|---|
| `districts/audit-kit/` | G2 | in_play | checklist, 7-prompt pack, `audit-static.sh`, report template, router audit 2026-10-06 | scripts run local |
| `districts/dogfood-harness/` | G3 | in_play | `dogfood-run.sh`, `reliability-report.mjs`, schedule + rules | blocked: ROUTER_KEY |
| `districts/key-intake/` | B1 | in_play | `key-intake.sh`, vault→secret→verify runbook | blocked: Zackary's keys |
| `districts/light-up/` | B3 | in_play | `light-up.sh` (idempotent, --slim/--verify/--dry-run) | scaffold |
| `districts/status/` | B4 | **LIVE** | `tentacle-status` worker + secret-gated page template (DRAFT copy) + `health-check.sh` | **LIVE** https://tentacle-status.cutecity.workers.dev (401 unauth / 200 authed, verified) |
| `districts/tos-watcher/` | B5 | in_play | `watch.mjs`, 12 watched URLs, `baselines.json` (12/12 live), `scans/` | baseline live; self-test green |
| `districts/n8n-ops/` | C1 | in_play | `activate-sequential.sh` (48h rule in code), runbook | blocked: B3+B4 |
| `districts/github-actions-ops/` | C2 | in_play | `push-checklist.sh`, runbook (workflows live in free-stack/) | blocked: connector+secret |
| `districts/ops-graph/` | C3 | in_play | `schema.sql`, `bootstrap.py`, `ops-graph.db` (37 nodes, 23 edges) | local DB live |

## Standing rules inherited by every district
1. $0 / no card / no incorporation. 2. Privacy: secret-gated, fail-closed,
   no public routes. 3. No public copy without Zackary's voice pass —
   every user-facing file is marked DRAFT. 4. Audit before done (G2 kit).
5. Ledger-backed: every decision in ~/ledger.

## Deploys (this wave)
- `tentacle-status` worker — LIVE 2026-10-07 ~04:09 UTC. Secret-gated
  (?key= and Bearer, both verified; wrong/missing → 401). STATUS_KEY in
  `districts/status/.env-status` (600). Note: raw API upload does NOT attach
  workers.dev routing (error 1042) — fixed via
  `POST /workers/services/tentacle-status/environments/production/subdomain`
  `{"enabled": true}` (ledger seq 76 documented the wrangler-only workaround;
  this is the API-native fix).
