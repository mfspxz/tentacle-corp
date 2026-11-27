/**
 * End-to-end test of the heartbeat ingest worker with fake D1 + KV.
 * Exercises the REAL worker.js fetch handler and the REAL merkle.js
 * crypto (WebCrypto) — no mocks in the crypto path.
 *
 * Run: node test-ingest.mjs
 */
import worker from "../worker/worker.js";
import {
  GENESIS_PREV_ROOT_HEX,
  cascadeBatch,
  verifyProof,
} from "./merkle.js";

let failures = 0;
function check(name, cond, extra = "") {
  console.log((cond ? "PASS" : "FAIL") + "  " + name + (extra ? "  (" + extra + ")" : ""));
  if (!cond) failures++;
}

// ---- Fake D1 ------------------------------------------------------------
function fakeD1() {
  const rows = [];
  const points = [];
  const events = []; // cot_events store
  function execRun(sql, params) {
    if (sql.includes("INSERT INTO cot_events")) {
      const [uid, type, how, time, start, stale, lat, lon, hae, ce, le, detail, source, ts] = params;
      // ON CONFLICT(uid) DO NOTHING — re-ingest is a no-op, meta.changes = 0.
      if (events.some((e) => e.uid === uid))
        return { success: true, meta: { changes: 0 } };
      events.push({ uid, type, how, time, start, stale, lat, lon, hae, ce, le, detail, source, ts });
      return { success: true, meta: { changes: 1 } };
    }
    if (sql.includes("INSERT INTO heartbeat_log")) {
      const [batch_index, device_id, leaf_hashes, batch_root, prev_root, entry_count, client_batch_id, ts] = params;
      if (rows.some((r) => r.batch_index === batch_index))
        throw new Error("UNIQUE constraint failed: batch_index");
      if (client_batch_id && rows.some((r) => r.client_batch_id === client_batch_id))
        throw new Error("UNIQUE constraint failed: client_batch_id");
      rows.push({ batch_index, device_id, leaf_hashes, batch_root, prev_root, entry_count, client_batch_id, ts });
      return { success: true };
    }
    if (sql.includes("INSERT INTO heartbeat_points")) {
      const [batch_index, point_index, device_id, ts, lat, lon] = params;
      if (points.some((p) => p.batch_index === batch_index && p.point_index === point_index))
        throw new Error("UNIQUE constraint failed: heartbeat_points pk");
      points.push({ batch_index, point_index, device_id, ts, lat, lon });
      return { success: true };
    }
    throw new Error("fakeD1.run: unhandled query: " + sql);
  }
  return {
    _rows: rows,
    _points: points,
    _events: events,
    async batch(stmts) {
      // D1 batch is atomic: snapshot, apply all, roll back on any failure.
      const rowsLen = rows.length, ptsLen = points.length, evLen = events.length;
      const out = [];
      try {
        for (const s of stmts) out.push(execRun(s._sql, s._params));
      } catch (e) {
        rows.length = rowsLen; points.length = ptsLen; events.length = evLen;
        throw e;
      }
      return out;
    },
    prepare(sql) {
      const q = {
        _sql: sql,
        _params: [],
        bind(...p) { q._params = p; return q; },
        async first() {
          if (sql.includes("ORDER BY batch_index DESC"))
            return rows.length ? { ...rows[rows.length - 1] } : null;
          if (sql.includes("WHERE client_batch_id = ?")) {
            const r = rows.find((r) => r.client_batch_id === q._params[0]);
            return r ? { ...r } : null;
          }
          if (sql.includes("WHERE batch_index = ?")) {
            const r = rows.find((r) => r.batch_index === q._params[0]);
            return r ? { ...r } : null;
          }
          throw new Error("fakeD1.first: unhandled query: " + sql);
        },
        async run() { return execRun(sql, q._params); },
        async all() {
          if (sql.includes("FROM cot_events")) {
            let evs = events.map((e) => ({ ...e }));
            const where = sql.split("WHERE")[1];
            if (where) {
              const clauses = where.split("ORDER BY")[0];
              let pi = 0;
              for (const c of clauses.split("AND")) {
                const v = q._params[pi++];
                if (c.includes("type LIKE ?")) {
                  const prefix = String(v).replace(/%$/, "");
                  evs = evs.filter((e) => e.type.startsWith(prefix));
                }
                else if (c.includes("type = ?")) evs = evs.filter((e) => e.type === v);
                else if (c.includes("source = ?")) evs = evs.filter((e) => e.source === v);
                else if (c.includes("time >= ?")) evs = evs.filter((e) => e.time >= v);
                else if (c.includes("time <= ?")) evs = evs.filter((e) => e.time <= v);
              }
            }
            // ORDER BY + LIMIT always apply (real D1 behavior), even with no WHERE.
            const lim = q._params[q._params.length - 1];
            evs.sort((a, b) => (a.time < b.time ? -1 : 1));
            evs = evs.slice(0, lim);
            return { results: evs };
          }
          if (sql.includes("FROM heartbeat_points")) {
            let pts = points.map((p) => ({ ...p }));
            const where = sql.split("WHERE")[1];
            if (where) {
              const clauses = where.split("ORDER BY")[0];
              let pi = 0;
              for (const c of clauses.split("AND")) {
                const v = q._params[pi++];
                if (c.includes("device_id = ?")) pts = pts.filter((p) => p.device_id === v);
                else if (c.includes("ts >= ?")) pts = pts.filter((p) => p.ts >= v);
                else if (c.includes("ts <= ?")) pts = pts.filter((p) => p.ts <= v);
              }
              // last param is LIMIT
              const lim = q._params[q._params.length - 1];
              pts.sort((a, b) => (a.ts < b.ts ? -1 : 1));
              pts = pts.slice(0, lim);
            } else if (sql.includes("MAX(ts)")) {
              // latest-per-device or devices summary
              const byDev = new Map();
              for (const p of pts) {
                const cur = byDev.get(p.device_id);
                if (!cur || p.ts > cur.mts) byDev.set(p.device_id, { mts: p.ts });
              }
              if (sql.includes("INNER JOIN")) {
                // Faithful to real D1: only selected columns come back.
                const withIdx = sql.includes("point_index");
                pts = pts.filter((p) => byDev.get(p.device_id).mts === p.ts)
                  .map((p) => withIdx
                    ? { device_id: p.device_id, ts: p.ts, lat: p.lat, lon: p.lon, batch_index: p.batch_index, point_index: p.point_index }
                    : { device_id: p.device_id, ts: p.ts, lat: p.lat, lon: p.lon, batch_index: p.batch_index });
              } else {
                pts = [...byDev.entries()].map(([device_id, v]) => ({
                  device_id, last_ts: v.mts,
                  point_count: points.filter((p) => p.device_id === device_id).length,
                }));
              }
            }
            // Faithful to real D1: queries that don't select point_index
            // don't return it (the default /positions contract is column-exact).
            if (!sql.includes("point_index"))
              pts = pts.map(({ point_index, ...rest }) => rest);
            return { results: pts };
          }
          return { results: rows.map((r) => ({ ...r })) };
        },
      };
      return q;
    },
  };
}

