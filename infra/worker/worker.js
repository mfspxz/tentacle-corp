/**
 * Cute Tentacle Cloud City — edge router worker.
 *
 * Receives webhooks from n8n (or anything else), verifies a shared-secret
 * header, and routes to actions. Also carries a scheduled-event skeleton
 * for cron triggers defined in wrangler.toml.
 *
 * Plain JS, no build step. Deploy with wrangler or paste into the
 * Cloudflare dashboard worker editor.
 *
 * Required env:
 *   CTCC_WEBHOOK_SECRET  — shared secret, compared against the
 *                          `x-ctcc-secret` request header. Set via
 *                          `wrangler secret put CTCC_WEBHOOK_SECRET`.
 * Optional env:
 *   CTCC_KV              — KV namespace binding for queue/digest storage.
 *   N8N_DIGEST_WEBHOOK   — full URL of an n8n webhook that kicks the
 *                          research digest on demand (set as a secret).
 *
 * Heartbeat ingest (see ../heartbeat/ for docs + Merkle module):
 *   POST /ingest    — device batches, auth via `x-heartbeat-secret`
 *                      vs HEARTBEAT_SECRET (fail-closed). Writes D1
 *                      heartbeat_log + throttled KV latest-root pointer.
 *   GET  /root      — latest batch root + index (KV, D1 fallback).
 *   GET  /handshake — ?batch=N[&leaf=J][&expect=hex]: recompute from D1,
 *                      return proven/disproven (+ inclusion proof).
 *   POST /handshake — {batch_index, entries}: challenge a batch, get the
 *                      divergent leaf index if any.
 *   GET  /positions — ODIN query layer. ?format=cot renders CoT events
 *                      (default JSON unchanged, byte-identical).
 *   GET  /devices   — device summary.
 *   GET  /events    — read generic CoT events (?type, ?type_prefix, ?source,
 *                      ?since, ?until, ?limit). Always CoT envelopes.
 *   POST /events    — ingest generic CoT events into ADD-only cot_events
 *                      (uid-deduped). See ../cot/EVENT-SCHEMA.md.
 *   POST /ot         — OwnTracks HTTP receiver. location/locations payloads
 *                      -> Merkle batches + heartbeat_points (same cascade as
 *                      /ingest); transition/waypoint -> CoT alert/place events.
 *                      lwt is acked, stored nowhere.
 * Required env for heartbeat: HEARTBEAT_DB (D1), HEARTBEAT_SECRET (secret).
 */

import {
  GENESIS_PREV_ROOT_HEX,
  cascadeBatch,
  merkleRoot,
  merkleProof,
} from "../heartbeat/merkle.js";

const enc = new TextEncoder();

function timingSafeEqual(a, b) {
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length || ab.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

async function authorized(request, env) {
  const got = request.headers.get("x-ctcc-secret") || "";
  const want = env.CTCC_WEBHOOK_SECRET || "";
  return timingSafeEqual(got, want);
}

function json(data, status = 200) {
  return Response.json(data, { status });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // Health check — PRIVATE per 2026-10-05 directive: requires the heartbeat secret.
    // Nothing on this worker is public. Our monitors send the header too.
    if (request.method === "GET" && url.pathname === "/health") {
      if (!(await hbAuthorized(request, env))) {
        return json({ ok: false, error: "unauthorized" }, 401);
      }
      return json({ ok: true, service: "ctcc-router", ts: new Date().toISOString() });
    }

    // Everything else under /webhook requires the shared secret.
    if (request.method === "POST" && url.pathname === "/webhook") {
      if (!(await authorized(request, env))) {
        return json({ ok: false, error: "unauthorized" }, 401);
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return json({ ok: false, error: "invalid json" }, 400);
      }

      const kv = env.CTCC_KV || null;
      const now = new Date().toISOString();

      switch (body.action) {
        case "queue-content": {
          // Store a generated content item for later publishing.
          const id = "content:" + Date.now();
          const record = { ...(body.payload || {}), queued_at: now };
          if (kv) await kv.put(id, JSON.stringify(record));
          return json({ ok: true, id, stored: !!kv });
        }

        case "save-digest": {
          // Store a markdown research digest under digest:YYYY-MM-DD.
          const date = body.date || now.slice(0, 10);
          if (kv) await kv.put("digest:" + date, body.markdown || "");
          return json({ ok: true, key: "digest:" + date, stored: !!kv });
        }

        case "trigger-digest": {
          // Kick the n8n research digest on demand via its webhook URL.
          if (!env.N8N_DIGEST_WEBHOOK) {
            return json({ ok: false, error: "digest webhook not configured" }, 501);
          }
          const r = await fetch(env.N8N_DIGEST_WEBHOOK, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ source: "ctcc-router", at: now }),
          });
          return json({ ok: r.ok, upstream_status: r.status });
        }

        default:
          return json({ ok: false, error: "unknown action" }, 400);
      }
    }

    // ---- Heartbeat query layer (positions for the ODIN map) ----
    // Auth-required, same fail-closed secret as ingest. Raw points live in
    // Zackary's own D1; nothing here is public.
    if (request.method === "GET" && url.pathname === "/positions")
      return handlePositions(request, env);
    if (request.method === "GET" && url.pathname === "/devices")
      return handleDevices(request, env);

    // ---- CoT event layer (Cursor on Target interchange) ----
    // The CoT event is the canonical data language of the city: every stream
    // (heartbeat positions, lifelog visits, entity graph changes, build/audit
    // events, geofence alerts) speaks the same envelope. Schema:
    //   ../cot/EVENT-SCHEMA.md
    // ADDITIVE ONLY: default /positions JSON is byte-identical to before;
    // ?format=cot selects the CoT rendering. The Merkle log stays the
    // integrity layer; CoT is the interchange layer (events are NOT
    // hash-chained — only heartbeat batches are).
    if (request.method === "GET" && url.pathname === "/events")
      return handleEventsGet(request, env);
    if (request.method === "POST" && url.pathname === "/events")
      return handleEventsPost(request, env);

    // ---- OwnTracks HTTP receiver (lifelog lane) ----
    // OwnTracks app HTTP mode posts JSON messages to a private endpoint.
    // Accepted payloads: {"_type":"location",...}, {"_type":"locations",
    // "locations":[...]}, {"_type":"transition",...} (geofence enter/leave),
    // {"_type":"waypoint",...}, {"_type":"lwt",...} (acked, stored nowhere).
    // Location payloads flow through the SAME Merkle cascade as /ingest
    // (tracklog DB writes = heartbeat_points rows); transitions become
    // CoT alert events. Everything secret-gated, fail-closed, like /ingest.
    if (request.method === "POST" && url.pathname === "/ot")
      return handleOwnTracks(request, env);

    // ---- PonyTrack GPS ingest (pedicab ride feed) ----
    // The phone PUSHES GPS here; nothing polls the phone. Accepts the
    // PonyTrack proto-JSON schema (see ../ponytrack/proto/ponytrack.proto)
    // and OwnTracks location payloads. Points land in the gps_points
    // queue table; the VM tracker drains them into bike.db rides.
    // Auth: x-gps-secret vs GPS_INGEST_SECRET, fail-closed like /ingest.
    if (request.method === "POST" && url.pathname === "/ingest/gps")
      return handleGpsIngest(request, env);
    // Drain for the VM tracker: KV live queue (see handleGpsIngest note).
    if (request.method === "GET" && url.pathname === "/ingest/gps/drain")
      return handleGpsDrain(request, env);

    // ---- Heartbeat ingest (Merkle-logged device batches) ----
    if (
      url.pathname === "/ingest" ||
      url.pathname === "/root" ||
      url.pathname === "/handshake"
    ) {
      if (request.method === "POST" && url.pathname === "/ingest")
        return handleIngest(request, env);
      if (request.method === "GET" && url.pathname === "/root")
        return handleRoot(request, env);
      if (request.method === "GET" && url.pathname === "/handshake")
        return handleHandshakeGet(request, env);
      if (request.method === "POST" && url.pathname === "/handshake")
        return handleHandshakePost(request, env);
      return json({ ok: false, error: "method not allowed" }, 405);
    }

    return json({ ok: false, error: "not found" }, 404);
  },

  /**
   * Scheduled-event skeleton. Wire cron expressions in wrangler.toml
   * under [triggers] crons. Runs even when nobody calls the worker.
   */
  async scheduled(event, env, ctx) {
    // Example: nightly queue-depth check, or a heartbeat ping to n8n.
    // Keep it thin — Workers free tier gives 10ms CPU per invocation
    // (fetch/wait time doesn't count).
    //
    // ctx.waitUntil(
    //   (async () => {
    //     if (env.CTCC_KV) {
    //       const list = await env.CTCC_KV.list({ prefix: "content:" });
    //       console.log(`ctcc queue depth: ${list.keys.length} (cron: ${event.cron})`);
    //     }
    //   })()
    // );
  },
};

