# WORK LOG — Cloudflare heartbeat ingest (server side)
Agent: `subagent:cf-heartbeat-ingest` · All times UTC 2026-10-06.

## 02:38 — start
Read `infra/worker/worker.js` + `wrangler.toml` + `infra/README.md`, and the APK
builder's `API.md` / `SyncEngine.kt` / `TrackDb.kt` for wire-contract alignment.
Decision: EXTEND the existing `ctcc-router` worker (new routes in worker.js, new
bindings in wrangler.toml) — no fork. Verdict: proven (only sane reading of the task).

Protocol alignment findings:
- APK POSTs `{"device":"pixel8","app":"heartbeat-v1","points":[...]}` every 60s,
  ≤500/batch, points `{ts,lat,lon,accuracy_m,provider}`, Content-Type JSON, **no auth header**.
- Server requires `x-heartbeat-secret` (fail-closed). **Coordination gap**: APK builder
  must add the header to SyncEngine.kt POSTs or every sync 401s. Documented in PROTOCOL.md
  and flagged to parent. Verdict: proven (read their source).

## 02:40 — merkle.js written
Pure-JS cascading Merkle: leaf=SHA-256(canonicalJson), batch_root[i]=MerkleRoot([root[i-1], leaves]),
genesis prev = 64 zeros, odd-node duplication, inclusion proofs + verifyProof. No deps.

## 02:42 — worker.js extended
Routes: POST /ingest (auth, validation, idempotent client_batch_id, batch_index race retry,
KV latest-pointer throttled to 1 write/5min), GET /root (KV→D1, fresher-wins),
GET /handshake?batch&leaf&expect (recompute + inclusion proof), POST /handshake
(challenge with entries → divergent leaf index). All heartbeat routes fail-closed 401.
`node --check` clean on both files.

## 02:43 — migration + wrangler + deploy.sh
- `migrations/0001_heartbeat_log.sql`: heartbeat_log table (ADD-only), client_batch_id UNIQUE.
- `wrangler.toml`: added `[[d1_databases]]` HEARTBEAT_DB; documented HEARTBEAT_SECRET.
- `deploy.sh`: auth-gated (`wrangler whoami` → exit 3 BLOCKED), binding checks, migration
  apply, secret prompts (never touch disk), deploy, smoke test. **NOT RUN — no valid token.**

## 02:44 — test harness, 2 real bugs found and fixed
`test-ingest.mjs`: fake D1/KV, REAL worker.js handler, REAL WebCrypto. 24 checks.
- FAIL 1: `/root` returned stale KV pointer (throttle lag). Fixed: read both, fresher wins.
- FAIL 2: inclusion proof didn't verify — `left` flag semantics inverted in merkleProof.
  Fixed: `left: !isRight` (proven node was left child). Re-ran: **ALL GREEN (24/24)**.
Verdict on crypto path: proven (independent recompute matches server roots; tampered
entry → disproven + divergent_leaf=1; chain links verified).

## 02:45 — PROTOCOL.md written
Full device↔server contract for the APK builder: auth header gap, idempotency key,
handshake semantics, cascade construction, KV write discipline + free-tier math
(D1 100k writes/day vs ~1.4k/day worst case; KV pointer 288/day worst case vs 1k limit),
"can't lie, can't hide" properties, trinary handshake verdicts.

## Deploy status: BLOCKED ON CREDENTIAL — verdict: proven
- 2026-10-05: Zackary pasted a Cloudflare API token in main chat; it FAILED verification
  (dead/typo). Per task + MEMORY.md: do NOT use it, do NOT store it, do NOT repeat it.
- deploy.sh exits 3 with a clear message until `wrangler whoami` succeeds.
- Unblock path: Zackary provides a working token via Secure Vault → human runs deploy.sh
  after his review. Nothing was published; nothing auto-deploys.

## Open items for parent / Zackary
1. APK builder must add `x-heartbeat-secret` header to SyncEngine POSTs (+ send
   `client_batch_id` UUID per batch for idempotency). Without it: 401s, possible dupes.
2. Deploy needs: valid CF token (Secure Vault) → `wrangler d1 create heartbeat-log` →
   paste ids → run deploy.sh → Zackary reviews first.
3. Device must implement the same cascade (merkle.js is the reference; port to Kotlin
   or reuse the construction doc) for handshake challenges to agree.