// ---- Fake KV ------------------------------------------------------------
function fakeKV() {
  const m = new Map();
  let writes = 0;
  return {
    _writes: () => writes,
    async get(k, type) {
      const v = m.get(k);
      if (v === undefined) return null;
      return type === "json" ? JSON.parse(v) : v;
    },
    async put(k, v) { writes++; m.set(k, String(v)); },
  };
}

const SECRET = "test-secret-abc123";
const db = fakeD1();
const kv = fakeKV();
const env = { HEARTBEAT_SECRET: SECRET, HEARTBEAT_DB: db, CTCC_KV: kv };
const BASE = "https://hb.test";

async function call(method, path, { secret = SECRET, body = null } = {}) {
  const headers = {};
  if (secret !== null) headers["x-heartbeat-secret"] = secret;
  if (body !== null) headers["content-type"] = "application/json";
  const req = new Request(BASE + path, {
    method,
    headers,
    body: body === null ? null : JSON.stringify(body),
  });
  const res = await worker.fetch(req, env, {});
  return { status: res.status, json: await res.json() };
}

const pts = (n, lat0) =>
  Array.from({ length: n }, (_, i) => ({
    ts: `2026-10-06T02:${String(40 + i).padStart(2, "0")}:00Z`,
    lat: lat0 + i * 0.0001,
    lon: -122.911 - i * 0.0001,
    accuracy_m: 8.5,
    provider: "gps",
  }));

