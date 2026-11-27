# C1 — n8n AI-ops workflows live
v1 · 2026-10-06 · workstream CITY-1 · DAG item: C1 · status: in_play

## The rule (from DAG, non-negotiable)
Activate ONE workflow at a time, in this order, each running SOLO for 48h
before the next activates:
1. `heartbeat-healthcheck`
2. `nightly-digest`
3. `tos-watcher`
4. `content-pipeline`

Header Auth is attached BEFORE anything goes live (security review).

## Tooling
`activate-sequential.sh` — the sequencer:
- checks the previous workflow has 48h of clean execution logs,
- imports the next workflow from `~/workspace/free-stack/n8n/` (already
  INACTIVE by B3's convention),
- attaches Header Auth, activates, stamps `activation-log.jsonl`.
- refuses to skip ahead. The 48h rule is code, not a suggestion.

`activation-log.jsonl` — append-only record: workflow, activated_at,
solo_until, verified_by.

## Status
Sequencer scaffolded. Blocked on B3 (server stack + n8n container up) and B4
(alert path that reaches Zackary). Nothing activates before the alert path
is proven — an active workflow with no alert path is a silent failure factory.

## Done-definition (from DAG)
All 4 active for 7 days with clean execution logs; nightly-digest judged
useful by Zackary; zero unauthenticated webhook hits in the n8n access log.
