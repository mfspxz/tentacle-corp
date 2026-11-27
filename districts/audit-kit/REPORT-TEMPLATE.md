# Audit report template
DRAFT — structural template. All copy in filled reports needs Zackary's voice pass if public.

```
# AUDIT — <artifact> — <date>
Auditor: <actor> · Kit version: <kit version> · DAG item: <id>

## Phase 0 — static (audit-static.sh)
findings=<n> · exit=<code>
- [RULE] <file>:<line> — <disposition: fixed | tracked | false-positive + reason>

## Phase 1 — research diff
### HN: ...
### arXiv: ...
### Reddit: ...
### best-practice: ...

## Phase 2 — red team
weakest link: ... · exploit path: ... · cheapest fix: ...

## Phase 3 — dogfood
input: ... · result: ... · surprises: ...

## Phase 4 — test
suite: ... · result: ...

## Phase 5 — pivot
verdict: keep | fix | pivot | kill
evidence: ...

## Dispositions
- code changes: <files, or "none">
- DAG audit_trail entry: <yes/no>
- ledger seq: <n>
```