// 1. fail-closed auth
{
  const r = await call("POST", "/ingest", { secret: "wrong", body: { points: pts(1, 49.2) } });
  check("bad secret -> 401", r.status === 401 && r.json.error === "unauthorized");
  const r2 = await call("POST", "/ingest", { secret: null, body: { points: pts(1, 49.2) } });
  check("missing secret -> 401", r2.status === 401);
  const r3 = await call("GET", "/root", { secret: "wrong" });
  check("bad secret on /root -> 401", r3.status === 401);
}

// 2. validation
{
  const r = await call("POST", "/ingest", { body: { points: [] } });
  check("empty points -> 400", r.status === 400);
  const r2 = await call("POST", "/ingest", { body: { points: [{ ts: "x" }] } });
  check("bad point shape -> 400", r2.status === 400);
}

// 3. ingest batch 0 (genesis) + batch 1 (cascade)
let b0, b1;
{
  const e0 = pts(2, 49.2);
  const r0 = await call("POST", "/ingest", { body: { device: "pixel8", app: "heartbeat-v1", points: e0, client_batch_id: "cb-0" } });
  check("ingest batch 0 -> 200", r0.status === 200 && r0.json.ok === true, JSON.stringify(r0.json).slice(0, 120));
  check("batch 0 index 0, genesis prev", r0.json.batch_index === 0 && r0.json.prev_root === GENESIS_PREV_ROOT_HEX);
  const local0 = await cascadeBatch(e0, GENESIS_PREV_ROOT_HEX);
  check("batch 0 root matches independent recompute", r0.json.batch_root === local0.root);
  b0 = r0.json;

  const e1 = pts(3, 49.3);
  const r1 = await call("POST", "/ingest", { body: { device: "pixel8", points: e1, client_batch_id: "cb-1" } });
  check("ingest batch 1 -> 200", r1.status === 200 && r1.json.batch_index === 1);
  check("batch 1 prev_root == batch 0 root (cascade)", r1.json.prev_root === b0.batch_root);
  const local1 = await cascadeBatch(e1, b0.batch_root);
  check("batch 1 root matches independent recompute", r1.json.batch_root === local1.root);
  b1 = r1.json;
}

// 4. idempotency
{
  const r = await call("POST", "/ingest", { body: { device: "pixel8", points: pts(2, 49.2), client_batch_id: "cb-0" } });
  check("duplicate client_batch_id -> deduped, same index", r.json.deduped === true && r.json.batch_index === 0 && r.json.batch_root === b0.batch_root);
  check("no extra row written", db._rows.length === 2);
}

// 5. KV throttle: rapid ingests should not spam KV writes
{
  check("KV writes throttled (<=1 after 2 rapid batches)", kv._writes() <= 1, "writes=" + kv._writes());
}

// 6. GET /root
{
  const r = await call("GET", "/root");
  check("/root returns latest", r.status === 200 && r.json.batch_index === 1 && r.json.batch_root === b1.batch_root, "source=" + r.json.source);
}

// 7. GET /handshake self-consistency + inclusion proof
{
  const r = await call("GET", "/handshake?batch=0");
  check("handshake batch 0 -> proven", r.json.verdict === "proven" && r.json.self_consistent === true);
  const r2 = await call("GET", "/handshake?batch=0&expect=" + b0.batch_root);
  check("handshake with matching expect -> proven", r2.json.verdict === "proven");
  const r3 = await call("GET", "/handshake?batch=0&expect=" + "ff".repeat(32));
  check("handshake with wrong expect -> disproven", r3.json.verdict === "disproven");
  const r4 = await call("GET", "/handshake?batch=0&leaf=1");
  const okProof = await verifyProof(r4.json.leaf.proof ? r4.json.leaf.leaf_hash : "", r4.json.leaf.proof, b0.batch_root);
  check("inclusion proof for leaf 1 verifies", r4.json.leaf.tree_position === 2 && okProof === true);
  const r5 = await call("GET", "/handshake?batch=99");
  check("unknown batch -> 404 unknown", r5.status === 404 && r5.json.verdict === "unknown");
}

// 8. POST /handshake: correct entries -> proven; tampered -> disproven + divergent leaf
{
  const e0 = pts(2, 49.2);
  const r = await call("POST", "/handshake", { body: { batch_index: 0, entries: e0 } });
  check("challenge with correct entries -> proven", r.json.verdict === "proven" && r.json.divergent_leaf === null);
  const tampered = pts(2, 49.2);
  tampered[1] = { ...tampered[1], lat: 0.0 }; // lie about one point
  const r2 = await call("POST", "/handshake", { body: { batch_index: 0, entries: tampered } });
  check("challenge with tampered entry -> disproven", r2.json.verdict === "disproven");
  check("divergent leaf identified as index 1", r2.json.divergent_leaf === 1, "got=" + r2.json.divergent_leaf);
  const r3 = await call("POST", "/handshake", { body: { batch_index: 77, entries: e0 } });
  check("challenge unknown batch -> unknown", r3.json.verdict === "unknown");
}

