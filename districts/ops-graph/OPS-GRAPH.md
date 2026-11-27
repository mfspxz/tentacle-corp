# ops-graph — the operational temporal property graph
v1 · 2026-10-06 · workstream CITY-1 · C3-adjacent · DAG item: C3 · status: in_play

Implements `~/workspace/tentacle-corp/graph-schema.md` (ONE temporal
property-graph schema): router lane-health/failover events + ToS-watcher
findings, bi-temporal edges, ADD-only, trinary verdicts.

## Store
`ops-graph.db` (SQLite, ships first per the schema doc; SurrealDB is the
Rust endgame). Created by `bootstrap.py --seed`. Never edited by hand —
writers append via the edge kinds below.

## Writers (who creates edges)
| writer | edges | cadence |
|---|---|---|
| failover-drill (GHA, C2) | check + HEALTH per lane, SERVED on failover | scheduled + manual |
| heartbeat (n8n, C1) | check + HEALTH per lane | 5 min |
| tos-watcher (`../tos-watcher/watch.mjs`, B5) | check + HASHED per page, CHANGED on diff | weekly |
| wave agent (triage) | TRIAGED per CHANGED finding | as findings land |
| wave agent (reprioritize) | supersede FAILOVER_TO | when drills justify it |

## Queries
See graph-schema.md Q1–Q5 (current lane health, failover order at time T,
7-day reliability, ToS timeline + triage, two-axis time travel).

## Seed inventory
12 lanes (8 keyed incl. 2 optional, 4 keyless), 12 providers, 11-edge
failover chain (priority 1–11), 12 ToS pages. The failover chain MUST match
the router config — the graph is the record of what the code does; drift
between code and graph is a defect.

## Status
Schema + bootstrap built and run (see counts below). Writers wire up as
their districts go live (C1, C2, B5).
