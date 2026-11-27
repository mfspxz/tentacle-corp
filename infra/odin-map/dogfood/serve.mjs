// Odin dogfood servers — durable version of the ephemeral /tmp demo script.
//  - heartbeat router (seeded sqlite, 24-pt downtown Vancouver walk) on 8787
//  - the REAL odin-map worker.js (POST /probe, ?key= gate) on 8789,
//    with ODIN_BACKEND pointed at the local router.
// Run: node serve.mjs   (background it; kill when done)
// Secret: dogfood-test-secret-001
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import path from "node:path";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WS = "/home/hatch/workspace/tentacle-corp/infra";
const SECRET = "dogfood-test-secret-001";

const routerMod = await import(`${WS}/worker/worker.js`);
const odinMod = await import(`${WS}/odin-map/worker.js`);
const routerFetch = routerMod.default.fetch.bind(routerMod.default);
const odinFetch = odinMod.default.fetch.bind(odinMod.default);

function shimFetch(handler, env) {
  return createServer(async (req, res) => {
    const url = "http://x" + req.url;
    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) headers[k] = v;
    let body = null;
    if (req.method !== "GET" && req.method !== "HEAD") {
      body = await new Promise((r) => { let d = ""; req.on("data", (c) => (d += c)); req.on("end", () => r(d)); });
    }
    try {
      const rres = await handler(new Request(url, { method: req.method, headers, body }), env, {});
      res.writeHead(rres.status, Object.fromEntries(rres.headers.entries()));
      res.end(Buffer.from(await rres.arrayBuffer()));
    } catch (e) { res.writeHead(500); res.end("worker fault: " + e.message); }
  });
}

async function portOpen(port) {
  try {
    await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1500) });
    return true; // any HTTP response (even 401) means a server is bound
  } catch { return false; }
}

// Router with seeded sqlite (only if nothing already answers on 8787).
if (!(await portOpen(8787))) {
  const DBPATH = "/tmp/odin-demo.db";
  const fresh = !existsSync(DBPATH);
  const db = new DatabaseSync(DBPATH);
  function wrap(stmt, params) {
    return {
      bind(...p) { return wrap(stmt, p); },
      all() { return { results: stmt.all(...params) }; },
      first() { return stmt.get(...params) ?? null; },
      run() { stmt.run(...params); return { success: true }; },
      batch() { return []; },
    };
  }
  const HEARTBEAT_DB = { prepare: (sql) => wrap(db.prepare(sql), []), batch: () => [] };
  if (fresh) {
    for (const f of readdirSync(`${WS}/heartbeat/migrations`).sort())
      db.exec(readFileSync(`${WS}/heartbeat/migrations/${f}`, "utf8"));
    const now = Date.now();
    const ins = db.prepare("INSERT INTO heartbeat_points (device_id, ts, lat, lon, batch_index, point_index) VALUES (?,?,?,?,?,?)");
    for (let i = 0; i < 24; i++) {
      const t = i / 23, ang = t * Math.PI * 2;
      ins.run("pixel8", new Date(now - (23 - i) * 120000).toISOString(),
        49.2845 + 0.004 * Math.sin(ang), -123.1080 + 0.006 * Math.cos(ang), 0, i);
    }
    console.log("seeded 24-pt walk");
  }
  shimFetch(routerFetch, { HEARTBEAT_SECRET: SECRET, HEARTBEAT_DB })
    .listen(8787, () => console.log("router on 8787"));
} else {
  console.log("8787 already serving — reusing existing router");
}

// The real odin-map worker (lock screen + POST /probe + ?key= gate).
shimFetch(odinFetch, { ODIN_BACKEND: "http://127.0.0.1:8787" })
  .listen(8789, () => console.log("odin-map worker on 8789 (ODIN_BACKEND -> 8787)"));
