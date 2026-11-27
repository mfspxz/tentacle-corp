# Heartbeat ingest — device ↔ Cloudflare protocol
v1 · 2026-10-05 · server side built by `subagent:cf-heartbeat-ingest`; APK side by the APK builder.
Single source of truth for the wire contract. Both sides read this.

## Auth
Every heartbeat endpoint requires header `x-heartbeat-secret: <HEARTBEAT_SECRET>`.
Compared timing-safe against the `HEARTBEAT_SECRET` worker secret. **Fail-closed:**
wrong/missing secret → `401 {"ok":false,"error":"unauthorized"}`; empty configured
secret → deny everything. The secret is provisioned to the phone at install/config
time (APK `/config` or prefs) — never in chat, never in code, never in logs.

> ⚠️ COORDINATION NOTE (APK builder): SyncEngine.kt currently POSTs with no secret
> header. Add `x-heartbeat-secret` to the POST or every sync gets 401. The secret
> value comes from Lucidota at config time.

## Endpoints (base = deployed worker URL)

### POST /ingest
Device batch upload. Body:
```json
{
  "device": "pixel8",
  "app": "heartbeat-v1",
  "points": [
    {"ts":"2026-10-06T02:30:00Z","lat":49.2012,"lon":-122.911,"accuracy_m":8.5,"provider":"gps"}
  ],
  "client_batch_id": "optional-device-uuid-per-batch"
}
```
- `points`: 1–1000 entries; each needs `ts` (string), `lat`/`lon` (finite numbers).
  Extra fields are fine — leaf hashing canonicalizes (sorted keys), so field order
  and extra fields don't break verification as long as BOTH sides hash the same entry.
  ⚠️ Canonical form = the entry object exactly as the device built it, key-sorted,
  no whitespace. If the device adds fields later, old batches still verify (their
  entries are unchanged); only cross-version entry comparison needs care.
- `client_batch_id`: idempotency key. If the device retries after a 2xx-then-timeout,
  the server returns the ORIGINAL row with `deduped:true` instead of forking the chain.
  ⚠️ APK builder: generate one UUID per unsynced set and send it, or duplicates are
  possible (verdict: unknown how often this bites — the retry window is small).
- Success: `200 {"ok":true,"batch_index":N,"batch_root":"hex","prev_root":"hex","leaf_count":K,"ts":"..."}`

### GET /root
Latest batch root + index. Reads the KV pointer, falls back to D1 (source of truth).
`200 {"ok":true,"source":"kv"|"d1","batch_index":N,"batch_root":"hex","ts":"..."}` —
empty log: `batch_index:-1, batch_root:null`.

### GET /handshake?batch=N[&leaf=J][&expect=hex]
Server recomputes batch N's root from D1-stored leaves + prev_root and compares.
- `verdict:"proven"` — stored batch is internally consistent (and matches `expect` if given).
- `verdict:"disproven"` — stored root ≠ recomputed root (or ≠ `expect`). Chain is broken at N.
- `verdict:"unknown"` + 404 — no such batch (we have no record; not a lie, just unknown).
- `&leaf=J` adds an inclusion proof: `{index:J, tree_position:J+1, leaf_hash, proof:[{sibling,left}]}`.
  Verify client-side with `verifyProof(leaf_hash, proof, stored_root)`.
  Tree position 0 is always `prev_root`; entry J sits at position J+1.

### POST /handshake
Challenge a batch with YOUR copy of the entries: body `{"batch_index":N,"entries":[...]}`.
Server recomputes every leaf, compares pairwise against D1, and returns:
`{"ok":true,"verdict":"proven"|"disproven","stored_root","recomputed_root","roots_match",`
`"divergent_leaf":J|null,"stored_count","submitted_count"}`.
`divergent_leaf` = first entry index where your leaf ≠ stored leaf (null when proven).
This is the "solve for the tree and confirm correct" step: both sides held a tree,
the handshake walks it and names the exact leaf where they disagree.

## CoT interchange layer (server-side, v1 · 2026-10-05)