/* =====================================================================
 * Heartbeat ingest — cascading Merkle log of device batches.
 *
 * Chain rule: batch_root[i] = MerkleRoot([ root[i-1], leaf_1..leaf_k ]).
 * batch 0 chains from 32 zero bytes (genesis). Every root commits to all
 * history before it. D1 is the log (source of truth); KV holds ONLY the
 * latest-root pointer, throttled to one write per 5 min (KV free writes
 * are 1k/day — the per-batch log NEVER touches KV).
 * =================================================================== */

const HB_KV_KEY = "heartbeat:latest";
const HB_KV_MIN_INTERVAL_MS = 5 * 60 * 1000;
const HB_MAX_POINTS = 1000;
// C2X-106: /ingest plausibility window for point timestamps. The heartbeat
// lane did not exist before 2025, so older points are not heartbeat data
// (historical lifelog backfill belongs to /ot, which bounds tst to
// 2000..2100 in otTsToIso). Future points are capped at 48h of clock skew.
const HB_INGEST_MIN_TS_MS = Date.parse("2025-01-01T00:00:00Z");
const HB_INGEST_MAX_FUTURE_MS = 48 * 3600 * 1000;

async function hbAuthorized(request, env) {
  const got = request.headers.get("x-heartbeat-secret") || "";
  const want = env.HEARTBEAT_SECRET || "";
  // Fail closed: no configured secret => deny everything.
  return timingSafeEqual(got, want);
}

function hbDb(env) {
  return env.HEARTBEAT_DB || null;
}

async function hbLatestRow(db) {
  return db
    .prepare(
      "SELECT batch_index, batch_root, ts FROM heartbeat_log ORDER BY batch_index DESC LIMIT 1"
    )
    .first();
}

function validatePoints(points) {
  // Returns an error string, or null when the batch is valid.
  // Shared by /ingest and /ot (OwnTracks) so both lanes enforce the same
  // tamper rules on the Merkle cascade.
  if (
    !Array.isArray(points) ||
    points.length === 0 ||
    points.length > HB_MAX_POINTS
  ) {
    return "points must be a non-empty array (max " + HB_MAX_POINTS + ")";
  }
  for (const p of points) {
    if (
      !p ||
      typeof p.ts !== "string" ||
      p.ts.length === 0 ||
      p.ts.length > 128 ||
      typeof p.lat !== "number" ||
      typeof p.lon !== "number" ||
      !Number.isFinite(p.lat) ||
      !Number.isFinite(p.lon) ||
      p.lat < -90 ||
      p.lat > 90 ||
      p.lon < -180 ||
      p.lon > 180
    ) {
      return "each point needs ts (string, <=128 chars), lat/lon (finite numbers, valid ranges)";
    }
  }
  // Bound hashing work per request: junk-stuffed points must not be able to
  // burn worker CPU. Honest batches are ~100 bytes/point; 512KB is generous.
  if (JSON.stringify(points).length > 524288) {
    return "batch too large (max 512KB of points)";
  }
  return null;
}

