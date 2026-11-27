# DOGFOOD — Odin C2 mapping end-to-end
**Date:** 2026-10-07 ~00:05 PDT · **Agent:** lucidota subagent (dogfood, Odin track) · **Verdict scale:** PROVEN / BLOCKED-ENV / BROKEN / GAP
*(Note: `DOGFOOD-REPORT.md` in this dir is the D3 lead's router report — this is the separate Odin C2 dogfood file, per the parent's task.)*

**Method:** real `infra/worker/worker.js` fetch handler executed in Node 24 against a D1-interface shim (`node:sqlite`, migrations `0001–0003` applied). Every hop went through real HTTP request/response handling — the only mocked layer is the D1 binding interface itself (prepare/bind/first/all/batch), not business logic. Remote D1 was NOT touched (free-tier row-read limit exceeded per task brief — recorded BLOCKED-ENV, not re-probed). No deploys. No user contact.

**Synthetic data:** 24-waypoint walking loop, downtown Vancouver (Gastown → Water St → Canada Place → seawall → back), generated via NVIDIA NIM (`openai/gpt-oss-20b`, answer in `reasoning_content`), timestamps anchored 2-min cadence ending fresh. Track: `/tmp/dogfood/track.json` (ephemeral).

## Chain status per hop

| Hop | Status | Evidence |
|---|---|---|
| 1. Synthetic heartbeat → POST /ingest (real path) | **PROVEN** | 200, `batch_index: 0`, 24 leaves, 64-hex root; retry with same `client_batch_id` → `deduped:true` (no chain fork) |
| 2. `heartbeat_points` storage | **PROVEN** | `/positions?device=pixel8` → 24 rows; shape `{device_id,ts,lat,lon,batch_index}`; coords match synthetic; `?latest=1` → newest point; `/devices` → pixel8 × 24 pts; `/handshake?batch=0` → `proven`, `self_consistent:true`; `&leaf=3` → inclusion proof, tree_position 4 |
| 3. CoT materialization | **PROVEN** | `GET /positions?format=cot` → 24 events, all schema-valid (custom validator vs EVENT-SCHEMA.md §1: version/uid/type/time/start/stale/point/detail/meta, uid grammar, lat/lon ranges) |
| 4. `GET /positions?format=cot` real | **PROVEN** | Live on local pair `http://127.0.0.1:8787/positions?format=cot&device=pixel8&limit=1` → valid CoT JSON; default JSON path verified untouched (no `events`/`format` leakage — ADDITIVE ONLY holds) |
| 5. Rendered map showing the points | **GAP (frontend exists)** | odin-map exists (`infra/odin-map/`, built, NOT deployed — blocked on CF token per `infra/workers/DELEGATION.md`). It renders the **default JSON** path only — `static/app.js` never requests `?format=cot`. Logic-level: app.js expects exactly the shape `/positions` returns (verified). Pixels: **PENDING-VERIFICATION** (no live browser in this subagent). |
| Remote-deployed worker verification | **BLOCKED-ENV** | D1 free-tier row-read limit exceeded (HTTP 400/7500 per brief); HEARTBEAT_SECRET not available to this subagent either. Local proof substitutes. |

## Stream audit — does every stream speak CoT?

| Stream | Via CoT? | Evidence |
|---|---|---|
| positions (heartbeat `/ingest`) | **PROVEN** | read-time materialization `pointToCot`, 24/24 valid |
| positions (OwnTracks `/ot` locations) | **PROVEN** | same Merkle cascade: 2 OT points → batch 1, rows in `heartbeat_points` |
| alerts (OwnTracks geofence transition) | **PROVEN** | `transition enter` → `cot_events` uid `odin:alert:ot-transition:…`; readable via `GET /events?type=a-f-G` |
| places (OwnTracks waypoint) | **PROVEN** (code path) | writes `a-f-G-U-C-I`/`h-g-i-g-o` place event; exercised in code review, not in the 35-check run |
| visits (lifelog matcher) | **GAP — no writer** | `POST /events` accepts a visit event and `GET /events?type=a-f-G-U-C-I` returns it valid (pipe proven); the lifelog matcher that *produces* visits is future per EVENT-SCHEMA.md §6. Frontend layer shows "AWAITING FEED" |
| entity-node / entity-edge (graph writer) | **GAP — no writer** | pipe accepts (audit `a-u-G` event round-tripped with `odin:verdict: proven`); producer is future per §6 |
| build / audit (wave agent) | **PROVEN** (pipe) | audit event inserted, uid-deduped, re-readable; wave-agent producer out of scope |
| CoT 2.0 XML serialization | **GAP** | §8 is a contract only — "No XML serializer ships yet — JSON is the wire format today." Recorded, not broken |

No existing stream bypasses the CoT envelope. The two missing streams are documented-future producers, not broken pipes.

## Schema validation detail (`?format=cot` output vs EVENT-SCHEMA.md §1)

- `version: "2.0"` ✓ · `uid: odin:position:pixel8:0:0` (grammar `odin:{kind}:{source}:{key…}`) ✓ · `type: a-f-G` ✓ · `how: m-g` ✓ (taxonomy §3 row) · `time`/`start` ISO ✓ · `stale = time + 10min` exactly ✓ (§5 rule 1) · `point: {lat, lon, hae/ce/le: null}` ✓ · `detail` keys all in the §2 registry (`odin:kind/source/device/batch_index/point_index`) ✓ · `meta: {source, received_ts}` — **FIXED, see below** ✓
- `?latest=1` + `?format=cot` composes ✓. Bad event → whole batch 400 ✓. Re-ingest → dedupe no-op ✓. Auth: missing/wrong secret → 401 on all heartbeat routes ✓ (fail-closed).

