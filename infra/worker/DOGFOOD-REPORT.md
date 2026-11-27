# DOGFOOD-REPORT.md — D3: ctcc-router / heartbeat worker
**Date:** 2026-10-07 ~07:00 PDT (dogfood lead D3) · **Source:** `~/workspace/tentacle-corp/infra/worker/worker.js` (`wrangler.toml` name = `ctcc-router`) · **Live:** https://ctcc-router.cutecity.workers.dev

## Exercise (real)
- `GET /`, `GET /health` unauthenticated (curl, real UA).
- Full source read (1119 lines): heartbeat ingest, OwnTracks `/ot`, `/root`, `/handshake`, `/positions` (+`?format=cot`), `/devices`, CoT `/events`.
- Cross-checked `../heartbeat/merkle.js` exports and `../heartbeat/migrations/0001–0003.sql` constraints.
- `node --check` + unit test of the staged fix (Node crypto.subtle).

## Results
| Check | Result |
|---|---|
| `GET /` (no key) | 404 `not found` — fine |
| `GET /health` (no key) | **401** `unauthorized` — fail-closed healthy (health itself is secret-gated per privacy directive) |
| Auth design | `hbAuthorized` / `authorized` use constant-time compare; missing secret ⇒ deny everything — fail-closed proven by construction |
| Merkle API | `cascadeBatch`, `merkleRoot`, `merkleProof`, `verifyProof` all exported — every documented client-side API exists |
| Schema constraints | `heartbeat_log.batch_index` PRIMARY KEY (the store retry loop's race-recovery actually works); `client_batch_id` UNIQUE (dedup actually works); `heartbeat_points` PK `(batch_index, point_index)`; `cot_events.uid` PRIMARY KEY |
| Live ingest | Cannot test without `HEARTBEAT_SECRET` (held only by Zackary) — correct, never attempted |

## Failures found / fixed / STAGED
1. **(FIXED, staged — no deploy)** `/ot` idempotency hole: the default `client_batch_id` was `"ot:" + Date.now() + …`, so an OwnTracks app retry (which never sends `client_batch_id`) could NEVER dedupe — every retry appended a duplicate batch. New: `otDeterministicBatchId()` derives the id as `sha256(deviceId ‖ canonical(ts,lat,lon) of points)`; only ts/lat/lon go in the canonical payload (accuracy/alt vary on retry and must not break dedupe). Retries now collapse onto the UNIQUE constraint and return the original `{batch_index, batch_root}`. Unit-tested: retry-same-content dedupes (true), different-content differs (true). **Staged in `worker.js`; deploy needs Zackary** (his `HEARTBEAT_SECRET` lane is live).

## Remains
- Deploy the staged fix (his call; NO auto-deploy).
- Deploy-status of `/ot` on live ctcc-router is UNKNOWN (untested without the secret; O2 lane's synthetic ingest→CoT→map dogfood covered the interchange path separately).