async function storeMerkleBatch(db, env, deviceId, clientBatchId, points) {
  // Idempotency: device retries after a 2xx-then-timeout must not fork the chain.
  if (clientBatchId) {
    const dup = await db
      .prepare(
        "SELECT batch_index, batch_root, prev_root, entry_count, ts FROM heartbeat_log WHERE client_batch_id = ?"
      )
      .bind(clientBatchId)
      .first();
    if (dup)
      return {
        deduped: true,
        batch_index: dup.batch_index,
        batch_root: dup.batch_root,
        prev_root: dup.prev_root,
        leaf_count: dup.entry_count,
        ts: dup.ts,
      };
  }

  // Two attempts: a batch_index race under concurrency recomputes off the new tip.
  let stored = null;
  for (let attempt = 0; attempt < 2 && !stored; attempt++) {
    const prev = await hbLatestRow(db);
    const prevRoot = prev ? prev.batch_root : GENESIS_PREV_ROOT_HEX;
    const batchIndex = (prev ? prev.batch_index : -1) + 1;
    const { leaves, root } = await cascadeBatch(points, prevRoot);
    const ts = new Date().toISOString();
    try {
      // Atomic: the Merkle log row and its queryable points commit together.
      // The log stays the integrity layer; heartbeat_points is the ODIN map's
      // query layer. D1 batch() is all-or-nothing, so the retry loop stays safe.
      const stmts = [
        db
          .prepare(
            "INSERT INTO heartbeat_log (batch_index, device_id, leaf_hashes, batch_root, prev_root, entry_count, client_batch_id, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
          )
          .bind(
            batchIndex,
            deviceId,
            JSON.stringify(leaves),
            root,
            prevRoot,
            leaves.length,
            clientBatchId,
            ts
          ),
      ];
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        stmts.push(
          db
            .prepare(
              "INSERT INTO heartbeat_points (batch_index, point_index, device_id, ts, lat, lon) VALUES (?, ?, ?, ?, ?, ?)"
            )
            .bind(
              batchIndex,
              i,
              deviceId,
              String(p.ts).slice(0, 64),
              p.lat,
              p.lon
            )
        );
      }
      await db.batch(stmts);
      stored = { batchIndex, root, prevRoot, leafCount: leaves.length, ts };
    } catch (e) {
      if (attempt === 1) throw e; // second failure is real — let it 500
    }
  }

  // KV latest-root pointer, throttled: at most one write per 5 minutes.
  // D1 stays the source of truth; /root falls back to D1 when KV is stale.
  const kv = env.CTCC_KV || null;
  if (kv) {
    try {
      let write = true;
      const cur = await kv.get(HB_KV_KEY, "json");
      if (
        cur &&
        cur.ts &&
        Date.now() - Date.parse(cur.ts) < HB_KV_MIN_INTERVAL_MS
      )
        write = false;
      if (write)
        await kv.put(
          HB_KV_KEY,
          JSON.stringify({
            batch_index: stored.batchIndex,
            batch_root: stored.root,
            ts: stored.ts,
          })
        );
    } catch {
      /* KV pointer is best-effort; the D1 row is already committed. */
    }
  }

  return {
    batch_index: stored.batchIndex,
    batch_root: stored.root,
    prev_root: stored.prevRoot,
    leaf_count: stored.leafCount,
    ts: stored.ts,
  };
}

function validateIngestTimestamps(points) {
  // C2X-106: freshness bounds for the /ingest lane. validatePoints checks
  // shape only and is shared with /ot, whose points legitimately carry
  // historical timestamps — so the heartbeat lane's plausibility window
  // lives here, at the /ingest boundary, not in the shared validator.
  const now = Date.now();
  for (const p of points) {
    const t = Date.parse(p.ts);
    if (!Number.isFinite(t))
      return "each point ts must be a parseable timestamp";
    if (t < HB_INGEST_MIN_TS_MS)
      return "point ts predates the heartbeat lane (2025-01-01)";
    if (t - now > HB_INGEST_MAX_FUTURE_MS)
      return "point ts is too far in the future";
  }
  return null;
}

async function handleIngest(request, env) {
  if (!(await hbAuthorized(request, env)))
    return json({ ok: false, error: "unauthorized" }, 401);
  const db = hbDb(env);
  if (!db) return json({ ok: false, error: "d1 not configured" }, 501);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "invalid json" }, 400);
  }
  const err = validatePoints(body.points);
  if (err) return json({ ok: false, error: err }, 400);

  // C2X-106: device is required. A batch silently stored under a defaulted
  // "unknown" device corrupts the per-device chain and the query layer.
  if (typeof body.device !== "string" || body.device.trim().length === 0)
    return json({ ok: false, error: "device is required" }, 400);
  const tsErr = validateIngestTimestamps(body.points);
  if (tsErr) return json({ ok: false, error: tsErr }, 400);

  const deviceId = body.device.slice(0, 64);
  const clientBatchId =
    typeof body.client_batch_id === "string" && body.client_batch_id
      ? body.client_batch_id.slice(0, 128)
      : null;

  return json({ ok: true, ...(await storeMerkleBatch(db, env, deviceId, clientBatchId, body.points)) });
}

// ---- OwnTracks HTTP receiver ---------------------------------------------
// OwnTracks app (HTTP mode) -> private lifelog lane. Location payloads get
// the same Merkle treatment as /ingest: they become heartbeat_log batches
// and heartbeat_points rows (the tracklog). Geofence transitions and
// waypoints become CoT events (interchange layer, not hash-chained).

function otTsToIso(tst) {
  // OwnTracks tst = unix epoch seconds (may be float). Out-of-range =>
  // rejected, never guessed.
  if (typeof tst !== "number" || !Number.isFinite(tst)) return null;
  if (tst < 946684800 || tst > 4102444800) return null; // 2000-01-01 .. 2100-01-01
  return new Date(Math.floor(tst * 1000)).toISOString();
}

function otLocationToPoint(m) {
  const iso = otTsToIso(m.tst);
  if (!iso) return { err: "location needs tst (unix seconds, sane range)" };
  const lat = m.lat, lon = m.lon;
  if (
    typeof lat !== "number" || typeof lon !== "number" ||
    !Number.isFinite(lat) || !Number.isFinite(lon) ||
    lat < -90 || lat > 90 || lon < -180 || lon > 180
  )
    return { err: "location needs lat/lon (finite numbers, valid ranges)" };
  const pt = { ts: iso, lat, lon, provider: "owntracks" };
  if (typeof m.acc === "number" && Number.isFinite(m.acc) && m.acc >= 0)
    pt.accuracy_m = m.acc;
  if (typeof m.tid === "string" && m.tid) pt.tid = m.tid.slice(0, 32);
  if (typeof m.alt === "number" && Number.isFinite(m.alt)) pt.alt_m = m.alt;
  return { point: pt };
}

function otDeviceId(body, tid) {
  // Explicit body.device wins (Zackary's phone is "pixel8" in his lane);
  // otherwise namespace by OwnTracks tracker id.
  if (typeof body.device === "string" && body.device)
    return body.device.slice(0, 64);
  return ("ot:" + (tid || "unknown")).slice(0, 64);
}

async function otDeterministicBatchId(deviceId, points) {
  // D3 dogfood fix (2026-10-07): the old default id baked Date.now() into it,
  // so an OwnTracks app retry (no client_batch_id sent) could NEVER dedupe —
  // every retry appended a duplicate batch. Derive the id from content so
  // retries collapse onto the same client_batch_id (UNIQUE in the log) and
  // return the original {batch_index, batch_root} instead of forking data.
  // Only ts/lat/lon go in the canonical payload (accuracy/alt vary on retry
  // and must not break dedupe).
  const canon = JSON.stringify(points.map((p) => [p.ts, p.lat, p.lon]));
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(deviceId + "\n" + canon));
  return (
    "ot:" +
    Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
      .slice(0, 48)
  );
}