// 9. chain walk: every stored row's prev_root links to the previous root
{
  let linked = true;
  for (let i = 1; i < db._rows.length; i++) {
    if (db._rows[i].prev_root !== db._rows[i - 1].batch_root) linked = false;
  }
  check("full chain links (prev_root[i] == root[i-1])", linked);
}

// 10. device-side chain + root handshake (device keeps its own cascade)
{
  const devEntries0 = pts(2, 49.5);
  const dev0 = await cascadeBatch(devEntries0, GENESIS_PREV_ROOT_HEX);
  // device syncs to a fresh session: batch indices continue the cloud chain
  const tip = await call("GET", "/root");
  const devRoot0 = await cascadeBatch(devEntries0, tip.json.batch_root);
  const r0 = await call("POST", "/ingest", { body: { device: "pixel8", points: devEntries0, client_batch_id: "dev-0" } });
  check("device batch root == cloud batch root", r0.json.batch_root === devRoot0.root);
  const devEntries1 = pts(1, 49.6);
  const devRoot1 = await cascadeBatch(devEntries1, devRoot0.root);
  const r1 = await call("POST", "/ingest", { body: { device: "pixel8", points: devEntries1, client_batch_id: "dev-1" } });
  check("device batch 2 root == cloud batch 2 root", r1.json.batch_root === devRoot1.root);
  // handshake: compare roots — match = confirmed
  const root = await call("GET", "/root");
  check("handshake: cloud latest root == device latest root (confirmed)", root.json.batch_root === devRoot1.root, "source=" + root.json.source);
  const hs = await call("GET", "/handshake?batch=" + r1.json.batch_index + "&expect=" + devRoot1.root);
  check("handshake batch expect=device root -> proven", hs.json.verdict === "proven");
  var DEV = { e0: devEntries0, e1: devEntries1, root1: devRoot1, batch1: r1.json.batch_index };
}

// 11. server-side tamper: corrupt a stored leaf -> handshake flags it, walk pinpoints it
{
  const row = db._rows.find((r) => r.batch_index === DEV.batch1);
  const leaves = JSON.parse(row.leaf_hashes);
  leaves[0] = "aa".repeat(32); // corrupt one stored leaf (storage fault / tamper)
  row.leaf_hashes = JSON.stringify(leaves);

  const hs = await call("GET", "/handshake?batch=" + DEV.batch1);
  check("tampered batch -> disproven", hs.json.verdict === "disproven" && hs.json.self_consistent === false);

  // device re-sends its correct entries -> challenge names the divergent leaf
  const ch = await call("POST", "/handshake", { body: { batch_index: DEV.batch1, entries: DEV.e1 } });
  check("challenge names divergent leaf 0", ch.json.verdict === "disproven" && ch.json.divergent_leaf === 0, "got=" + ch.json.divergent_leaf);

  // walk: fetch each leaf from the cloud, compare against the device's own leaves
  const prevRow = db._rows.find((r) => r.batch_index === DEV.batch1 - 1);
  const devLeaves = (await cascadeBatch(DEV.e1, prevRow.batch_root)).leaves;
  let divergentPos = -1;
  for (let j = 0; j < devLeaves.length; j++) {
    const lr = await call("GET", "/handshake?batch=" + DEV.batch1 + "&leaf=" + j);
    const proofOk = await verifyProof(lr.json.leaf.leaf_hash, lr.json.leaf.proof, row.batch_root);
    if (lr.json.leaf.leaf_hash.toLowerCase() !== devLeaves[j].toLowerCase() || !proofOk) { divergentPos = j; break; }
  }
  check("tree walk pinpoints divergent leaf 0", divergentPos === 0, "got=" + divergentPos);
}