### POST /ot — OwnTracks HTTP receiver (2026-10-07, beat-005)
OwnTracks app in HTTP mode posts to this endpoint (same secret as /ingest).
- `{"_type":"location","lat","lon","tst","acc","tid","alt?"}` — single fix.
  `tst` = unix seconds → ISO UTC; `acc` → `accuracy_m`; tracker id `tid`
  namespaces the device (`ot:{tid}`, or `body.device` override).
- `{"_type":"locations","locations":[...]}` — batched fixes.
- `{"_type":"transition","event":"enter"|"leave","tid","tst","lat?","lon?",`
  `"desc?","loc?"}` — geofence event → CoT alert event (`a-f-G` / `m-c`,
  `odin:alert:ot-transition:{device}:{event}:{tst}`, uid-deduped).
- `{"_type":"waypoint","lat","lon","tst","tid","desc?","rad?"}` — human
  waypoint → CoT place event (`a-f-G-U-C-I` / `h-g-i-g-o`).
- `{"_type":"lwt",...}` — last-will ping: 200 ack, stored nowhere.
Locations flow through the SAME Merkle cascade as `/ingest` (same
`validatePoints`, same D1 `heartbeat_log` + `heartbeat_points` rows — the
tracklog). Transitions/waypoints are interchange events (not hash-chained).
Out-of-range `tst` and all /ingest tamper rules apply identically.

The CoT (Cursor on Target) event is the city's canonical data language.
Canonical schema: `../cot/EVENT-SCHEMA.md`.

- `GET /positions?format=cot` — the same query layer rendered as CoT events
  (`uid`/`type=a-f-G`/`how=m-g`/`time`/`stale`/`point`/`detail`). Default JSON
  is unchanged. Positions are materialized at read time — the APK contract
  is frozen, no APK change needed.
- `POST /events` — ingest generic CoT events (visits, entity changes,
  build/audit events, alerts) into the ADD-only `cot_events` table
  (D1 migration `0003_cot_events.sql`). uid-deduped; secret-gated.
- `GET /events` — read events back (`?type`, `?type_prefix`, `?source`,
  `?since`, `?until`, `?limit`); always CoT envelopes.
- The Merkle log stays the integrity layer; CoT is the interchange layer
  (events are NOT hash-chained). Position events carry `odin:batch_index`
  so any CoT position traces back into the chained log.

## The cascade (both sides implement identically)
```
leaf_i        = SHA-256(canonicalJson(entry_i))          # hex
tree leaves   = [ prev_root ] ++ [ leaf_1 .. leaf_k ]    # bytes; prev_root is hex→bytes
batch_root[i] = MerkleRoot(tree leaves)                  # hex
prev_root for batch 0 = 64 zeros ("genesis")
```
Binary tree, pairwise `SHA-256(left || right)`, odd trailing node duplicated.
Reference implementation: `infra/heartbeat/merkle.js` (pure JS + WebCrypto, no deps).

## Storage discipline
- **D1 `heartbeat_log`** — the log. One row per batch (batch_index PK, device_id,
  leaf_hashes JSON, batch_root, prev_root, entry_count, client_batch_id UNIQUE, ts).
  ADD-only: never updated, never deleted. D1 free tier = 100k writes/day; a device
  syncing every 60s does 1,440/day — plenty of headroom.
- **KV `heartbeat:latest`** — latest-root pointer ONLY. KV free writes are 1k/day,
  so the pointer is throttled to one write per 5 minutes (288/day worst case).
  The per-batch log NEVER touches KV. `/root` falls back to D1 when KV is stale —
  D1 reads are 5M/day free.

## "Can't lie, can't hide" properties
1. Every batch root commits to its batch AND the previous root → tampering with any
   historical batch breaks every later root (cascade).
2. Handshake recomputes from D1 leaves — the server can't present a root it didn't earn.
3. Inclusion proofs let the device verify a single GPS point against a root without
   trusting the server's word for the whole batch.
4. Trinary verdicts: proven / disproven / unknown (unknown = no record, never a guess).