async function handleOwnTracks(request, env) {
  if (!(await hbAuthorized(request, env)))
    return json({ ok: false, error: "unauthorized" }, 401);
  const db = hbDb(env);
  if (!db) return json({ ok: false, error: "d1 not configured" }, 501);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "invalid json" }, 400);
  }
  const t = body && body._type;
  if (t === "lwt")
    return json({ ok: true, ignored: "lwt", tid: String(body.tid || "").slice(0, 32) });

  const locs = [];
  const transitions = [];
  const waypoints = [];
  if (t === "location") locs.push(body);
  else if (t === "locations" && Array.isArray(body.locations))
    for (const m of body.locations) locs.push(m);
  else if (t === "transition") transitions.push(body);
  else if (t === "waypoint") waypoints.push(body);
  else
    return json({ ok: false, error: "unsupported owntracks _type" }, 400);

  const tid =
    (typeof body.tid === "string" && body.tid) ||
    (typeof locs[0]?.tid === "string" && locs[0].tid) ||
    null;
  const deviceId = otDeviceId(body, tid);

  const out = { ok: true, accepted: t, device: deviceId };

  if (locs.length) {
    const points = [];
    for (const m of locs) {
      const conv = otLocationToPoint(m);
      if (conv.err) return json({ ok: false, error: conv.err }, 400);
      points.push(conv.point);
    }
    const err = validatePoints(points);
    if (err) return json({ ok: false, error: err }, 400);
    const clientBatchId =
      typeof body.client_batch_id === "string" && body.client_batch_id
        ? body.client_batch_id.slice(0, 128)
        : await otDeterministicBatchId(deviceId, points);
    Object.assign(
      out,
      await storeMerkleBatch(db, env, deviceId, clientBatchId, points)
    );
    out.points = points.length;
  }

  const now = new Date().toISOString();
  const stmts = [];
  for (const m of transitions) {
    if (m.event !== "enter" && m.event !== "leave")
      return json({ ok: false, error: "transition needs event enter|leave" }, 400);
    const iso = otTsToIso(m.tst);
    if (!iso) return json({ ok: false, error: "transition needs sane tst" }, 400);
    const lat = typeof m.lat === "number" ? m.lat : null;
    const lon = typeof m.lon === "number" ? m.lon : null;
    if (
      (lat !== null && (!Number.isFinite(lat) || lat < -90 || lat > 90)) ||
      (lon !== null && (!Number.isFinite(lon) || lon < -180 || lon > 180))
    )
      return json({ ok: false, error: "transition lat/lon out of range" }, 400);
    const uid = `odin:alert:ot-transition:${deviceId}:${m.event}:${Math.floor(m.tst)}`;
    stmts.push(
      db
        .prepare(
          "INSERT INTO cot_events (uid, type, how, time, start, stale, lat, lon, hae, ce, le, detail, source, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(uid) DO NOTHING"
        )
        .bind(
          uid,
          "a-f-G", // CoT alert slot, per EVENT-SCHEMA.md §alert row
          "m-c",   // the OwnTracks client computed the geofence transition
          iso, iso, null,
          lat, lon, null,
          typeof m.acc === "number" && Number.isFinite(m.acc) ? m.acc : null,
          null,
          JSON.stringify({ odin: { kind: "ot-transition", event: m.event,
            desc: String(m.desc || "").slice(0, 128),
            loc: String(m.loc || "").slice(0, 128), tid: tid || null } }),
          "owntracks",
          now
        )
    );
  }
  for (const m of waypoints) {
    const iso = otTsToIso(m.tst);
    if (!iso) return json({ ok: false, error: "waypoint needs sane tst" }, 400);
    const lat = m.lat, lon = m.lon;
    if (
      typeof lat !== "number" || typeof lon !== "number" ||
      !Number.isFinite(lat) || !Number.isFinite(lon) ||
      lat < -90 || lat > 90 || lon < -180 || lon > 180
    )
      return json({ ok: false, error: "waypoint needs valid lat/lon" }, 400);
    const uid = `odin:place:ot-waypoint:${deviceId}:${Math.floor(m.tst)}`;
    stmts.push(
      db
        .prepare(
          "INSERT INTO cot_events (uid, type, how, time, start, stale, lat, lon, hae, ce, le, detail, source, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(uid) DO NOTHING"
        )
        .bind(
          uid,
          "a-f-G-U-C-I", // the standard's "a place" slot
          "h-g-i-g-o",   // Zackary placed it — human input
          iso, iso, null,
          lat, lon, null,
          typeof m.acc === "number" && Number.isFinite(m.acc) ? m.acc : null,
          null,
          JSON.stringify({ odin: { kind: "ot-waypoint",
            desc: String(m.desc || "").slice(0, 128),
            rad: typeof m.rad === "number" ? m.rad : null, tid: tid || null } }),
          "owntracks",
          now
        )
    );
  }
  if (stmts.length) {
    const res = await db.batch(stmts);
    let stored = 0;
    for (const r of res) stored += (r.meta && r.meta.changes) || 0;
    out.events = transitions.length + waypoints.length;
    out.events_stored = stored;
  }
  return json(out);
}

async function handleRoot(request, env) {
  if (!(await hbAuthorized(request, env)))
    return json({ ok: false, error: "unauthorized" }, 401);
  const db = hbDb(env);
  if (!db) return json({ ok: false, error: "d1 not configured" }, 501);
  // KV pointer is throttled (5 min), so it can lag the D1 tip.
  // Read both, return whichever is fresher. D1 is the source of truth.
  let kvCur = null;
  const kv = env.CTCC_KV || null;
  if (kv) {
    try {
      kvCur = await kv.get(HB_KV_KEY, "json");
    } catch {
      /* fall through to D1 */
    }
  }
  const row = await hbLatestRow(db);
  if (!row && !(kvCur && kvCur.batch_root))
    return json({
      ok: true,
      source: "none",
      batch_index: -1,
      batch_root: null,
      ts: null,
      note: "log empty",
    });
  const kvIdx = kvCur && Number.isInteger(kvCur.batch_index) ? kvCur.batch_index : -1;
  const d1Idx = row ? row.batch_index : -1;
  if (kvIdx >= d1Idx && kvCur && kvCur.batch_root)
    return json({ ok: true, source: "kv", ...kvCur });
  return json({
    ok: true,
    source: "d1",
    batch_index: row.batch_index,
    batch_root: row.batch_root,
    ts: row.ts,
  });
}