// 12. query layer: /positions and /devices (ODIN map)
{
  const r401 = await call("GET", "/positions", { secret: "wrong" });
  check("bad secret on /positions -> 401", r401.status === 401);
  const r401b = await call("GET", "/devices", { secret: null });
  check("missing secret on /devices -> 401", r401b.status === 401);

  const all = await call("GET", "/positions?limit=100");
  check("/positions returns all ingested points", all.status === 200 && all.json.ok === true && all.json.count === db._points.length, "count=" + all.json.count);
  check("points carry lat/lon/ts", all.json.points.every((p) => typeof p.lat === "number" && typeof p.lon === "number" && typeof p.ts === "string"));

  const one = await call("GET", "/positions?device=pixel8&limit=2");
  check("device filter + limit", one.json.count === 2 && one.json.points.every((p) => p.device_id === "pixel8"));

  const mid = all.json.points[Math.floor(all.json.points.length / 2)].ts;
  const win = await call("GET", "/positions?since=" + encodeURIComponent(mid));
  check("since filter", win.json.points.every((p) => p.ts >= mid) && win.json.count < all.json.count);

  const latest = await call("GET", "/positions?latest=1");
  const devs = new Set(all.json.points.map((p) => p.device_id));
  check("latest=1 -> one point per device", latest.json.count === devs.size, "got=" + latest.json.count);

  const dev = await call("GET", "/devices");
  check("/devices lists devices with counts", dev.json.devices.length === devs.size && dev.json.devices.every((d) => d.point_count > 0 && typeof d.last_ts === "string"));
}

// 13. adversarial hardening (red-team additions)
{
  // out-of-range coordinates -> 400
  const rOor = await call("POST", "/ingest", { body: { device: "pixel8", points: [{ ts: "2026-10-06T04:00:00Z", lat: 999, lon: -122.9 }], client_batch_id: "adv-oor" } });
  check("lat=999 -> 400", rOor.status === 400);
  const rOor2 = await call("POST", "/ingest", { body: { device: "pixel8", points: [{ ts: "2026-10-06T04:00:00Z", lat: 49.2, lon: -999 }], client_batch_id: "adv-oor2" } });
  check("lon=-999 -> 400", rOor2.status === 400);
  // boundary values still accepted
  const rEdge = await call("POST", "/ingest", { body: { device: "pixel8", points: [{ ts: "2026-10-06T04:00:00Z", lat: 90, lon: 180 }], client_batch_id: "adv-edge" } });
  check("lat=90/lon=180 -> 200", rEdge.status === 200 && rEdge.json.ok === true);

  // oversized / empty ts -> 400
  const rTs = await call("POST", "/ingest", { body: { device: "pixel8", points: [{ ts: "x".repeat(200), lat: 49.2, lon: -122.9 }], client_batch_id: "adv-ts" } });
  check("oversized ts -> 400", rTs.status === 400);
  const rTs2 = await call("POST", "/ingest", { body: { device: "pixel8", points: [{ ts: "", lat: 49.2, lon: -122.9 }], client_batch_id: "adv-ts2" } });
  check("empty ts -> 400", rTs2.status === 400);

  // junk-stuffed batch over 512KB -> 400 (CPU-bloat guard)
  const junk = Array.from({ length: 200 }, () => ({ ts: "2026-10-06T04:00:00Z", lat: 49.2, lon: -122.9, junk: "y".repeat(4000) }));
  const rJunk = await call("POST", "/ingest", { body: { device: "pixel8", points: junk, client_batch_id: "adv-junk" } });
  check("junk-stuffed batch >512KB -> 400", rJunk.status === 400);

  // small junk fields within budget: ingested, hashed as sent (documented)
  const tip = await call("GET", "/root");
  const smallJunk = [{ ts: "2026-10-06T04:00:00Z", lat: 49.2, lon: -122.9, note: "hi" }];
  const rJunkOk = await call("POST", "/ingest", { body: { device: "pixel8", points: smallJunk, client_batch_id: "adv-junk-ok" } });
  const localJunk = await cascadeBatch(smallJunk, tip.json.batch_root);
  check("small junk fields -> 200, root matches recompute", rJunkOk.status === 200 && rJunkOk.json.batch_root === localJunk.root);

  // corrupt stored leaf data -> disproven (not 500), on both handshake endpoints
  const row0 = db._rows.find((r) => r.batch_index === 0);
  const saved = row0.leaf_hashes;
  row0.leaf_hashes = "not-json{{{";
  const h1 = await call("GET", "/handshake?batch=0");
  check("corrupt leaf_hashes GET -> disproven", h1.json.verdict === "disproven" && h1.json.reason === "corrupt leaf data", "status=" + h1.status);
  const h2 = await call("POST", "/handshake", { body: { batch_index: 0, entries: pts(2, 49.2) } });
  check("corrupt leaf_hashes POST -> disproven", h2.json.verdict === "disproven", "status=" + h2.status);
  row0.leaf_hashes = saved;
  const h3 = await call("GET", "/handshake?batch=0");
  check("restored leaf data -> proven again", h3.json.verdict === "proven");
}