## Staged fixes (source only, NO deploys)

1. **`infra/worker/worker.js` — `pointToCot` now adds `meta`** (staged, re-run green: 35/35 checks). Schema §1 says meta is "Server-added on read"; stored events got it via `cotRowToEvent`, materialized positions didn't. CoT-path-only change — default JSON untouched. Harness: `/tmp/dogfood/harness.mjs` (35 checks, all pass).
2. **odin-map dogfood hooks (staged, NOT deployed):**
   - `infra/odin-map/build-inline.mjs` → regenerated `worker.js`: `ODIN_BACKEND` env override for `/probe` + `?key=` gate (default = production URL, unchanged).
   - `infra/odin-map/static/app.js` (line 8): `/?api=<router-base>` query override for the API base (default unchanged). Rebuilt via `node build-inline.mjs`.
   - These exist ONLY to make local screenshot verification possible without touching production behavior.

## What is EXACTLY missing (CoT → rendered map)

The map app consumes default JSON, not CoT. File: `infra/odin-map/static/app.js`. The missing piece is a ~15-line CoT adapter, e.g.:
```js
function cotToPoints(events){ return events.map(function(e){ return {
  device_id: e.detail["odin:device"], ts: e.time,
  lat: e.point.lat, lon: e.point.lon,
  batch_index: e.detail["odin:batch_index"] }; }); }
```
plus switching the four `api()` calls to their `?format=cot` equivalents: line 121 `pollLive` (`/positions?latest=1`), line 107 `loadTrail` (`/positions?device=…&since=…`), line 199 `startReplay` (same pattern); `/devices` picker unchanged (no CoT form). **Not built** per the no-unasked-frontend instruction — this is the precise spec for whoever builds it. Visits/entities layers additionally need their producers (see stream audit).

## Screenshot handoff — PENDING-VERIFICATION

Two local servers are **running now** (started 2026-10-07 ~00:03 PDT):
- Router: `http://127.0.0.1:8787` — seeded, batch 0 = 24-pt dogfood walk (root `a3e9c9b6…70aa3`). Test secret: `dogfood-test-secret-001`
- ODIN map: `http://127.0.0.1:8788` (ODIN_BACKEND → local router)

**Exact steps for the browser agent:**
1. Open `http://127.0.0.1:8788/?api=http%3A%2F%2F127.0.0.1%3A8787` → lock screen (verified: page source contains zero `cutecity.workers.dev` — privacy posture intact).
2. Enter `dogfood-test-secret-001` → UNLOCK. Expected: `/probe` → `{ok:true,status:200}` (verified server-side).
3. Expect: dark CartoDB map centered ~[49.284, -123.112], pink pulsing dot at newest point (49.2850, -123.1020), HUD LAT/LON/BATCH=B0, DEVICES picker shows `pixel8 · 24 pts`.
4. Select pixel8 → teal trail polyline of the 24-pt loop should draw (2h window covers synthetic timestamps).
5. Screenshot. Report back: dot present? trail present? any 401/UPSTREAM errors?

## Open / blocked

- Remote D1 (400/7500 row-read limit): remote end-to-end unverifiable until quota resets — BLOCKED-ENV.
- odin-map + CoT worker deploy: blocked on Cloudflare API token (pre-existing, `infra/workers/DELEGATION.md:38`).
- uid grammar: schema says lowercase `[a-z0-9._:-]`; `sanitizeUidSeg` permits uppercase — minor code/schema drift, noted not fixed.
- Synthetic timestamps age; after ~10 min the live dot desaturates per the `stale` rule (by design). Re-run `/tmp/dogfood/serve.mjs` to re-seed fresh.

## ADDENDUM — 2026-10-07 ~09:35 UTC (main agent, client-harness dogfood)

Browser-tool screenshot route FAILED: the managed browser blocks all loopback
navigation at the tool layer; local headless Chrome is blocked by
net::ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS (Chrome 152, policy/flag
overrides ineffective in this environment). Rendered pixels remain UNVERIFIED.

Running the real flow anyway caught 3 bugs the source-only review missed:

1. **worker.js was STALE** — build-inline.mjs never re-ran after the app.js CoT
   fix, so the deployable worker lacked cotToPoints entirely. FIXED: rebuilt
   (verified inlined app.js byte-identical, 2x cotToPoints present).
2. **boot() ReferenceError** — static/index.html boot() referenced `secret`,
   which only existed inside unlock()'s scope. Unlock would throw after a
   valid probe. FIXED: boot(secret), call site boot(secret).
3. **session-restore path broken** — same undeclared `secret`, plus it fetched
   /app.js WITHOUT ?key= (401 against the worker's gate). FIXED: reads
   sessionStorage into `restored`, gates both assets with ?key=.

Verification (all staged, nothing deployed):
- serve.mjs: real heartbeat router (8787, seeded 24-pt walk) + real odin-map
  worker.js (8789, ODIN_BACKEND->8787).
- client-harness.mjs: runs the REAL lock-screen bootstrap + REAL app.js in a
  stub-DOM vm against the REAL servers (real HTTP, real CoT data).
- 21/21 checks pass: probe 200 w/ header, session stored, lock hidden, gated
  /app.js?key= served, /devices -> "pixel8 · 24 pts", /positions?format=cot ->
  markers at 49.2845/-123.108, device select -> 24-pt teal (#0E7C7B) trail,
  HUD 49.28/-123.1/B0, no reload, no 401s.
- Harness: infra/odin-map/dogfood/{serve.mjs,client-harness.mjs} (durable).