async function handleHandshakeGet(request, env) {
  if (!(await hbAuthorized(request, env)))
    return json({ ok: false, error: "unauthorized" }, 401);
  const db = hbDb(env);
  if (!db) return json({ ok: false, error: "d1 not configured" }, 501);
  const url = new URL(request.url);
  const n = Number(url.searchParams.get("batch"));
  if (!Number.isInteger(n) || n < 0)
    return json({ ok: false, error: "batch must be a non-negative integer" }, 400);
  const row = await db
    .prepare(
      "SELECT batch_index, batch_root, prev_root, leaf_hashes, entry_count, ts FROM heartbeat_log WHERE batch_index = ?"
    )
    .bind(n)
    .first();
  if (!row)
    return json({ ok: false, verdict: "unknown", error: "no such batch" }, 404);

  let leaves;
  try {
    leaves = JSON.parse(row.leaf_hashes);
    if (!Array.isArray(leaves)) throw new Error("not an array");
  } catch {
    // Corrupt stored leaf data is tamper evidence, not a server error.
    return json({ ok: true, verdict: "disproven", batch_index: n, reason: "corrupt leaf data" });
  }
  const recomputed = await merkleRoot([row.prev_root, ...leaves]);
  const selfConsistent =
    recomputed.toLowerCase() === String(row.batch_root).toLowerCase();
  let verdict = selfConsistent ? "proven" : "disproven";
  const expect = url.searchParams.get("expect");
  if (expect && String(row.batch_root).toLowerCase() !== expect.toLowerCase())
    verdict = "disproven";

  const out = {
    ok: true,
    verdict,
    batch_index: row.batch_index,
    stored_root: row.batch_root,
    recomputed_root: recomputed,
    self_consistent: selfConsistent,
    entry_count: row.entry_count,
    ts: row.ts,
  };

  const leafParam = url.searchParams.get("leaf");
  if (leafParam !== null) {
    const j = Number(leafParam);
    if (!Number.isInteger(j) || j < 0 || j >= leaves.length)
      return json({ ok: false, error: "leaf out of range" }, 400);
    // Tree position j+1: position 0 is prev_root, entries start at 1.
    const proof = await merkleProof([row.prev_root, ...leaves], j + 1);
    out.leaf = {
      index: j,
      tree_position: j + 1,
      leaf_hash: leaves[j],
      proof,
      note: "verify client-side with verifyProof(leaf_hash, proof, stored_root); tree position 0 = prev_root",
    };
  }
  return json(out);
}

async function handleHandshakePost(request, env) {
  if (!(await hbAuthorized(request, env)))
    return json({ ok: false, error: "unauthorized" }, 401);
  const db = hbDb(env);
  if (!db) return json({ ok: false, error: "d1 not configured" }, 501);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "invalid json" }, 400);
  }
  const n = body.batch_index;
  const entries = body.entries;
  if (!Number.isInteger(n) || n < 0 || !Array.isArray(entries))
    return json({ ok: false, error: "need {batch_index:int, entries:[]}" }, 400);
  const row = await db
    .prepare(
      "SELECT batch_root, prev_root, leaf_hashes, entry_count FROM heartbeat_log WHERE batch_index = ?"
    )
    .bind(n)
    .first();
  if (!row)
    return json({ ok: false, verdict: "unknown", error: "no such batch" }, 404);

  let stored;
  try {
    stored = JSON.parse(row.leaf_hashes);
    if (!Array.isArray(stored)) throw new Error("not an array");
  } catch {
    // Corrupt stored leaf data is tamper evidence, not a server error.
    return json({ ok: true, verdict: "disproven", batch_index: n, reason: "corrupt leaf data" });
  }
  const { leaves: recomputedLeaves, root: recomputedRoot } = await cascadeBatch(
    entries,
    row.prev_root
  );
  let divergent = null;
  const m = Math.min(stored.length, recomputedLeaves.length);
  for (let i = 0; i < m; i++) {
    if (stored[i].toLowerCase() !== recomputedLeaves[i].toLowerCase()) {
      divergent = i;
      break;
    }
  }
  if (divergent === null && stored.length !== recomputedLeaves.length)
    divergent = m; // length mismatch: divergence starts here
  const rootsMatch =
    recomputedRoot.toLowerCase() === String(row.batch_root).toLowerCase();
  const verdict = divergent === null && rootsMatch ? "proven" : "disproven";
  return json({
    ok: true,
    verdict,
    batch_index: n,
    stored_root: row.batch_root,
    recomputed_root: recomputedRoot,
    roots_match: rootsMatch,
    divergent_leaf: divergent, // entry index, or null when proven
    stored_count: stored.length,
    submitted_count: recomputedLeaves.length,
  });
}

/* =====================================================================
 * Heartbeat query layer — live positions for the ODIN map.
 * Same fail-closed secret as ingest. These endpoints expose Zackary's
 * own trail from his own D1; the map unlocks with the heartbeat secret.
 * =================================================================== */

const POS_DEFAULT_LIMIT = 500;
const POS_MAX_LIMIT = 5000;

async function handlePositions(request, env) {
  if (!(await hbAuthorized(request, env)))
    return json({ ok: false, error: "unauthorized" }, 401);
  const db = hbDb(env);
  if (!db) return json({ ok: false, error: "d1 not configured" }, 501);
  const url = new URL(request.url);

  // CoT rendering of the same query layer. The default JSON path below is
  // untouched — byte-identical output when ?format=cot is absent.
  if (url.searchParams.get("format") === "cot")
    return handlePositionsCot(db, url);

  // ?latest=1 -> newest point per device (the ODIN live layer).
  if (url.searchParams.get("latest") === "1") {
    const rows = await db
      .prepare(
        `SELECT p.device_id, p.ts, p.lat, p.lon, p.batch_index FROM heartbeat_points p
         INNER JOIN (SELECT device_id, MAX(ts) AS mts FROM heartbeat_points GROUP BY device_id) m
         ON m.device_id = p.device_id AND m.mts = p.ts`
      )
      .all();
    const pts = rows.results || [];
    return json({ ok: true, count: pts.length, points: pts });
  }

  const device = url.searchParams.get("device");
  const since = url.searchParams.get("since");
  const until = url.searchParams.get("until");
  let limit = parseInt(url.searchParams.get("limit") || String(POS_DEFAULT_LIMIT), 10);
  if (!Number.isFinite(limit) || limit < 1) limit = POS_DEFAULT_LIMIT;
  limit = Math.min(limit, POS_MAX_LIMIT);

  const conds = [];
  const params = [];
  if (device) { conds.push("device_id = ?"); params.push(device); }
  if (since) { conds.push("ts >= ?"); params.push(since); }
  if (until) { conds.push("ts <= ?"); params.push(until); }
  const where = conds.length ? "WHERE " + conds.join(" AND ") : "";
  const rows = await db
    .prepare(
      `SELECT device_id, ts, lat, lon, batch_index FROM heartbeat_points ${where} ORDER BY ts ASC LIMIT ?`
    )
    .bind(...params, limit)
    .all();
  const pts = rows.results || [];
  return json({ ok: true, count: pts.length, points: pts });
}