// 14. CoT event layer (canonical schema: ../cot/EVENT-SCHEMA.md)
{
  // 401s on all new routes
  const c401 = await call("GET", "/positions?format=cot", { secret: "wrong" });
  check("bad secret on /positions?format=cot -> 401", c401.status === 401);
  const e401 = await call("POST", "/events", { secret: "wrong", body: { events: [] } });
  check("bad secret on POST /events -> 401", e401.status === 401);
  const g401 = await call("GET", "/events", { secret: null });
  check("missing secret on GET /events -> 401", g401.status === 401);

  // default /positions contract unchanged: no CoT keys, no point_index
  const def = await call("GET", "/positions?limit=2");
  check("default /positions has no CoT envelope keys", def.json.format === undefined && def.json.events === undefined);
  check("default /positions points carry no point_index", def.json.points.every((p) => !("point_index" in p)));
  const defLatest = await call("GET", "/positions?latest=1");
  check("default latest=1 points carry no point_index", defLatest.json.points.every((p) => !("point_index" in p)));

  // ?format=cot latest=1
  const cotLatest = await call("GET", "/positions?format=cot&latest=1");
  check("format=cot latest -> 200 + cot envelope", cotLatest.status === 200 && cotLatest.json.format === "cot" && cotLatest.json.version === "2.0");
  const ev0 = cotLatest.json.events[0];
  check("CoT position event shape", !!ev0 && ev0.version === "2.0" && ev0.type === "a-f-G" && ev0.how === "m-g" && typeof ev0.uid === "string" && ev0.uid.startsWith("odin:position:"));
  check("CoT stale = time + 10min", !!ev0 && Date.parse(ev0.stale) - Date.parse(ev0.time) === 10 * 60 * 1000);
  check("CoT point + detail provenance", !!ev0 && typeof ev0.point.lat === "number" && typeof ev0.point.lon === "number" && ev0.detail["odin:kind"] === "position" && typeof ev0.detail["odin:batch_index"] === "number" && typeof ev0.detail["odin:point_index"] === "number");
  const uids = new Set(cotLatest.json.events.map((e) => e.uid));
  check("CoT uids unique per event", uids.size === cotLatest.json.events.length);

  // ?format=cot windowed
  const cotWin = await call("GET", "/positions?format=cot&device=pixel8&limit=3");
  check("format=cot windowed respects device+limit", cotWin.json.count === 3 && cotWin.json.events.every((e) => e.detail["odin:device"] === "pixel8"));

  // POST /events: visit + build (lifelog + wave writers)
  const visit = {
    version: "2.0", uid: "odin:visit:pixel8:visit-001", type: "a-f-G-U-C-I", how: "m-c",
    time: "2026-10-06T04:10:00Z",
    point: { lat: 49.28, lon: -123.12 },
    detail: { "odin:kind": "visit", "odin:visit_id": "visit-001", "odin:dwell_s": 600 },
    source: "lifelog",
  };
  const build = {
    uid: "odin:build:ctcc-router:v42", type: "a-u-G", time: "2026-10-06T04:11:00Z",
    detail: { "odin:kind": "build", "odin:service": "ctcc-router", "odin:version": "v42" },
    source: "wave",
  };
  const post = await call("POST", "/events", { body: { events: [visit, build] } });
  check("POST /events inserts 2", post.status === 200 && post.json.ok === true && post.json.received === 2 && post.json.inserted === 2);

  // duplicate uid -> deduped, not forked
  const dup = await call("POST", "/events", { body: { events: [visit] } });
  check("duplicate uid deduped (no fork)", dup.json.inserted === 0 && dup.json.deduped_count === 1 && dup.json.deduped[0] === visit.uid);

  // single {event:{}} form
  const single = await call("POST", "/events", { body: { event: { uid: "odin:audit:run-9:0", type: "a-u-G", time: "2026-10-06T04:12:00Z", detail: { "odin:kind": "audit", "odin:verdict": "proven" }, source: "wave" } } });
  check("single event form accepted", single.json.inserted === 1);

  // validation failures: bad batch fails whole
  const bad1 = await call("POST", "/events", { body: { events: [{ type: "a-f-G", time: "2026-10-06T04:00:00Z" }] } });
  check("missing uid -> 400", bad1.status === 400);
  const bad2 = await call("POST", "/events", { body: { events: [{ uid: "x", type: "a-f-G", time: "2026-10-06T04:00:00Z", point: { lat: 999, lon: 0 } }] } });
  check("lat=999 in event -> 400", bad2.status === 400);
  const bad3 = await call("POST", "/events", { body: { events: [] } });
  check("empty events array -> 400", bad3.status === 400);

  // GET /events: read-back, filters, round-trip fidelity
  const allEv = await call("GET", "/events");
  check("GET /events returns CoT envelopes", allEv.json.format === "cot" && allEv.json.version === "2.0" && allEv.json.count === 3);
  const rt = allEv.json.events.find((e) => e.uid === visit.uid);
  check("round-trip preserves event", !!rt && rt.type === visit.type && rt.time === visit.time && rt.start === visit.time && rt.point.lat === 49.28 && rt.point.hae === null && rt.detail["odin:dwell_s"] === 600 && rt.meta.source === "lifelog");
  const rtBuild = allEv.json.events.find((e) => e.uid === build.uid);
  check("non-geo event has point:null", !!rtBuild && rtBuild.point === null);
  const byType = await call("GET", "/events?type=a-f-G-U-C-I");
  check("type filter", byType.json.count === 1 && byType.json.events[0].uid === visit.uid);
  const bySrc = await call("GET", "/events?source=wave");
  check("source filter", bySrc.json.count === 2);
  const byPrefix = await call("GET", "/events?type_prefix=a-u-G");
  check("type_prefix filter", byPrefix.json.count === 2);
  const winEv = await call("GET", "/events?since=2026-10-06T04:10:30Z");
  check("since filter", winEv.json.count === 2 && winEv.json.events.every((e) => e.time >= "2026-10-06T04:10:30Z"));
  const limEv = await call("GET", "/events?limit=1");
  check("limit respected", limEv.json.count === 1);
}

