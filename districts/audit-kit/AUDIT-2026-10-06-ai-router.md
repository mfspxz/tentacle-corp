# AUDIT — ai-router.js (tentacle-ai-router) — 2026-10-06
Auditor: subagent:city-1-c · Kit version: v1 (this run) · DAG item: G2

## Phase 0 — static (audit-static.sh)
findings=1 · exit=1
- [SWALLOW] ai-router.js:723 — `catch (_) {}` in `sseWithSentinel().pull()`.
  DISPOSITION: documented-by-design, no change. The catch converts an upstream
  read failure into an in-band SSE sentinel comment (`: router upstream
  aborted`) + close — the file's own docblock (line 705) states this is the
  intended behavior: mid-flight death emits a legal sentinel instead of
  silently truncating the client stream. Swallow is the mechanism, not a bug.
- All other SWALLOW candidates (14) were the cleanup-abort idiom
  (`try { x.abort()/x.cancel(); } catch (_) {}`) — exempted in the kit after
  this run proved the pattern fires 14/14 as false positives.
- AUTH-LIT, SEC-SHAPE, MARKER, DANGER, PLAINHTTP: zero hits.
- heartbeat worker.js (infra/worker/worker.js): zero hits, findings=0, exit=0.

## Phase 1 — research diff (abridged; full pack runs on demand)
Skipped-deep: router was already brutally audited 2026-10-05
(free-stack/workers/AUDIT-G1-2026-10-05.md, 12 flaws fixed, 25/25 tests).

## Failover-semantics manual review (checklist item 5, judgment)
- 429 → per-lane cooldown + failover (not retried). CORRECT.
- 5xx → failover to next lane. CORRECT.
- 401/402/403 → whole lane aborted, breaker tripped (not retried as transient). CORRECT.
- 404 → rotate to next model, lane survives. CORRECT.
- Other 4xx (400/413/422) → returned immediately, breaker NOT tripped. CORRECT.
No finding.

## Phase 2 — red team
Weakest link (already known, tracked): ROUTER_KEY unset → router 503s;
keyed lanes DARK. Fix is key intake (B1), not code.

## Phase 3 — dogfood
The audit kit itself was the dogfood subject: first run produced a subshell
bug (findings counter lost via pipe) and a same-line-idiom miss; both fixed
and re-run. The kit ate its own dogfood before this report was written.

## Phase 4 — test
`bash -n` clean. Both targets: deterministic (re-run identical).

## Phase 5 — pivot
verdict: keep. The router survived; the kit got sharper. Next: run the kit
on the new status worker (B4 district) when built — a less-audited target is
the honest test of the done-definition.

## Dispositions
- code changes: audit-static.sh (cleanup-abort exemption, -H flag, subshell fix).
- router code: none.
- DAG audit_trail entry: yes (G2, in_play).
- ledger: see seq entries for CITY-1.