async function handleDevices(request, env) {
  if (!(await hbAuthorized(request, env)))
    return json({ ok: false, error: "unauthorized" }, 401);
  const db = hbDb(env);
  if (!db) return json({ ok: false, error: "d1 not configured" }, 501);
  const rows = await db
    .prepare(
      "SELECT device_id, MAX(ts) AS last_ts, COUNT(*) AS point_count FROM heartbeat_points GROUP BY device_id ORDER BY last_ts DESC"
    )
    .all();
  return json({ ok: true, devices: rows.results || [] });
}

/* =====================================================================
 * CoT event layer — Cursor on Target as the city's canonical data language.
 * Canonical schema: ../cot/EVENT-SCHEMA.md
 *
 * - GET /positions?format=cot  — positions materialized as CoT events at
 *   read time (zero writes; the APK contract is unchanged).
 * - GET /events                — read generic CoT events (always envelopes).
 * - POST /events               — ingest generic CoT events into the ADD-only
 *   cot_events table, uid-deduped. The Merkle log stays the integrity layer;
 *   CoT is the interchange layer (events are NOT hash-chained).
 * All three are secret-gated (x-heartbeat-secret), fail-closed, like every
 * other heartbeat route. No auth code paths were touched to add them.
 * =================================================================== */

// Position events go stale 10 minutes after `time` — matches the ODIN map's
// ">10min = desaturate" rule, so the client computes freshness from `stale`
// with no server help (EVENT-SCHEMA.md §5).
const COT_POSITION_STALE_MS = 10 * 60 * 1000;
const COT_MAX_EVENTS = 500;
const COT_MAX_DETAIL_BYTES = 65536;
const COT_UID_MAX = 256;
const COT_TYPE_MAX = 64;
const COT_HOW_MAX = 32;
const COT_TS_MAX = 64;
const COT_SOURCE_MAX = 64;
const EV_DEFAULT_LIMIT = 500;
const EV_MAX_LIMIT = 5000;

function sanitizeUidSeg(s) {
  return String(s).replace(/[^a-zA-Z0-9._:-]/g, "_").slice(0, 64);
}

// Materialize one heartbeat_points row as a CoT position event.
// uid = odin:position:{device}:{batch_index}:{point_index} — the PK of
// heartbeat_points, so uids are unique by construction.
function pointToCot(r) {
  const t = String(r.ts);
  const ms = Date.parse(t);
  const stale = Number.isFinite(ms)
    ? new Date(ms + COT_POSITION_STALE_MS).toISOString()
    : null;
  const dev = sanitizeUidSeg(r.device_id);
  return {
    version: "2.0",
    uid: `odin:position:${dev}:${r.batch_index}:${r.point_index}`,
    type: "a-f-G",
    how: "m-g",
    time: t,
    start: t,
    stale,
    point: { lat: r.lat, lon: r.lon, hae: null, ce: null, le: null },
    detail: {
      "odin:kind": "position",
      "odin:source": "heartbeat",
      "odin:device": String(r.device_id),
      "odin:batch_index": r.batch_index,
      "odin:point_index": r.point_index,
    },
    // JSON-only extension, same as cotRowToEvent on the stored path:
    // "Server-added on read" (EVENT-SCHEMA.md §1) — materialized positions
    // get it too, so every read-path event carries meta.
    meta: { source: "heartbeat", received_ts: new Date().toISOString() },
  };
}

async function handlePositionsCot(db, url) {
  // Same filters as the default path; separate queries so the default JSON
  // stays byte-identical (these SELECTs include point_index for uid building).
  if (url.searchParams.get("latest") === "1") {
    const rows = await db
      .prepare(
        `SELECT p.device_id, p.ts, p.lat, p.lon, p.batch_index, p.point_index FROM heartbeat_points p
         INNER JOIN (SELECT device_id, MAX(ts) AS mts FROM heartbeat_points GROUP BY device_id) m
         ON m.device_id = p.device_id AND m.mts = p.ts`
      )
      .all();
    const events = (rows.results || []).map(pointToCot);
    return json({ ok: true, format: "cot", version: "2.0", count: events.length, events });
  }

  const device = url.searchParams.get("device");
  const since = url.searchParams.get("since");
  const until = url.searchParams.get("until");
  let limit = parseInt(url.searchParams.get("limit") || String(POS_DEFAULT_LIMIT), 10);
  if (!Number.isFinite(limit) || limit < 1) limit = POS_DEFAULT_LIMIT;
  limit = Math.min(limit, POS_MAX_LIMIT);

  const conds = [];
  const params = [];
  if (device) { conds.push("device_id = ?"); params.push(device); }
  if (since) { conds.push("ts >= ?"); params.push(since); }
  if (until) { conds.push("ts <= ?"); params.push(until); }
  const where = conds.length ? "WHERE " + conds.join(" AND ") : "";
  const rows = await db
    .prepare(
      `SELECT device_id, ts, lat, lon, batch_index, point_index FROM heartbeat_points ${where} ORDER BY ts ASC LIMIT ?`
    )
    .bind(...params, limit)
    .all();
  const events = (rows.results || []).map(pointToCot);
  return json({ ok: true, format: "cot", version: "2.0", count: events.length, events });
}

function validateCotEvent(e) {
  if (!e || typeof e !== "object" || Array.isArray(e))
    return "event must be an object";
  if (typeof e.uid !== "string" || e.uid.length === 0 || e.uid.length > COT_UID_MAX)
    return "uid: required string (1-" + COT_UID_MAX + ")";
  if (typeof e.type !== "string" || e.type.length === 0 || e.type.length > COT_TYPE_MAX)
    return "type: required string (1-" + COT_TYPE_MAX + "), e.g. a-f-G";
  if (typeof e.time !== "string" || e.time.length === 0 || e.time.length > COT_TS_MAX)
    return "time: required ISO-8601 string (1-" + COT_TS_MAX + ")";
  if (e.how !== undefined && (typeof e.how !== "string" || e.how.length > COT_HOW_MAX))
    return "how: string (max " + COT_HOW_MAX + ")";
  for (const k of ["start", "stale"]) {
    if (
      e[k] !== undefined &&
      e[k] !== null &&
      (typeof e[k] !== "string" || e[k].length === 0 || e[k].length > COT_TS_MAX)
    )
      return k + ": string (1-" + COT_TS_MAX + ")";
  }
  if (e.point !== undefined && e.point !== null) {
    const p = e.point;
    if (typeof p !== "object" || Array.isArray(p)) return "point: object";
    if (typeof p.lat !== "number" || !Number.isFinite(p.lat) || p.lat < -90 || p.lat > 90)
      return "point.lat: finite number in -90..90";
    if (typeof p.lon !== "number" || !Number.isFinite(p.lon) || p.lon < -180 || p.lon > 180)
      return "point.lon: finite number in -180..180";
    for (const k of ["hae", "ce", "le"]) {
      if (
        p[k] !== undefined &&
        p[k] !== null &&
        (typeof p[k] !== "number" || !Number.isFinite(p[k]))
      )
        return "point." + k + ": finite number";
    }
  }
  if (
    e.detail !== undefined &&
    (typeof e.detail !== "object" || e.detail === null || Array.isArray(e.detail))
  )
    return "detail: object";
  if (e.detail && JSON.stringify(e.detail).length > COT_MAX_DETAIL_BYTES)
    return "detail too large (max " + COT_MAX_DETAIL_BYTES + " bytes)";
  if (
    e.source !== undefined &&
    (typeof e.source !== "string" || e.source.length === 0 || e.source.length > COT_SOURCE_MAX)
  )
    return "source: string (1-" + COT_SOURCE_MAX + ")";
  return null;
}