// ---- OwnTracks HTTP receiver (/ot) ----
{
  // single location message -> Merkle batch + heartbeat_points rows
  const loc1 = { _type: "location", lat: 49.2041, lon: -122.9113, tst: 1728230400, acc: 12, tid: "JT", alt: 5 };
  const r1 = await call("POST", "/ot", { body: loc1 });
  check("ot location -> 200", r1.status === 200 && r1.json.ok === true);
  check("ot location writes tracklog points", r1.json.points === 1 && r1.json.batch_index >= 0 && !!r1.json.batch_root);
  check("ot device namespaced by tid", r1.json.device === "ot:JT");
  const pts1 = db._points.filter((p) => p.device_id === "ot:JT");
  check("ot points row in heartbeat_points", pts1.length === 1 && pts1[0].lat === 49.2041);

  // batched locations
  const batch = { _type: "locations", tid: "JT", locations: [
    { _type: "location", lat: 49.2050, lon: -122.9120, tst: 1728230460, acc: 9, tid: "JT" },
    { _type: "location", lat: 49.2051, lon: -122.9121, tst: 1728230520, acc: 9, tid: "JT" },
  ]};
  const r2 = await call("POST", "/ot", { body: batch });
  check("ot batched locations -> points=2", r2.status === 200 && r2.json.points === 2);

  // handshake over an /ot batch: same cascade as /ingest
  const hs = await call("GET", `/handshake?batch=${r1.json.batch_index}`);
  check("ot batch handshake proven", hs.json.verdict === "proven");

  // transition -> CoT alert event
  const tr = { _type: "transition", event: "enter", tid: "JT", tst: 1728230600, lat: 49.21, lon: -122.90, acc: 15, desc: "Trailer park", loc: "home" };
  const r3 = await call("POST", "/ot", { body: tr });
  check("ot transition -> event stored", r3.status === 200 && r3.json.events_stored === 1);
  const ev = db._events.find((e) => e.uid.startsWith("odin:alert:ot-transition:ot:JT:enter:"));
  check("ot transition CoT shape", !!ev && ev.type === "a-f-G" && ev.how === "m-c" && ev.source === "owntracks" && ev.lat === 49.21);
  check("ot transition detail names event", !!ev && JSON.parse(ev.detail).odin.event === "enter" && JSON.parse(ev.detail).odin.desc === "Trailer park");
  // replay = dedupe, no fork
  const r3b = await call("POST", "/ot", { body: tr });
  check("ot transition replay deduped", r3b.json.events_stored === 0);

  // waypoint -> place event, how=h-g-i-g-o
  const wp = { _type: "waypoint", lat: 49.22, lon: -122.95, tst: 1728230700, tid: "JT", desc: "Fuel stop", rad: 50 };
  const r4 = await call("POST", "/ot", { body: wp });
  check("ot waypoint -> place event", r4.status === 200 && r4.json.events_stored === 1);
  const wev = db._events.find((e) => e.uid.startsWith("odin:place:ot-waypoint:"));
  check("ot waypoint CoT shape", !!wev && wev.type === "a-f-G-U-C-I" && wev.how === "h-g-i-g-o");

  // lwt acked, stored nowhere
  const rowsBefore = db._rows.length;
  const r5 = await call("POST", "/ot", { body: { _type: "lwt", tst: 1728230800, tid: "JT" } });
  check("ot lwt acked, no batch", r5.status === 200 && r5.json.ignored === "lwt" && db._rows.length === rowsBefore);

  // tamper rules identical to /ingest
  const rBad = await call("POST", "/ot", { body: { _type: "location", lat: 9999, lon: -122.9, tst: 1728230400, tid: "JT" } });
  check("ot lat=9999 rejected 400", rBad.status === 400);
  const rBadTs = await call("POST", "/ot", { body: { _type: "location", lat: 49.2, lon: -122.9, tst: 1, tid: "JT" } });
  check("ot insane tst rejected 400", rBadTs.status === 400);
  const rBadTy = await call("POST", "/ot", { body: { _type: "photo", tst: 1728230400 } });
  check("ot unknown _type rejected 400", rBadTy.status === 400);
  const rNoAuth = await call("POST", "/ot", { secret: "wrong", body: { _type: "lwt" } });
  check("ot no auth -> 401", rNoAuth.status === 401 && rNoAuth.json.error === "unauthorized");
  const rDev = await call("POST", "/ot", { body: { _type: "location", lat: 49.2, lon: -122.9, tst: 1728230400, tid: "JT", device: "pixel8" } });
  check("ot explicit device override", rDev.status === 200 && rDev.json.device === "pixel8");
}

