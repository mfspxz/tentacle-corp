# C2 — GitHub Actions live
v1 · 2026-10-06 · workstream CITY-1 · DAG item: C2 · status: in_play

## Workflows (sources of truth live in `~/workspace/free-stack/github-actions/`)
| file | schedule | purpose |
|---|---|---|
| `failover-drill.yml` | scheduled | live failover drill vs the edge router |
| `nightly-ai-batch.yml` | nightly | research batch through the router |
| `weekly-content.yml` | weekly | content drafts (voice pass before anything publishes) |

## Preconditions (all must be true before push)
1. **Connector**: the GitHub connector was DISCONNECTED as of 2026-10-05.
   Reconnect or use a PAT. `push-checklist.sh --preflight` verifies.
2. **Secret**: `AI_ROUTER_KEY` set on the ops repo (Secure Vault handoff —
   main chat's lane; never in chat, never in the yml).
3. **Manual drill**: run `failover-drill.yml` manually via workflow_dispatch;
   schedules enable ONLY after the manual run passes.

## Done-definition (from DAG)
All three run on schedule for one full cycle (nightly x 7, weekly x 1,
drill x 1) with green runs and artifacts committed where expected.

## Status
Runbook + preflight scaffolded. Blocked on: GitHub connector/PAT (Zackary),
AI_ROUTER_KEY secret (main chat), B2 router live. Nothing pushed yet.