function cotEventToRow(e) {
  const p = e.point || null;
  return {
    uid: String(e.uid).slice(0, COT_UID_MAX),
    type: String(e.type).slice(0, COT_TYPE_MAX),
    how: typeof e.how === "string" ? e.how.slice(0, COT_HOW_MAX) : null,
    time: String(e.time).slice(0, COT_TS_MAX),
    start:
      typeof e.start === "string" && e.start
        ? e.start.slice(0, COT_TS_MAX)
        : String(e.time).slice(0, COT_TS_MAX),
    stale:
      typeof e.stale === "string" && e.stale ? e.stale.slice(0, COT_TS_MAX) : null,
    lat: p ? p.lat : null,
    lon: p ? p.lon : null,
    hae: p && p.hae != null ? p.hae : null,
    ce: p && p.ce != null ? p.ce : null,
    le: p && p.le != null ? p.le : null,
    detail: JSON.stringify(e.detail || {}),
    source:
      typeof e.source === "string" && e.source
        ? e.source.slice(0, COT_SOURCE_MAX)
        : "odin",
  };
}

async function handleEventsPost(request, env) {
  if (!(await hbAuthorized(request, env)))
    return json({ ok: false, error: "unauthorized" }, 401);
  const db = hbDb(env);
  if (!db) return json({ ok: false, error: "d1 not configured" }, 501);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "invalid json" }, 400);
  }
  // Accept {events:[...]} or a single {event:{...}}.
  const events =
    body.events !== undefined
      ? body.events
      : body.event !== undefined
        ? [body.event]
        : null;
  if (!Array.isArray(events) || events.length === 0 || events.length > COT_MAX_EVENTS) {
    return json(
      { ok: false, error: "events: non-empty array, max " + COT_MAX_EVENTS },
      400
    );
  }
  // Bound ingest work: junk-stuffed detail must not burn worker CPU.
  if (JSON.stringify(events).length > 524288) {
    return json({ ok: false, error: "payload too large (max 512KB)" }, 400);
  }
  // Validate ALL events before writing ANY — a bad batch fails whole.
  const rows = [];
  for (let i = 0; i < events.length; i++) {
    const err = validateCotEvent(events[i]);
    if (err) return json({ ok: false, error: "event[" + i + "]: " + err }, 400);
    rows.push(cotEventToRow(events[i]));
  }
  const ts = new Date().toISOString();
  // Atomic batch; ON CONFLICT(uid) DO NOTHING makes re-ingest a no-op.
  // meta.changes tells inserted (1) vs deduped (0) per statement.
  const stmts = rows.map((r) =>
    db
      .prepare(
        "INSERT INTO cot_events (uid, type, how, time, start, stale, lat, lon, hae, ce, le, detail, source, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(uid) DO NOTHING"
      )
      .bind(
        r.uid, r.type, r.how, r.time, r.start, r.stale,
        r.lat, r.lon, r.hae, r.ce, r.le, r.detail, r.source, ts
      )
  );
  const results = await db.batch(stmts);
  const deduped = [];
  let inserted = 0;
  results.forEach((res, i) => {
    const changed =
      res && res.meta && typeof res.meta.changes === "number" ? res.meta.changes : 0;
    if (changed > 0) inserted++;
    else deduped.push(rows[i].uid);
  });
  return json({
    ok: true,
    received: rows.length,
    inserted,
    deduped,
    deduped_count: deduped.length,
    ts,
  });
}

function cotRowToEvent(r) {
  let detail = {};
  try {
    detail = JSON.parse(r.detail || "{}");
    if (typeof detail !== "object" || detail === null) detail = {};
  } catch {
    // Stored by us; corrupt detail is tamper evidence — surface raw, don't 500.
    detail = { "odin:corrupt_detail": String(r.detail).slice(0, 256) };
  }
  return {
    version: "2.0",
    uid: r.uid,
    type: r.type,
    how: r.how,
    time: r.time,
    start: r.start,
    stale: r.stale,
    point:
      r.lat === null || r.lon === null
        ? null
        : { lat: r.lat, lon: r.lon, hae: r.hae, ce: r.ce, le: r.le },
    detail,
    // JSON-only extension: dropped in CoT XML serialization.
    meta: { source: r.source, received_ts: r.ts },
  };
}

async function handleEventsGet(request, env) {
  if (!(await hbAuthorized(request, env)))
    return json({ ok: false, error: "unauthorized" }, 401);
  const db = hbDb(env);
  if (!db) return json({ ok: false, error: "d1 not configured" }, 501);
  const url = new URL(request.url);
  const type = url.searchParams.get("type");
  const typePrefix = url.searchParams.get("type_prefix");
  const source = url.searchParams.get("source");
  const since = url.searchParams.get("since");
  const until = url.searchParams.get("until");
  let limit = parseInt(url.searchParams.get("limit") || String(EV_DEFAULT_LIMIT), 10);
  if (!Number.isFinite(limit) || limit < 1) limit = EV_DEFAULT_LIMIT;
  limit = Math.min(limit, EV_MAX_LIMIT);

  const conds = [];
  const params = [];
  if (type) { conds.push("type = ?"); params.push(type); }
  if (typePrefix) { conds.push("type LIKE ?"); params.push(typePrefix + "%"); }
  if (source) { conds.push("source = ?"); params.push(source); }
  if (since) { conds.push("time >= ?"); params.push(since); }
  if (until) { conds.push("time <= ?"); params.push(until); }
  const where = conds.length ? "WHERE " + conds.join(" AND ") : "";
  const rows = await db
    .prepare(
      "SELECT uid, type, how, time, start, stale, lat, lon, hae, ce, le, detail, source, ts FROM cot_events " +
        where +
        " ORDER BY time ASC LIMIT ?"
    )
    .bind(...params, limit)
    .all();
  const events = (rows.results || []).map(cotRowToEvent);
  return json({ ok: true, format: "cot", version: "2.0", count: events.length, events });
}