// 15. C2X-106: /ingest device-required + timestamp plausibility bounds
{
  const good = [{ ts: "2026-10-06T04:00:00Z", lat: 49.2, lon: -122.9 }];
  const rNoDev = await call("POST", "/ingest", { body: { points: good, client_batch_id: "c2x106-nodev" } });
  check("missing device -> 400", rNoDev.status === 400 && rNoDev.json.error === "device is required");
  const rEmptyDev = await call("POST", "/ingest", { body: { device: "", points: good, client_batch_id: "c2x106-emptydev" } });
  check("empty device -> 400", rEmptyDev.status === 400);
  const rStale = await call("POST", "/ingest", { body: { device: "pixel8", points: [{ ts: "2020-01-01T00:00:00Z", lat: 49.2, lon: -122.9 }], client_batch_id: "c2x106-stale" } });
  check("stale ts 2020 -> 400", rStale.status === 400);
  const rFuture = await call("POST", "/ingest", { body: { device: "pixel8", points: [{ ts: "2035-01-01T00:00:00Z", lat: 49.2, lon: -122.9 }], client_batch_id: "c2x106-future" } });
  check("future ts 2035 -> 400", rFuture.status === 400);
  const rBadTs = await call("POST", "/ingest", { body: { device: "pixel8", points: [{ ts: "not-a-date", lat: 49.2, lon: -122.9 }], client_batch_id: "c2x106-badts" } });
  check("unparseable ts -> 400", rBadTs.status === 400);
  // none of the rejected batches were stored under a defaulted device
  const devs = await call("GET", "/devices");
  check("no \"unknown\" device stored", !devs.json.devices.some((d) => d.device_id === "unknown"));
  // legitimate ingest still works: fresh timestamp, named device
  const rOk = await call("POST", "/ingest", { body: { device: "pixel8", points: [{ ts: new Date().toISOString(), lat: 49.2, lon: -122.9 }], client_batch_id: "c2x106-ok" } });
  check("fresh ts + named device -> 200", rOk.status === 200 && rOk.json.ok === true);
}

console.log(failures === 0 ? "\nALL GREEN" : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