/* ===================================================================
 * PonyTrack GPS ingest — POST /ingest/gps
 * The phone pushes; nothing polls the phone. Points queue in gps_points;
 * the VM tracker drains them into bike.db (replaces device.invoke polling).
 * Schema mirror: ../ponytrack/proto/ponytrack.proto (LocationUpdate).
 * =================================================================== */

const GPS_MAX_POINTS = 500;

async function gpsAuthorized(request, env) {
  const url = new URL(request.url);
  const got = request.headers.get("x-gps-secret") || url.searchParams.get("key") || "";
  const want = env.GPS_INGEST_SECRET || "";
  // Fail closed: no configured secret => deny everything.
  return timingSafeEqual(got, want);
}

async function gpsPointHash(deviceId, p) {
  const canon = JSON.stringify([
    deviceId, p.ts, p.lat, p.lon,
    p.acc ?? null, p.speed ?? null, p.ride_id ?? null,
  ]);
  const digest = await crypto.subtle.digest("SHA-256", enc.encode("gps:" + canon));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// OwnTracks -> PonyTrack point. tst is unix seconds.
function otToGpsPoint(m) {
  const lat = Number(m.lat), lon = Number(m.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return { err: "bad lat/lon" };
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return { err: "lat/lon out of range" };
  const tst = Number(m.tst);
  const ts = Number.isFinite(tst) ? new Date(tst * 1000).toISOString() : new Date().toISOString();
  return { point: {
    ts,
    lat, lon,
    acc: Number.isFinite(Number(m.acc)) ? Number(m.acc) : null,
    speed: Number.isFinite(Number(m.vel)) ? Number(m.vel) : null,
  }};
}

async function handleGpsIngest(request, env) {
  if (!(await gpsAuthorized(request, env)))
    return json({ ok: false, error: "unauthorized" }, 401);
  const db = hbDb(env);
  if (!db) return json({ ok: false, error: "d1 not configured" }, 501);

  let body;
  try { body = await request.json(); }
  catch { return json({ ok: false, error: "invalid json" }, 400); }

  const deviceId = typeof body.device_id === "string" ? body.device_id.slice(0, 64)
    : typeof body.tid === "string" ? ("ot-" + body.tid.slice(0, 32)) : "unknown";
  const rideId = typeof body.ride_id === "string" ? body.ride_id.slice(0, 64) : null;

  const raw = [];
  if (body._type === "location") raw.push(body);
  else if (body._type === "locations" && Array.isArray(body.locations)) raw.push(...body.locations);
  else if (Array.isArray(body.points)) raw.push(...body.points);
  else if (typeof body.lat === "number" && typeof body.lon === "number") raw.push(body);
  else return json({ ok: false, error: "no points: send {points:[{ts,lat,lon,acc?,speed?}]} or OwnTracks location" }, 400);

  if (raw.length === 0 || raw.length > GPS_MAX_POINTS)
    return json({ ok: false, error: "points must be 1.." + GPS_MAX_POINTS }, 400);
  if (JSON.stringify(raw).length > 524288)
    return json({ ok: false, error: "batch too large (max 512KB)" }, 400);

  const points = [];
  for (const m of raw) {
    let p;
    if (m._type === "location" || typeof m.tst === "number") {
      const c = otToGpsPoint(m);
      if (c.err) return json({ ok: false, error: c.err }, 400);
      p = c.point;
    } else {
      if (typeof m.ts !== "string" || !m.ts || m.ts.length > 128 ||
          typeof m.lat !== "number" || typeof m.lon !== "number" ||
          !Number.isFinite(m.lat) || !Number.isFinite(m.lon) ||
          m.lat < -90 || m.lat > 90 || m.lon < -180 || m.lon > 180)
        return json({ ok: false, error: "each point needs ts (string), lat/lon (finite, valid range)" }, 400);
      p = {
        ts: m.ts,
        lat: m.lat, lon: m.lon,
        acc: typeof m.acc === "number" && Number.isFinite(m.acc) ? m.acc : null,
        speed: typeof m.speed === "number" && Number.isFinite(m.speed) ? m.speed : null,
      };
    }
    points.push(p);
  }

  const receivedAt = new Date().toISOString();
  // Write-only: INSERT OR IGNORE on the UNIQUE payload_hash. No SELECTs —
  // D1 free-tier row reads are a scarce daily budget; dedupe happens in
  // the constraint, not in a read.
  const stmts = [];
  for (const p of points) {
    const h = await gpsPointHash(deviceId, { ...p, ride_id: rideId });
    stmts.push(
      db.prepare(
        "INSERT OR IGNORE INTO gps_points (device_id, ride_id, ts, lat, lon, acc, speed, payload_hash, received_at, drained) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)"
      ).bind(deviceId, rideId, p.ts, p.lat, p.lon, p.acc, p.speed, h, receivedAt)
    );
  }
  if (stmts.length) await db.batch(stmts);
  // Live queue: D1 is the durable log, KV is the live drain (D1 reads are
  // quota-capped; KV gives 100k reads/day). One KV write per batch, 1h TTL.
  // Key sorts lexicographically by time so the drain can watermark.
  if (env.CTCC_KV && points.length) {
    const bhash = await gpsPointHash(deviceId, { batch: points.map((p) => [p.ts, p.lat, p.lon]) });
    const k = "gpsq:" + receivedAt.replace(/[^0-9]/g, "").slice(0, 14) + ":" + bhash.slice(0, 12);
    await env.CTCC_KV.put(k, JSON.stringify({ device_id: deviceId, ride_id: rideId, points }), { expirationTtl: 3600 });
  }
  // accepted is optimistic: OR IGNORE dedupes on payload_hash server-side.
  return json({ ok: true, accepted: stmts.length, device: deviceId, ride_id: rideId });
}

async function handleGpsDrain(request, env) {
  const url = new URL(request.url);
  const got = url.searchParams.get("key") || request.headers.get("x-gps-secret") || "";
  if (!timingSafeEqual(got, env.GPS_INGEST_SECRET || ""))
    return json({ ok: false, error: "unauthorized" }, 401);
  const kv = env.CTCC_KV;
  if (!kv) return json({ ok: false, error: "kv not configured" }, 501);
  const limit = Math.min(parseInt(url.searchParams.get("limit") || "100", 10) || 100, 1000);
  const listed = await kv.list({ prefix: "gpsq:", limit });
  const batches = {};
  for (const k of listed.keys) {
    const v = await kv.get(k.name);
    if (v) { try { batches[k.name] = JSON.parse(v); } catch {} }
  }
  return json({ ok: true, count: listed.keys.length, batches,
                cursor: listed.cursor || null, list_complete: listed.list_complete });
}
